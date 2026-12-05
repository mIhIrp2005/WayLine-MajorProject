// WAYLINE Precision Geolocation Engine
// Combines continuous GNSS watchPosition Kalman/variance smoothing, coarse-IP guard,
// user-pinned Base Station Anchor, and peer Mesh GPS Anchor sharing for GPS-less hosts.

import { GeoLocationData } from '../types';

const KEY_BASE_ANCHOR = 'wayline_base_anchor_geo';
const KEY_LAST_GOOD = 'wayline_last_good_geo';
const KEY_MESH_ANCHOR = 'wayline_mesh_anchor_geo';
const KEY_MESH_PEERS = 'wayline_mesh_peers_geo';
export const COARSE_THRESHOLD_METERS = 120;
const MESH_PEER_TTL_MS = 1800000; // 30 minutes
const MAX_MESH_PEERS = 16;

interface PeerAnchorEntry {
  peerId: string;
  peerName?: string;
  location: GeoLocationData;
  rttMs?: number;
  receivedAt: number;
}

export function classifyFixQuality(accuracy: number): 'HIGH' | 'MEDIUM' | 'COARSE' {
  if (accuracy <= 15) return 'HIGH';
  if (accuracy <= COARSE_THRESHOLD_METERS) return 'MEDIUM';
  return 'COARSE';
}

export function formatLocationLabel(loc: GeoLocationData): string {
  const peerTag = loc.constellationPeers && loc.constellationPeers > 1 ? ` (${loc.constellationPeers}p)` : '';
  if (loc.source === 'BASE_ANCHOR') return `Base Pin ±${loc.accuracy}m`;
  if (loc.source === 'MESH_ANCHOR') return `Peer Mesh${peerTag} ±${loc.accuracy}m`;
  if (loc.source === 'COARSE_IP') return `IP Est ±${loc.accuracy}m`;
  return `GPS${peerTag} ±${loc.accuracy}m`;
}

function readStoredGeo(key: string): GeoLocationData | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStoredGeo(key: string, geo: GeoLocationData | null) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!geo) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(geo));
  } catch {}
}

export function setBaseAnchorLocation(latitude: number, longitude: number, accuracy = 5): GeoLocationData {
  const anchor: GeoLocationData = {
    latitude: Number(latitude.toFixed(7)),
    longitude: Number(longitude.toFixed(7)),
    accuracy: Math.max(1, Math.round(accuracy)),
    timestamp: Date.now(),
    fixQuality: classifyFixQuality(accuracy),
    source: 'BASE_ANCHOR'
  };
  writeStoredGeo(KEY_BASE_ANCHOR, anchor);
  return anchor;
}

export function getBaseAnchorLocation(): GeoLocationData | null {
  return readStoredGeo(KEY_BASE_ANCHOR);
}

export function clearBaseAnchorLocation(): void {
  writeStoredGeo(KEY_BASE_ANCHOR, null);
}

function readMeshPeerEntries(): PeerAnchorEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(KEY_MESH_PEERS);
    const parsed = raw ? JSON.parse(raw) : [];
    const now = Date.now();
    return Array.isArray(parsed)
      ? parsed.filter((e: any) => e && e.location && now - e.receivedAt < MESH_PEER_TTL_MS)
      : [];
  } catch {
    return [];
  }
}

function writeMeshPeerEntries(entries: PeerAnchorEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(KEY_MESH_PEERS, JSON.stringify(entries.slice(-MAX_MESH_PEERS)));
  } catch {}
}

/**
 * Computes a multi-peer inverse-variance × RTT-weighted centroid across nearby mesh peers,
 * applying median-cluster outlier rejection when >= 3 peers are present.
 */
export function computeMeshConstellation(entries: PeerAnchorEntry[]): GeoLocationData | null {
  if (entries.length === 0) return null;

  let inliers = entries;
  if (entries.length >= 3) {
    const sortedLats = entries.map((e) => e.location.latitude).sort((a, b) => a - b);
    const sortedLons = entries.map((e) => e.location.longitude).sort((a, b) => a - b);
    const mid = Math.floor(entries.length / 2);
    const medianGeo: GeoLocationData = {
      latitude: sortedLats[mid],
      longitude: sortedLons[mid],
      accuracy: 10,
      timestamp: Date.now()
    };
    const filtered = entries.filter((e) => approxMetersBetween(medianGeo, e.location) <= 250);
    if (filtered.length >= 2) inliers = filtered;
  }

  let wSum = 0;
  let latSum = 0;
  let lonSum = 0;
  let invVarSum = 0;
  let newestTs = 0;

  for (const entry of inliers) {
    const sigma = Math.max(3, entry.location.accuracy);
    // Low-latency peers (WebRTC/LAN RTT) are physically closer and receive higher weight
    const rttPenalty = 1 + Math.min(entry.rttMs ?? 30, 500) / 80;
    const w = 1 / (sigma * sigma * rttPenalty);
    wSum += w;
    latSum += entry.location.latitude * w;
    lonSum += entry.location.longitude * w;
    invVarSum += 1 / (sigma * sigma);
    if (entry.receivedAt > newestTs) newestTs = entry.receivedAt;
  }

  if (wSum <= 0) return null;

  const centroidLat = Number((latSum / wSum).toFixed(7));
  const centroidLon = Number((lonSum / wSum).toFixed(7));
  const fusedSigma = Math.sqrt(1 / Math.max(invVarSum, 1e-6));
  const lanSpreadAllowance = Math.round(22 / Math.sqrt(inliers.length));
  const adjustedAcc = Math.max(4, Math.round(fusedSigma + lanSpreadAllowance));

  return {
    latitude: centroidLat,
    longitude: centroidLon,
    accuracy: adjustedAcc,
    timestamp: newestTs || Date.now(),
    fixQuality: classifyFixQuality(adjustedAcc),
    source: 'MESH_ANCHOR',
    constellationPeers: inliers.length
  };
}

/**
 * Records a high-precision peer anchor (with optional link RTT) and updates the fused mesh cluster.
 */
export function recordMeshPeerAnchor(
  peerId: string,
  loc: GeoLocationData,
  rttMs?: number,
  peerName?: string
): GeoLocationData | null {
  if (!loc || loc.accuracy > 60 || loc.source === 'COARSE_IP') return null;

  const entries = readMeshPeerEntries().filter((e) => e.peerId !== peerId);
  entries.push({
    peerId,
    peerName,
    location: {
      latitude: Number(loc.latitude.toFixed(7)),
      longitude: Number(loc.longitude.toFixed(7)),
      accuracy: Math.max(1, Math.round(loc.accuracy)),
      timestamp: loc.timestamp || Date.now(),
      fixQuality: classifyFixQuality(loc.accuracy),
      source: loc.source || 'GNSS'
    },
    rttMs: typeof rttMs === 'number' && rttMs > 0 ? Math.round(rttMs) : undefined,
    receivedAt: Date.now()
  });

  writeMeshPeerEntries(entries);
  const constellation = computeMeshConstellation(entries);
  if (constellation) {
    writeStoredGeo(KEY_MESH_ANCHOR, constellation);
  }
  return constellation;
}

export function setMeshPeerAnchorLocation(loc: GeoLocationData): void {
  recordMeshPeerAnchor('peer_default', loc);
}

export function getMeshPeerAnchorLocation(): GeoLocationData | null {
  const entries = readMeshPeerEntries();
  if (entries.length > 0) {
    const constellation = computeMeshConstellation(entries);
    if (constellation) return constellation;
  }
  const m = readStoredGeo(KEY_MESH_ANCHOR);
  if (m && Date.now() - m.timestamp < 3600000) return m; // Valid 1 hour
  return null;
}

export function getLastGoodLocation(): GeoLocationData | null {
  const g = readStoredGeo(KEY_LAST_GOOD);
  if (g && Date.now() - g.timestamp < 7200000) return g; // Valid 2 hours
  return null;
}

/**
 * Parses decimal coordinates from raw text or Google/Apple Maps URLs:
 * e.g. "19.0760, 72.8777", "https://maps.google.com/?q=19.0760,72.8777", "@19.0760,72.8777"
 */
export function parseCoordinatesInput(text: string): { latitude: number; longitude: number } | null {
  if (!text) return null;
  const match = text.match(/(-?\d{1,2}\.\d{3,})\s*[,/\s]\s*(-?\d{1,3}\.\d{3,})/);
  if (!match) return null;
  const lat = parseFloat(match[1]);
  const lon = parseFloat(match[2]);
  if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { latitude: Number(lat.toFixed(7)), longitude: Number(lon.toFixed(7)) };
}

/**
 * Returns the highest-precision location available right now, prioritizing:
 * 1. User-pinned Base Anchor (never overwritten by coarse ISP IP)
 * 2. Live sharp GNSS, OR Hybrid Local-GNSS × Multi-Peer Constellation fusion when indoors/sluggish
 * 3. Multi-peer Wi-Fi Mesh Constellation Anchor (fixes GPS-less Windows/Linux hosts!)
 * 4. Last known good cached GNSS fix
 * 5. Coarse IP fallback (only if nothing better exists)
 */
export function selectBestLocation(liveFix: GeoLocationData | null): GeoLocationData | null {
  const base = getBaseAnchorLocation();
  const mesh = getMeshPeerAnchorLocation();

  if (liveFix && liveFix.accuracy <= COARSE_THRESHOLD_METERS) {
    if (base && Date.now() - base.timestamp < 300000 && base.accuracy * 3 < liveFix.accuracy) {
      return base;
    }

    // Hybrid Peer-Assisted Fusion: when local GPS is indoors/sluggish (>20m) and mesh constellation is sharper & within 180m
    if (mesh && liveFix.accuracy > 20 && approxMetersBetween(liveFix, mesh) <= 180) {
      if (mesh.accuracy * 2 < liveFix.accuracy) {
        return mesh;
      }
      const wLive = 1 / (liveFix.accuracy * liveFix.accuracy);
      const wMesh = 1 / (mesh.accuracy * mesh.accuracy);
      const wSum = wLive + wMesh;
      const fusedAcc = Math.max(4, Math.round(Math.sqrt(1 / wSum)));
      return {
        ...liveFix,
        latitude: Number(((liveFix.latitude * wLive + mesh.latitude * wMesh) / wSum).toFixed(7)),
        longitude: Number(((liveFix.longitude * wLive + mesh.longitude * wMesh) / wSum).toFixed(7)),
        accuracy: Math.min(liveFix.accuracy, fusedAcc),
        fixQuality: classifyFixQuality(Math.min(liveFix.accuracy, fusedAcc)),
        constellationPeers: mesh.constellationPeers
      };
    }

    return liveFix;
  }

  if (base) return base;
  if (mesh) return mesh;
  const lastGood = getLastGoodLocation();
  if (lastGood) return lastGood;
  return liveFix;
}

function toGeoLocation(pos: GeolocationPosition): GeoLocationData {
  const acc = Math.max(1, Math.round(pos.coords.accuracy));
  const isCoarse = acc > COARSE_THRESHOLD_METERS;
  const geo: GeoLocationData = {
    latitude: Number(pos.coords.latitude.toFixed(7)),
    longitude: Number(pos.coords.longitude.toFixed(7)),
    accuracy: acc,
    timestamp: pos.timestamp || Date.now(),
    altitude: pos.coords.altitude !== null ? Math.round(pos.coords.altitude) : undefined,
    speed: pos.coords.speed !== null && pos.coords.speed >= 0 ? Number(pos.coords.speed.toFixed(1)) : undefined,
    heading: pos.coords.heading !== null && !isNaN(pos.coords.heading) ? Math.round(pos.coords.heading) : undefined,
    fixQuality: classifyFixQuality(acc),
    source: isCoarse ? 'COARSE_IP' : 'GNSS'
  };
  if (!isCoarse) {
    writeStoredGeo(KEY_LAST_GOOD, geo);
  }
  return geo;
}

function approxMetersBetween(a: GeoLocationData, b: GeoLocationData): number {
  const latMid = ((a.latitude + b.latitude) * Math.PI) / 360;
  const dy = (b.latitude - a.latitude) * 111132;
  const dx = (b.longitude - a.longitude) * 111320 * Math.cos(latMid);
  return Math.hypot(dx, dy);
}

/**
 * Inverse-variance Kalman-style smoother with multipath spike and speed-jump outlier rejection.
 */
export function refineGeoEstimate(prev: GeoLocationData | null, next: GeoLocationData): GeoLocationData {
  if (!prev) return next;

  const dtSec = Math.max(0.2, (next.timestamp - prev.timestamp) / 1000);
  const movedMeters = approxMetersBetween(prev, next);

  // Never overwrite a sharp GNSS/Base/Mesh fix with a coarse IP/cell tower jump (>120m)
  if (prev.accuracy <= COARSE_THRESHOLD_METERS && next.accuracy > COARSE_THRESHOLD_METERS && dtSec < 120) {
    return prev;
  }

  // Reject impossible teleport multipath spikes (> 50 m/s unless new reading is significantly sharper)
  if (movedMeters / dtSec > 50 && next.accuracy > prev.accuracy * 0.6 && dtSec < 20) {
    return prev;
  }

  // Reject sudden worse-accuracy jumps unless stationary for >15s
  if (next.accuracy > prev.accuracy * 2.5 && next.accuracy > 40 && dtSec < 15) {
    return prev;
  }

  // Responsive live movement: track walking immediately when hardware reports velocity or >2.5m real motion
  const isWalking = (next.speed !== undefined && next.speed >= 0.45) || (movedMeters >= 2.5 && next.accuracy <= 25);
  if (isWalking) {
    const alpha = movedMeters >= 8 ? 0.85 : 0.65;
    return {
      ...next,
      latitude: Number((prev.latitude * (1 - alpha) + next.latitude * alpha).toFixed(7)),
      longitude: Number((prev.longitude * (1 - alpha) + next.longitude * alpha).toFixed(7)),
      fixQuality: classifyFixQuality(next.accuracy)
    };
  }

  if (next.accuracy <= prev.accuracy * 0.5 || movedMeters > Math.max(12, prev.accuracy * 1.1) || dtSec > 12) {
    return next;
  }

  // Inverse-variance (1 / sigma^2) weighted fusion when stationary
  const wPrev = 1 / Math.pow(Math.max(2, prev.accuracy), 2);
  const wNext = 1 / Math.pow(Math.max(2, next.accuracy), 2);
  const wSum = wPrev + wNext;

  const fusedLat = (prev.latitude * wPrev + next.latitude * wNext) / wSum;
  const fusedLon = (prev.longitude * wPrev + next.longitude * wNext) / wSum;
  const fusedAcc = Math.max(1, Math.round(Math.sqrt(1 / wSum)));

  return {
    ...next,
    latitude: Number(fusedLat.toFixed(7)),
    longitude: Number(fusedLon.toFixed(7)),
    accuracy: Math.min(next.accuracy, Math.max(fusedAcc, Math.round(Math.min(prev.accuracy, next.accuracy) * 0.85))),
    fixQuality: classifyFixQuality(Math.min(prev.accuracy, next.accuracy))
  };
}

/**
 * Starts continuous precision location watching and resolves through selectBestLocation
 * so GPS-less host laptops never expose a 15-min-away ISP IP fix when an anchor/peer exists.
 */
export function watchPrecisionLocation(
  onUpdate: (loc: GeoLocationData) => void,
  onError?: (message: string) => void
): () => void {
  // Emit cached Base/Mesh/LastGood anchor immediately so UI & SOS never start with empty location
  const initialBest = selectBestLocation(null);
  if (initialBest) {
    onUpdate(initialBest);
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    if (!initialBest) onError?.('Geolocation is not supported by this browser.');
    return () => {};
  }

  let currentEstimate: GeoLocationData | null = null;
  let stopped = false;
  let watchId: number | null = null;
  let fallbackUsed = false;

  const handlePos = (pos: GeolocationPosition) => {
    if (stopped) return;
    const raw = toGeoLocation(pos);
    currentEstimate = refineGeoEstimate(currentEstimate, raw);
    const chosen = selectBestLocation(currentEstimate);
    if (chosen) onUpdate(chosen);
  };

  const startWatch = (highAccuracy: boolean) => {
    if (stopped) return;
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
    }
    watchId = navigator.geolocation.watchPosition(
      handlePos,
      (err) => {
        if (stopped) return;
        if (highAccuracy && !fallbackUsed && (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE)) {
          fallbackUsed = true;
          startWatch(false);
          return;
        }
        const bestFallback = selectBestLocation(currentEstimate);
        if (bestFallback) onUpdate(bestFallback);
        else onError?.(err.message || 'Location unavailable');
      },
      {
        enableHighAccuracy: highAccuracy,
        maximumAge: 0,
        timeout: highAccuracy ? 12000 : 10000
      }
    );
  };

  startWatch(true);

  return () => {
    stopped = true;
    if (watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
    }
  };
}

/**
 * Acquires the highest-precision fix within maxWaitMs (stops early once accuracy <= targetAccuracyMeters).
 */
export function acquireBestFix(options?: {
  maxWaitMs?: number;
  targetAccuracyMeters?: number;
  onProgress?: (loc: GeoLocationData) => void;
}): Promise<GeoLocationData> {
  const maxWaitMs = options?.maxWaitMs ?? 5000;
  const targetAcc = options?.targetAccuracyMeters ?? 10;

  return new Promise((resolve, reject) => {
    const cachedBest = selectBestLocation(null);
    if (typeof window !== 'undefined' && !window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      if (cachedBest) { resolve(cachedBest); return; }
      reject(new Error('GPS requires HTTPS on LAN. Open over https:// or pin coordinates manually.'));
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (cachedBest) { resolve(cachedBest); return; }
      reject(new Error('Geolocation is not supported by this browser.'));
      return;
    }

    let best: GeoLocationData | null = cachedBest;
    let sharpSamples = 0;
    let settled = false;
    let stopWatch = () => {};

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopWatch();
      if (best) resolve(best);
      else reject(new Error('GPS timed out without a position fix.'));
    };

    const timer = setTimeout(finish, maxWaitMs);

    stopWatch = watchPrecisionLocation(
      (loc) => {
        best = loc;
        options?.onProgress?.(loc);
        if (loc.source === 'GNSS' && loc.accuracy <= targetAcc) {
          sharpSamples++;
          if (loc.accuracy <= 6 || sharpSamples >= 2) {
            finish();
          }
        }
      },
      (errMsg) => {
        if (!best && !settled) {
          settled = true;
          clearTimeout(timer);
          stopWatch();
          reject(new Error(errMsg));
        }
      }
    );
  });
}
