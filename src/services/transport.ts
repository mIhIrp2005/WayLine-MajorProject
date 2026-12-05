import { WaylinePacket, DiscoveredPeer, TransportState, LocalIdentity, StoredMessage, EmergencyIncident, GeoLocationData } from '../types';
import { storage } from './storage';
import { protocol } from './protocol';
import { matchesBlindedRecipient } from './crypto';
import { recordMeshPeerAnchor, selectBestLocation } from './geolocation';
import { WebRTCTransportManager } from './transports/webrtcTransport';
import { voiceSignaling } from './voice/voiceSignaling';
import { voiceManager } from './voice/voiceManager';

type Listener = () => void;

class WaylineTransportService {
  private socket: WebSocket | null = null;
  private listeners: Set<Listener> = new Set();
  private reconnectTimer: any = null;
  private identity: LocalIdentity | null = null;
  public webrtc: WebRTCTransportManager;

  public state: TransportState = {
    isCompanionConnected: false,
    activeTransport: 'Initializing...',
    listeningAddress: 'Awaiting local node...',
    peerCount: 0,
    isScanning: false,
    packetsSent: 0,
    packetsReceived: 0,
    lastError: null,
    availableInterfaces: [],
    customHost: typeof localStorage !== 'undefined' ? localStorage.getItem('wayline_host_override') || '' : ''
  };

  public peers: DiscoveredPeer[] = [];

  constructor() {
    this.webrtc = new WebRTCTransportManager(
      (packet) => this.processReceivedPacket(packet),
      () => this.updatePeersFromTransports()
    );
    this.init();
  }

  private async init() {
    this.identity = await storage.getOrCreateIdentity();
    this.webrtc.setIdentity(this.identity.nodeId, this.identity.nodeName);
    voiceManager.setIdentity(this.identity.nodeId, this.identity.nodeName);
    voiceSignaling.setSender((msg) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify(msg));
      }
    });
    this.connectCompanion();
  }

  // Update local identity and re-register new callsign across mesh and daemon
  public updateIdentity(identity: LocalIdentity) {
    this.identity = identity;
    this.webrtc.setIdentity(identity.nodeId, identity.nodeName);
    voiceManager.setIdentity(identity.nodeId, identity.nodeName);
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({
        type: 'CLIENT_REGISTER',
        nodeId: identity.nodeId,
        nodeName: identity.nodeName
      }));
    }
    this.notify();
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach(cb => cb());
  }

  // Retrieve current target host (custom override, browser host, or loopback)
  public getTargetHost(): string {
    const override = typeof localStorage !== 'undefined' ? localStorage.getItem('wayline_host_override') : null;
    if (override && override.trim()) return override.trim();
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return host || 'localhost';
  }

  // Set or clear custom host target (allows switching host without rebuilding)
  public setHostOverride(host: string | null) {
    if (typeof localStorage !== 'undefined') {
      if (host && host.trim()) {
        const clean = host.trim().replace(/^https?:\/\//i, '').replace(/:\d+$/, '');
        localStorage.setItem('wayline_host_override', clean);
        this.state.customHost = clean;
      } else {
        localStorage.removeItem('wayline_host_override');
        this.state.customHost = '';
      }
    }
    this.notify();
    this.connectCompanion();
  }

  // Dynamic subnet and gateway auto-discovery (finds host even when host isn't giving the hotspot)
  public async autoDiscoverHost(): Promise<string | null> {
    this.state.isScanning = true;
    this.state.lastError = 'Scanning network for active WAYLINE host...';
    this.notify();

    const probe = async (hostIp: string): Promise<string | null> => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 600);
        const res = await fetch(`http://${hostIp}:8765/api/status`, {
          signal: controller.signal,
          mode: 'cors'
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          if (data && data.nodeId) return hostIp;
        }
      } catch {}
      return null;
    };

    // 1. Common hotspot gateways & mDNS
    const candidates = [
      '192.168.43.1',   // Android Hotspot gateway
      '192.168.137.1',  // Windows Hotspot gateway
      '192.168.1.1',    // Router default 1
      '192.168.0.1',    // Router default 2
      '10.0.0.1',       // Alternate router gateway
      'wayline.local'   // mDNS query
    ];

    if (typeof window !== 'undefined' && window.location?.hostname && !candidates.includes(window.location.hostname)) {
      candidates.unshift(window.location.hostname);
    }

    const gatewayChecks = await Promise.all(candidates.map(c => probe(c)));
    const foundGateway = gatewayChecks.find(Boolean);
    if (foundGateway) {
      console.log(`[Transport] Discovered active host at ${foundGateway}`);
      this.setHostOverride(foundGateway);
      this.state.isScanning = false;
      this.state.lastError = null;
      this.notify();
      return foundGateway;
    }

    // 2. Subnet sweep for when host is NOT the hotspot gateway (e.g. laptop connected to phone hotspot)
    const baseSubnets = ['192.168.43', '192.168.137', '192.168.0', '192.168.1'];
    const currentHost = this.state.customHost || (typeof window !== 'undefined' ? window.location.hostname : '');
    const match = currentHost.match(/^(\d+\.\d+\.\d+)\./);
    if (match && !baseSubnets.includes(match[1])) {
      baseSubnets.unshift(match[1]);
    }

    for (const subnet of baseSubnets.slice(0, 2)) {
      const targets: string[] = [];
      for (let i = 2; i <= 35; i++) targets.push(`${subnet}.${i}`);
      for (let i = 100; i <= 115; i++) targets.push(`${subnet}.${i}`);

      const batchSize = 10;
      for (let i = 0; i < targets.length; i += batchSize) {
        const batch = targets.slice(i, i + batchSize);
        const results = await Promise.all(batch.map(ip => probe(ip)));
        const matchIp = results.find(Boolean);
        if (matchIp) {
          console.log(`[Transport] Subnet sweep found host at ${matchIp}`);
          this.setHostOverride(matchIp);
          this.state.isScanning = false;
          this.state.lastError = null;
          this.notify();
          return matchIp;
        }
      }
    }

    this.state.isScanning = false;
    this.state.lastError = 'No host found on local network. Enter IP manually or scan QR.';
    this.notify();
    return null;
  }

  // Attempt connection to the local Node companion
  private connectCompanion() {
    if (this.socket) {
      try { this.socket.close(); } catch (e) {}
    }

    const host = this.getTargetHost();
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const proto = isHttps ? 'wss:' : 'ws:';
    const defaultPort = isHttps ? '8767' : '8765';
    const port = (typeof window !== 'undefined' && window.location.port && window.location.port !== '5173') 
      ? window.location.port 
      : defaultPort;
    const nodeId = this.identity?.nodeId || '';
    const nodeName = this.identity?.nodeName || '';
    const wsUrl = `${proto}//${host}:${port}/client?type=client&nodeId=${encodeURIComponent(nodeId)}&nodeName=${encodeURIComponent(nodeName)}`;

    try {
      this.socket = new WebSocket(wsUrl);

      this.socket.onopen = async () => {
        this.state.isCompanionConnected = true;
        this.state.activeTransport = 'UDP Local Wi-Fi Mesh Adapter';
        this.state.isScanning = true;
        this.state.lastError = null;
        console.log(`[Transport] Connected to WAYLINE companion at ${host}:${port} (${proto})`);

        if (!this.identity) {
          this.identity = await storage.getOrCreateIdentity();
        }
        await protocol.hydrateFromStorage();
        const knownPacketIds = await storage.getRecentSeenPackets(500);

        if (this.identity && this.socket?.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({
            type: 'CLIENT_REGISTER',
            nodeId: this.identity.nodeId,
            nodeName: this.identity.nodeName,
            knownPacketIds
          }));
        }

        // Refresh voice rooms list on companion connection
        voiceManager.refreshRoomsList();

        // Automatically flush pending outbox, share active SOS alerts & request nearby GNSS anchors
        this.flushOutboxQueue();
        this.syncActiveAlertsToMesh(true);
        this.requestPeerGeoAnchors();

        this.notify();
      };

      this.socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.handleCompanionMessage(data);
        } catch (err: any) {
          console.error('[Transport] JSON error:', err.message);
        }
      };

      this.socket.onclose = () => {
        this.state.isCompanionConnected = false;
        this.state.activeTransport = 'Offline Local Storage Mode';
        this.state.listeningAddress = 'Local node unreachable';
        this.state.isScanning = false;
        this.state.peerCount = 0;
        this.peers = [];
        this.notify();

        // Retry connection every 4 seconds
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => this.connectCompanion(), 4000);
      };

      this.socket.onerror = () => {
        this.state.isCompanionConnected = false;
        this.state.activeTransport = 'Offline Local Storage Mode';
        this.state.listeningAddress = 'Local node unreachable';
        this.state.lastError = `Host ${host}:${port} unreachable`;
        this.notify();
      };
    } catch (e: any) {
      this.state.isCompanionConnected = false;
      this.state.activeTransport = 'Offline Local Storage Mode';
      this.state.lastError = e.message;
      this.notify();
    }
  }

  // Process inbound companion messages
  private async handleCompanionMessage(data: any) {
    if (typeof data.type === 'string' && data.type.startsWith('VOICE_')) {
      voiceSignaling.handleInboundMessage(data);
      return;
    }

    if (data.type === 'NODE_STATUS') {
      this.state.listeningAddress = data.listeningAddress;
      this.state.hasHttps = data.hasHttps;
      this.state.httpsListeningAddress = data.httpsListeningAddress;
      this.state.availableInterfaces = data.interfaces || [];
      this.peers = data.peers || [];
      this.state.peerCount = this.peers.filter(p => p.status === 'CONNECTED').length;
      this.notify();
    } else if (data.type === 'PEERS_UPDATED') {
      const prevConnectedIds = new Set(this.peers.filter(p => p.status === 'CONNECTED').map(p => p.id));
      this.peers = data.peers || [];
      this.updatePeersFromTransports();
      // Persist peers to IndexedDB
      for (const peer of this.peers) {
        await storage.savePeer(peer);
      }
      const hasNewConnectedPeer = this.peers.some(p => p.status === 'CONNECTED' && !prevConnectedIds.has(p.id));
      if (hasNewConnectedPeer) {
        this.flushOutboxQueue();
        this.requestHistorySync();
        this.syncActiveAlertsToMesh();
        this.requestPeerGeoAnchors();
      }
      this.notify();
    } else if (data.type === 'SIGNALING') {
      // Inbound WebRTC handshake from peer via host relay
      const { senderId, senderName, signal } = data;
      this.webrtc.handleSignal(senderId, senderName, signal, (outgoingSignal) => {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({
            type: 'SIGNALING',
            targetPeerId: senderId,
            signal: outgoingSignal
          }));
        }
      });
    } else if (data.type === 'PACKET_RECEIVED') {
      await this.processReceivedPacket(data.packet);
    } else if (data.type === 'HISTORY_SYNC_BATCH' && Array.isArray(data.packets)) {
      for (const pkt of data.packets) {
        await this.processReceivedPacket(pkt, true);
      }
    } else if (data.type === 'SEND_RESULT') {
      const { packetId, transmittedCount } = data;
      const status: StoredMessage['status'] = transmittedCount > 0 ? 'TRANSMITTED' : 'SAVED_LOCALLY';
      await storage.updateMessageStatus(packetId, status);
      if (typeof packetId === 'string' && packetId.startsWith('sos_')) {
        await storage.updateIncidentDeliveryStatus(packetId, transmittedCount > 0 ? 'TRANSMITTED' : 'SAVED_LOCALLY');
      }
      this.notify();
    }
  }

  // Merge direct WebRTC peers with daemon LAN peers
  public updatePeersFromTransports() {
    const prevDirectCount = this.peers.filter(p => p.transport === 'DIRECT' && p.status === 'CONNECTED').length;
    const directPeers = this.webrtc.getConnectedPeers();
    const existingIds = new Set(this.peers.map(p => p.id));
    
    for (const dp of directPeers) {
      if (!existingIds.has(dp.id)) {
        this.peers.push(dp);
      }
    }
    this.state.peerCount = this.peers.filter(p => p.status === 'CONNECTED').length;
    if (directPeers.length > prevDirectCount) {
      this.flushOutboxQueue();
      this.syncActiveAlertsToMesh();
      this.requestPeerGeoAnchors();
    }
    this.notify();
  }

  // Handle packet received from any transport (WebSocket, WebRTC, Acoustic)
  public async processReceivedPacket(packet: WaylinePacket, isHistoryReplay: boolean = false): Promise<boolean> {
    if (!protocol.validatePacket(packet)) return false;
    if (this.identity && packet.senderId === this.identity.nodeId) return false; // Ignore own echoes
    if (protocol.isDuplicate(packet.id)) return false; // Deduplication drop

    // Verify cryptographic authenticity (Anti-Spoofing & Signature Integrity)
    const authResult = await protocol.verifyPacketAuthenticity(packet);
    if (!authResult.valid) {
      console.warn(`[Transport] Rejected untrusted/spoofed packet [${packet.id}]: ${authResult.reason}`);
      return false;
    }

    protocol.markSeen(packet.id);
    this.state.packetsReceived++;

    // Update peer cryptographic keys in runtime table
    if (packet.senderPubKey) {
      const existingPeer = this.peers.find(p => p.id === packet.senderId);
      if (existingPeer) {
        existingPeer.publicKey = packet.senderPubKey;
        if (packet.ecdhPubKey) existingPeer.ecdhPublicKey = packet.ecdhPubKey;
      }
    }

    const isBroadcast = packet.recipientId === '*';
    const isForMe = this.identity 
      ? (packet.recipientId === this.identity.nodeId || await matchesBlindedRecipient(packet.recipientId, this.identity.nodeId))
      : false;

    if (packet.type === 'CHAT') {
      if (isBroadcast || isForMe) {
        const stored: StoredMessage = {
          id: packet.id,
          senderId: packet.senderId,
          senderName: packet.senderName,
          recipientId: packet.recipientId,
          type: 'CHAT',
          content: packet.payload?.content || '',
          timestamp: packet.timestamp,
          status: 'TRANSMITTED',
          hopCount: packet.hopCount,
          ttl: packet.ttl
        };
        await storage.saveMessage(stored);

        // Automatically send ACK back to sender (skip during batch history replay)
        if (this.identity && !isHistoryReplay) {
          const ackPacket = protocol.createAckPacket(this.identity, packet);
          this.sendPacket(ackPacket);
        }
        this.notify();
      }
    } else if (packet.type === 'SOS') {
      const incident: EmergencyIncident = {
        id: packet.id,
        senderId: packet.senderId,
        senderName: packet.senderName,
        category: packet.payload?.category || 'GENERAL',
        description: packet.payload?.description || '',
        location: packet.payload?.location,
        timestamp: packet.timestamp,
        status: 'ACTIVE',
        isLocal: false,
        deliveryStatus: 'TRANSMITTED',
        hopCount: packet.hopCount ?? 0,
        rawPacket: packet
      };
      await storage.saveIncident(incident);

      // Automatically send ACK for emergency reception (skip during batch history replay)
      if (this.identity && !isHistoryReplay) {
        const ackPacket = protocol.createAckPacket(this.identity, packet);
        this.sendPacket(ackPacket);
      }
      this.notify();
    } else if (packet.type === 'ACK') {
      const targetId = packet.payload?.ackMessageId;
      if (targetId) {
        console.log(`[Transport] Received ACK for [${targetId}] from ${packet.senderName}`);
        await storage.updateMessageStatus(targetId, 'ACKNOWLEDGED', packet.senderName);
        this.notify();
      }
    } else if (packet.type === 'STATUS_UPDATE') {
      const { incidentId, status } = packet.payload || {};
      if (incidentId && status) {
        await storage.updateIncidentStatus(incidentId, status);
        this.notify();
      }
    } else if (packet.type === 'GEO_ANCHOR') {
      const loc = packet.payload?.location as GeoLocationData | undefined;
      // Record neighbor GNSS/Base anchor weighted by live WebRTC RTT & cluster consensus
      if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number' && (loc.accuracy ?? 999) <= 60 && (packet.hopCount ?? 0) === 0) {
        const rttMs = await this.webrtc.getPeerRttMs(packet.senderId);
        recordMeshPeerAnchor(packet.senderId, loc, rttMs, packet.senderName);
        this.notify();
      }
    } else if (packet.type === 'GEO_ANCHOR_REQ' && !isHistoryReplay) {
      // Reply immediately with sharpest local GNSS/Base fix if available
      const bestLocal = selectBestLocation(null);
      if (bestLocal && bestLocal.source !== 'COARSE_IP' && bestLocal.source !== 'MESH_ANCHOR' && bestLocal.accuracy <= 25) {
        void this.publishGeoAnchor(bestLocal, true);
      }
    }

    // Phone A -> Phone B -> Phone C store-and-forward relay:
    // Forward over WebRTC / companion unless replayed from server history or local geo sync
    const isLocalGeo = packet.type === 'GEO_ANCHOR' || packet.type === 'GEO_ANCHOR_REQ';
    const relayPacket = (isHistoryReplay || isLocalGeo) ? null : protocol.prepareRelayPacket(packet);
    if (relayPacket) {
      console.log(`[Transport] Relaying packet [${packet.id}] (hop ${relayPacket.hopCount}/${relayPacket.ttl}) across connected peers`);
      this.webrtc.broadcastPacket(relayPacket);
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'SEND_PACKET', packet: relayPacket }));
      }
    }

    return true;
  }

  private lastGeoAnchorBroadcast = 0;
  private lastActiveAlertSyncAt = 0;

  // Replay all still-ACTIVE SOS alerts when late devices join the network or server restarted
  public async syncActiveAlertsToMesh(force: boolean = false): Promise<void> {
    const cooldown = force ? 2000 : 8000;
    if (Date.now() - this.lastActiveAlertSyncAt < cooldown) return;

    const hasWs = Boolean(this.socket && this.socket.readyState === WebSocket.OPEN);
    const hasWebRtc = this.webrtc.getConnectedPeers().length > 0;
    if (!hasWs && !hasWebRtc) return;

    this.lastActiveAlertSyncAt = Date.now();
    try {
      const incidents = await storage.getAllIncidents();
      const activeRecent = incidents.filter(
        (inc) => inc.status === 'ACTIVE' && Date.now() - inc.timestamp < 86400000
      );
      for (const inc of activeRecent) {
        let pkt: WaylinePacket | undefined = inc.rawPacket;
        if (!pkt && inc.isLocal) {
          pkt = {
            version: 1,
            id: inc.id,
            type: 'SOS',
            senderId: inc.senderId,
            senderName: inc.senderName,
            recipientId: '*',
            timestamp: inc.timestamp,
            ttl: 4,
            hopCount: 0,
            payload: { category: inc.category, description: inc.description, location: inc.location },
            senderPubKey: this.identity?.publicKey,
            ecdhPubKey: this.identity?.ecdhPublicKey
          };
          const keys = await storage.getCryptoKeys();
          if (keys?.signingPair?.privateKey) {
            await protocol.signPacket(pkt, keys.signingPair.privateKey);
          } else {
            pkt.signature = protocol.calculateChecksum(pkt);
          }
        }
        if (!pkt) continue;
        this.webrtc.broadcastPacket(pkt);
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({ type: 'SEND_PACKET', packet: pkt }));
        }
      }
    } catch (e: any) {
      console.warn('[Transport] Active alert sync warning:', e.message);
    }
  }

  private lastGeoReqAt = 0;

  public async requestPeerGeoAnchors(force: boolean = false): Promise<void> {
    if (!this.identity) return;
    if (Date.now() - this.lastGeoReqAt < (force ? 4000 : 12000)) return;
    if ((!this.socket || this.socket.readyState !== WebSocket.OPEN) && this.webrtc.getConnectedPeers().length === 0) return;

    this.lastGeoReqAt = Date.now();
    const packet = protocol.createGeoAnchorRequestPacket(this.identity);
    await this.sendPacket(packet);
  }

  public async publishGeoAnchor(location: GeoLocationData, force: boolean = false): Promise<void> {
    if (!this.identity) return;
    if (location.source === 'COARSE_IP' || location.source === 'MESH_ANCHOR' || (location.accuracy ?? 999) > 25) return;
    if (Date.now() - this.lastGeoAnchorBroadcast < (force ? 5000 : 45000)) return;
    if ((!this.socket || this.socket.readyState !== WebSocket.OPEN) && this.webrtc.getConnectedPeers().length === 0) return;

    this.lastGeoAnchorBroadcast = Date.now();
    const packet = protocol.createGeoAnchorPacket(this.identity, location);
    await this.sendPacket(packet);
  }

  public async requestHistorySync(): Promise<void> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    await protocol.hydrateFromStorage();
    const knownPacketIds = await storage.getRecentSeenPackets(500);
    this.socket.send(JSON.stringify({
      type: 'SYNC_HISTORY_REQUEST',
      knownPacketIds
    }));
  }

  // Automatic Outbox Scheduler: Flush pending/saved messages & SOS alerts when transport is ready
  private isFlushingOutbox = false;
  public async flushOutboxQueue(): Promise<void> {
    if (this.isFlushingOutbox) return;
    const hasWs = Boolean(this.socket && this.socket.readyState === WebSocket.OPEN);
    const hasWebRtc = this.webrtc.getConnectedPeers().length > 0;
    if (!hasWs && !hasWebRtc) return;

    this.isFlushingOutbox = true;
    try {
      const [pendingMsgs, pendingIncidents] = await Promise.all([
        storage.getPendingOutboxMessages(),
        storage.getPendingOutboxIncidents()
      ]);

      // Flush offline SOS alerts first (highest priority)
      for (const inc of pendingIncidents) {
        if ((!this.socket || this.socket.readyState !== WebSocket.OPEN) && this.webrtc.getConnectedPeers().length === 0) break;
        if (Date.now() - inc.timestamp > 86400000) {
          await storage.updateIncidentDeliveryStatus(inc.id, 'TRANSMITTED');
          continue;
        }
        const packet: WaylinePacket = {
          version: 1,
          id: inc.id,
          type: 'SOS',
          senderId: inc.senderId,
          senderName: inc.senderName,
          recipientId: '*',
          timestamp: inc.timestamp,
          ttl: 4,
          hopCount: inc.hopCount || 0,
          payload: {
            category: inc.category,
            description: inc.description,
            location: inc.location
          },
          senderPubKey: this.identity?.publicKey,
          ecdhPubKey: this.identity?.ecdhPublicKey
        };
        await this.sendPacket(packet);
        await new Promise(r => setTimeout(r, 60));
      }

      if (pendingMsgs.length > 0) {
        console.log(`[Transport] Flushing outbox queue: ${pendingMsgs.length} pending messages...`);
      }

      for (const msg of pendingMsgs) {
        if ((!this.socket || this.socket.readyState !== WebSocket.OPEN) && this.webrtc.getConnectedPeers().length === 0) break;

        // Skip messages older than 24 hours (expired)
        if (Date.now() - msg.timestamp > 86400000) {
          await storage.updateMessageStatus(msg.id, 'EXPIRED');
          continue;
        }

        const packet: WaylinePacket = {
          version: 1,
          id: msg.id,
          type: msg.type,
          senderId: msg.senderId,
          senderName: msg.senderName,
          recipientId: msg.recipientId,
          timestamp: msg.timestamp,
          ttl: msg.ttl,
          hopCount: msg.hopCount,
          payload: { content: msg.content },
          senderPubKey: this.identity?.publicKey,
          ecdhPubKey: this.identity?.ecdhPublicKey
        };

        await this.sendPacket(packet);
        await new Promise(r => setTimeout(r, 60));
      }
    } catch (e: any) {
      console.warn('[Transport] Error flushing outbox queue:', e.message);
    } finally {
      this.isFlushingOutbox = false;
      this.notify();
    }
  }

  // Send a packet via all available transports (WebSocket host & direct WebRTC peer channels)
  public async sendPacket(packet: WaylinePacket): Promise<void> {
    // Ensure packet is signed with ECDSA identity before transmission
    try {
      const keys = await storage.getCryptoKeys();
      if (keys?.signingPair?.privateKey && (!packet.signature || packet.signature.length === 4)) {
        await protocol.signPacket(packet, keys.signingPair.privateKey);
      }
    } catch {
      // Non-blocking fallback
    }

    this.state.packetsSent++;
    let transmittedCount = 0;

    // 1. Direct WebRTC DataChannels (genuine phone-to-phone links)
    const webrtcSent = this.webrtc.broadcastPacket(packet);
    transmittedCount += webrtcSent;

    // 2. Local Node Companion WebSocket
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({
        type: 'SEND_PACKET',
        packet
      }));
      transmittedCount++;
    }

    if (transmittedCount > 0) {
      await storage.updateMessageStatus(packet.id, 'TRANSMITTED');
      if (packet.type === 'SOS') {
        await storage.updateIncidentDeliveryStatus(packet.id, 'TRANSMITTED');
      }
    } else {
      // No active transports online - message safely preserved in local outbox
      console.log(`[Transport] All transports offline. Packet [${packet.id}] queued locally.`);
      await storage.updateMessageStatus(packet.id, 'SAVED_LOCALLY');
      if (packet.type === 'SOS') {
        await storage.updateIncidentDeliveryStatus(packet.id, 'SAVED_LOCALLY');
      }
    }
    this.notify();
  }

  // Connect to a peer via direct WebRTC signaling
  public connectToPeer(peerId: string, peerName: string) {
    this.webrtc.initiateConnection(peerId, peerName, (signal) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({
          type: 'SIGNALING',
          targetPeerId: peerId,
          signal
        }));
      }
    });
  }

  // Trigger manual discovery beacon broadcast
  public triggerDiscoveryRefresh() {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'REFRESH_DISCOVERY' }));
    }
  }
}

export const transport = new WaylineTransportService();
