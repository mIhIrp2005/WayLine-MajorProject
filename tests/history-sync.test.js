// Verification tests for offline reconnect history sync & geolocation anchor/Kalman precision
import assert from 'node:assert';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import ts from 'typescript';
import { WebSocket } from 'ws';

const TEST_PORT = 8796;
const TEST_HTTPS_PORT = 8797;
const TEST_UDP_PORT = 8798;

console.log('[TEST] Starting WAYLINE Reconnect History Sync Integration Tests...');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run() {
  const nodeProcess = spawn('node', ['server/wayline-node.js'], {
    env: {
      ...process.env,
      WAYLINE_PORT: String(TEST_PORT),
      WAYLINE_HTTPS_PORT: String(TEST_HTTPS_PORT),
      WAYLINE_UDP_PORT: String(TEST_UDP_PORT),
      WAYLINE_DISABLE_HISTORY_DISK: '1'
    },
    stdio: 'pipe'
  });

  await new Promise((resolve) => {
    nodeProcess.stdout.on('data', (d) => {
      if (d.toString().includes('CANONICAL APPLICATION URL')) resolve();
    });
    setTimeout(resolve, 4500);
  });

  let hostWs = null;
  let mobileWs = null;

  try {
    // 1. Connect Host client while Mobile client is offline
    hostWs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/client?nodeId=node_host&nodeName=Host`);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'CLIENT_REGISTER', nodeId: 'node_host', nodeName: 'Host', knownPacketIds: [] }));
        resolve(ws);
      });
      ws.on('error', reject);
    });

    await sleep(100);

    // 2. Host dispatches SOS, CHAT, and GEO_ANCHOR while Mobile is offline
    const offlinePackets = [
      {
        version: 1,
        id: 'sos_sync_001',
        type: 'SOS',
        senderId: 'node_host',
        senderName: 'Host',
        recipientId: '*',
        timestamp: Date.now(),
        ttl: 4,
        hopCount: 0,
        payload: { category: 'MEDICAL', description: 'Missed SOS while offline' }
      },
      {
        version: 1,
        id: 'msg_sync_001',
        type: 'CHAT',
        senderId: 'node_host',
        senderName: 'Host',
        recipientId: '*',
        timestamp: Date.now() + 10,
        ttl: 3,
        hopCount: 0,
        payload: { content: 'Missed mesh update' }
      },
      {
        version: 1,
        id: 'geo_sync_001',
        type: 'GEO_ANCHOR',
        senderId: 'node_host',
        senderName: 'Host',
        recipientId: '*',
        timestamp: Date.now() + 20,
        ttl: 2,
        hopCount: 0,
        payload: { location: { latitude: 28.6139, longitude: 77.2090, accuracy: 8, timestamp: Date.now() } }
      }
    ];

    for (const pkt of offlinePackets) {
      hostWs.send(JSON.stringify({ type: 'SEND_PACKET', packet: pkt }));
      await sleep(40);
    }

    // 3. Offline Mobile client comes online and registers with knownPacketIds containing msg_sync_001 already
    const syncedPackets = [];
    mobileWs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/client?nodeId=node_mob&nodeName=Mobile`);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'HISTORY_SYNC_BATCH' && Array.isArray(msg.packets)) {
          syncedPackets.push(...msg.packets);
        }
      });
      ws.on('open', () => {
        ws.send(JSON.stringify({
          type: 'CLIENT_REGISTER',
          nodeId: 'node_mob',
          nodeName: 'Mobile',
          knownPacketIds: ['msg_sync_001']
        }));
        resolve(ws);
      });
      ws.on('error', reject);
    });

    await sleep(300);

    const syncedIds = syncedPackets.map(p => p.id);
    assert.ok(syncedIds.includes('sos_sync_001'), 'Reconnecting client must receive missed SOS packet');
    assert.ok(syncedIds.includes('geo_sync_001'), 'Reconnecting client must receive missed GEO_ANCHOR packet');
    assert.ok(!syncedIds.includes('msg_sync_001'), 'Already-known packet must not be re-sent');
    console.log('✓ Reconnect HISTORY_SYNC_BATCH delivered missed SOS + GEO_ANCHOR while deduplicating known IDs');

    // 4. Subsequent SYNC_HISTORY_REQUEST with all IDs must send nothing extra
    const beforeCount = syncedPackets.length;
    mobileWs.send(JSON.stringify({
      type: 'SYNC_HISTORY_REQUEST',
      knownPacketIds: ['sos_sync_001', 'msg_sync_001', 'geo_sync_001']
    }));
    await sleep(200);
    assert.strictEqual(syncedPackets.length, beforeCount, 'Known history request must send 0 redundant packets');
    console.log('✓ Redundant SYNC_HISTORY_REQUEST suppressed cleanly');
    console.log('[TEST] Reconnect History Sync Test PASSED!\n');

    // 5. Verify actual src/services/geolocation.ts anchor, URL parser, and coarse-IP/Kalman guards
    const memStore = new Map();
    globalThis.localStorage = {
      getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
      setItem: (k, v) => memStore.set(k, String(v)),
      removeItem: (k) => memStore.delete(k)
    };
    const geoSrc = fs.readFileSync(new URL('../src/services/geolocation.ts', import.meta.url), 'utf8');
    const transpiled = ts.transpileModule(geoSrc, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const geo = await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`);

    const parsedMaps = geo.parseCoordinatesInput('https://www.google.com/maps/dir/?api=1&destination=28.61394,77.20902');
    assert.deepStrictEqual(parsedMaps, { latitude: 28.61394, longitude: 77.20902 });
    assert.strictEqual(geo.parseCoordinatesInput('999.0, 77.2'), null, 'Out-of-range latitude must fail parser');

    // Coarse IP (3500m) must lose to Mesh Peer Anchor (10m GNSS -> 35m MESH_ANCHOR) and Base Anchor
    geo.setMeshPeerAnchorLocation({ latitude: 28.614, longitude: 77.209, accuracy: 10, timestamp: Date.now() });
    const coarseIp = { latitude: 28.500, longitude: 77.100, accuracy: 3500, timestamp: Date.now(), fixQuality: 'COARSE', source: 'COARSE_IP' };
    const chosenMesh = geo.selectBestLocation(coarseIp);
    assert.strictEqual(chosenMesh.source, 'MESH_ANCHOR', 'Coarse IP must be overridden by Mesh Peer Anchor');

    const baseAnchor = geo.setBaseAnchorLocation(28.6141, 77.2091);
    const chosenBase = geo.selectBestLocation(coarseIp);
    assert.strictEqual(chosenBase.source, 'BASE_ANCHOR', 'Base Anchor must win over Coarse IP');
    assert.strictEqual(baseAnchor.accuracy, 5);

    // Kalman/outlier filter rejects coarse IP overwrite & impossible >50m/s jump
    const sharpGnss = { latitude: 28.614, longitude: 77.209, accuracy: 8, timestamp: 10000, fixQuality: 'HIGH', source: 'GNSS' };
    const afterCoarse = geo.refineGeoEstimate(sharpGnss, { ...coarseIp, timestamp: 15000 });
    assert.strictEqual(afterCoarse.latitude, sharpGnss.latitude, 'Sharp GNSS must not be overwritten by coarse IP');
    const teleportJump = { latitude: 28.700, longitude: 77.209, accuracy: 20, timestamp: 12000, fixQuality: 'MEDIUM', source: 'GNSS' };
    const afterSpike = geo.refineGeoEstimate(sharpGnss, teleportJump);
    assert.strictEqual(afterSpike.latitude, sharpGnss.latitude, 'Impossible >50m/s multipath teleport must be rejected');

    // Walking motion (4m in 2s with 10m accuracy) must advance position smoothly instead of freezing
    const walkingStep = { latitude: 28.61404, longitude: 77.209, accuracy: 10, speed: 1.4, timestamp: 12000, fixQuality: 'HIGH', source: 'GNSS' };
    const afterWalk = geo.refineGeoEstimate(sharpGnss, walkingStep);
    assert.ok(afterWalk.latitude > sharpGnss.latitude + 0.00002, 'Walking motion must move radar position live');
    console.log('✓ Precision geolocation URL parser, Mesh/Base anchor precedence, walking response & Kalman outlier rejection verified');

    // 6. Fresh brand-new late client with zero history must still receive earlier active SOS alert & notify existing host via PEERS_UPDATED
    let hostNotifiedNewPeer = false;
    hostWs.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'PEERS_UPDATED' && Array.isArray(m.peers) && m.peers.some(p => p.id === 'node_late')) {
        hostNotifiedNewPeer = true;
      }
    });
    const lateSynced = [];
    const lateWs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/client?nodeId=node_late&nodeName=LatePhone`);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'HISTORY_SYNC_BATCH' && Array.isArray(msg.packets)) {
          lateSynced.push(...msg.packets);
        }
      });
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'CLIENT_REGISTER', nodeId: 'node_late', nodeName: 'LatePhone', knownPacketIds: [] }));
        resolve(ws);
      });
      ws.on('error', reject);
    });
    await sleep(300);
    assert.ok(lateSynced.some(p => p.id === 'sos_sync_001'), 'Brand-new late device must receive earlier SOS alert immediately');
    assert.ok(hostNotifiedNewPeer, 'Existing peers must be notified of late joiner via PEERS_UPDATED for active-alert gossip');
    lateWs.close();
    console.log('✓ Late-joiner immediate SOS sync and peer join notification verified');

    // 7. Verify Multi-Peer Constellation Fusion, Cluster Median Outlier Rejection & Hybrid Indoor Fusion
    memStore.clear();
    const p1 = geo.recordMeshPeerAnchor('peer_1', { latitude: 28.61400, longitude: 77.20900, accuracy: 8, timestamp: Date.now() }, 6, 'Phone1');
    assert.strictEqual(p1.constellationPeers, 1);
    const singleAcc = p1.accuracy;

    // Adding a 2nd & 3rd agreeing peer sharpens accuracy below single-peer allowance
    geo.recordMeshPeerAnchor('peer_2', { latitude: 28.61404, longitude: 77.20904, accuracy: 10, timestamp: Date.now() }, 12, 'Phone2');
    const p3 = geo.recordMeshPeerAnchor('peer_3', { latitude: 28.61402, longitude: 77.20902, accuracy: 9, timestamp: Date.now() }, 18, 'Phone3');
    assert.strictEqual(p3.constellationPeers, 3, 'Three agreeing peers must fuse into 3-peer constellation');
    assert.ok(p3.accuracy < singleAcc, `Multi-peer constellation (${p3.accuracy}m) must sharpen below single-peer (${singleAcc}m)`);

    // Inject a 900m bogus outlier peer -> median cluster filter must exclude it!
    const afterOutlier = geo.recordMeshPeerAnchor('peer_bogus', { latitude: 28.62300, longitude: 77.20900, accuracy: 5, timestamp: Date.now() }, 25, 'Outlier');
    assert.strictEqual(afterOutlier.constellationPeers, 3, 'Cluster median filter must reject 900m outlier peer');
    assert.ok(Math.abs(afterOutlier.latitude - 28.61402) < 0.0002, 'Outlier must not pull constellation centroid');

    // Hybrid Indoor GNSS (65m noisy) + Peer Mesh Constellation within 180m -> fuses sharply
    const indoorFix = { latitude: 28.61440, longitude: 77.20940, accuracy: 65, timestamp: Date.now(), fixQuality: 'MEDIUM', source: 'GNSS' };
    const hybrid = geo.selectBestLocation(indoorFix);
    assert.ok(hybrid.accuracy < 30, `Indoor GNSS must sharpen via peer cluster (got ±${hybrid.accuracy}m)`);
    assert.strictEqual(hybrid.constellationPeers, 3);
    console.log('✓ Multi-peer RTT constellation, cluster-median outlier filter & hybrid indoor fusion verified');
  } finally {
    hostWs?.close();
    mobileWs?.close();
    nodeProcess.kill();
  }
}

run().catch((err) => {
  console.error('[TEST] Failed:', err);
  process.exit(1);
});
