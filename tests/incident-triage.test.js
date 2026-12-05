// Automated Test: Incident Priority Scoring, Direction Bearing & Wi-Fi Proximity
import assert from 'node:assert';

const CARDINALS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const ARROWS = ['↑', '↗', '↗', '→', '→', '↘', '↘', '↓', '↓', '↙', '↙', '←', '←', '↖', '↖', '↑'];

function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const deltaPhi = toRad(lat2 - lat1);
  const deltaLambda = toRad(lon2 - lon1);

  const a = Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
            Math.cos(phi1) * Math.cos(phi2) *
            Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

function calculateBearing(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;

  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
            Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));

  let brng = (toDeg(Math.atan2(y, x)) + 360) % 360;
  const degrees = Math.round(brng);
  const index = Math.round(degrees / 22.5) % 16;

  return {
    degrees,
    cardinal: CARDINALS[index],
    arrow: ARROWS[index]
  };
}

function formatDistance(meters) {
  if (meters < 1000) return `${meters}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

function getIncidentDirection(incident, userLocation) {
  const isLocal = Boolean(incident.isLocal);
  const hopCount = incident.hopCount ?? (isLocal ? 0 : 0);
  const isDirectWifi = hopCount === 0;

  const wifiProximity = isLocal
    ? 'This Device'
    : isDirectWifi
      ? 'Direct Wi-Fi (~15-50m Range)'
      : `Mesh Relayed (${hopCount} hops • ~${(hopCount + 1) * 40}m+)`;

  if (isLocal) {
    return { arrow: '●', wifiProximity, isDirectWifi: true, isLocal: true };
  }

  if (userLocation && incident.location) {
    const dist = calculateDistance(
      userLocation.latitude,
      userLocation.longitude,
      incident.location.latitude,
      incident.location.longitude
    );
    const { degrees, cardinal, arrow } = calculateBearing(
      userLocation.latitude,
      userLocation.longitude,
      incident.location.latitude,
      incident.location.longitude
    );

    return {
      distanceMeters: dist,
      distanceFormatted: formatDistance(dist),
      bearingDegrees: degrees,
      cardinal,
      arrow,
      wifiProximity,
      isDirectWifi,
      isLocal: false
    };
  }

  return {
    arrow: isDirectWifi ? '📶' : '📡',
    wifiProximity,
    isDirectWifi,
    isLocal: false
  };
}

function getIncidentPriority(incident, userLocation) {
  if (incident.status === 'RESOLVED' || incident.status === 'SAFE') {
    return { level: 'RESOLVED', label: 'RESOLVED', score: 0, color: '#73966A', badgeClass: 'pill-green' };
  }

  let score = 50;
  switch (incident.category) {
    case 'MEDICAL':
    case 'TRAPPED':
      score = 90;
      break;
    case 'FLOOD':
      score = 75;
      break;
    case 'RESCUE':
      score = 70;
      break;
    case 'GENERAL':
    default:
      score = 50;
      break;
  }

  if (userLocation && incident.location) {
    const dist = calculateDistance(
      userLocation.latitude,
      userLocation.longitude,
      incident.location.latitude,
      incident.location.longitude
    );
    if (dist < 100) score += 15;
    else if (dist < 300) score += 8;
  } else if (incident.hopCount === 0 && !incident.isLocal) {
    score += 10;
  }

  if (score >= 85) return { level: 'P1', label: 'P1 • CRITICAL', score, color: '#EA644B', badgeClass: 'pill-coral' };
  if (score >= 65) return { level: 'P2', label: 'P2 • HIGH', score, color: '#F2D77A', badgeClass: 'pill-yellow' };
  return { level: 'P3', label: 'P3 • MEDIUM', score, color: '#A9CDE0', badgeClass: 'pill-blue' };
}

function sortIncidents(incidents, userLocation, sortBy = 'PRIORITY') {
  return [...incidents].sort((a, b) => {
    const aActive = a.status === 'ACTIVE' ? 1 : 0;
    const bActive = b.status === 'ACTIVE' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;

    if (sortBy === 'PRIORITY') {
      const prioA = getIncidentPriority(a, userLocation).score;
      const prioB = getIncidentPriority(b, userLocation).score;
      if (prioA !== prioB) return prioB - prioA;
    }

    return b.timestamp - a.timestamp;
  });
}

console.log('[TEST] Starting Incident Priority, Bearing & Wi-Fi Proximity Tests...');

// 1. Distance Calculation (Haversine)
const distMeters = calculateDistance(40.7128, -74.0060, 40.7138, -74.0060);
assert.ok(distMeters > 100 && distMeters < 120, `Distance should be ~111m, got ${distMeters}`);
assert.strictEqual(formatDistance(45), '45m');
assert.strictEqual(formatDistance(1250), '1.3km');
console.log('✓ Haversine distance and formatting verified');

// 2. Bearing & Cardinal Direction
const northBearing = calculateBearing(40.7128, -74.0060, 40.7228, -74.0060);
assert.strictEqual(northBearing.cardinal, 'N');
assert.strictEqual(northBearing.arrow, '↑');

const neBearing = calculateBearing(40.7128, -74.0060, 40.7228, -73.9960);
assert.ok(neBearing.cardinal.includes('NE') || neBearing.cardinal.includes('E'), `Expected NE sector, got ${neBearing.cardinal}`);
console.log('✓ Bearing, cardinal quadrant, and compass arrow verified');

// 3. Priority Scoring
const medicalIncident = {
  id: 'inc_1',
  senderId: 'node_a',
  senderName: 'Alice',
  category: 'MEDICAL',
  description: 'Severe injury',
  timestamp: Date.now(),
  status: 'ACTIVE',
  isLocal: false,
  deliveryStatus: 'TRANSMITTED',
  hopCount: 0
};

const generalIncident = {
  id: 'inc_2',
  senderId: 'node_b',
  senderName: 'Bob',
  category: 'GENERAL',
  description: 'Supplies inquiry',
  timestamp: Date.now() - 5000,
  status: 'ACTIVE',
  isLocal: false,
  deliveryStatus: 'TRANSMITTED',
  hopCount: 2
};

const prioMed = getIncidentPriority(medicalIncident);
const prioGen = getIncidentPriority(generalIncident);

assert.strictEqual(prioMed.level, 'P1', 'Medical with direct Wi-Fi must be P1 Critical');
assert.ok(prioMed.score > prioGen.score, 'Critical medical must outrank general inquiry');
assert.strictEqual(prioGen.level, 'P3', 'General inquiry should be P3 Medium');
console.log('✓ Priority triage tiering (P1 Critical vs P3 Medium) verified');

// 4. Wi-Fi Radio Proximity without GPS
const directDir = getIncidentDirection(medicalIncident);
assert.strictEqual(directDir.isDirectWifi, true);
assert.ok(directDir.wifiProximity.includes('Direct Wi-Fi'), '0 hops must indicate direct Wi-Fi range');

const relayDir = getIncidentDirection(generalIncident);
assert.strictEqual(relayDir.isDirectWifi, false);
assert.ok(relayDir.wifiProximity.includes('Mesh Relayed'), '2 hops must indicate mesh relay');
console.log('✓ Wi-Fi radio range classification (Direct 1-Hop vs Multi-hop) verified');

// 5. Incident Sorting
const sorted = sortIncidents([generalIncident, medicalIncident]);
assert.strictEqual(sorted[0].id, 'inc_1', 'P1 Medical must be sorted first');
console.log('✓ Incident triage priority sorting verified');

// 6. Precision Distance & Apple-Style Relative Steering
function formatPrecisionDistance(meters) {
  if (meters < 100) return `${meters.toFixed(1)} m`;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function getRelativeSteering(targetBearingDeg, deviceHeadingDeg) {
  const relRaw = deviceHeadingDeg === null ? targetBearingDeg : targetBearingDeg - deviceHeadingDeg;
  let relativeDeg = ((relRaw % 360) + 540) % 360 - 180;
  relativeDeg = Math.round(relativeDeg);
  const absDeg = Math.abs(relativeDeg);
  return { relativeDeg, isAligned: absDeg <= 12 };
}

function smoothHeadingDegrees(prevDeg, nextDeg, alpha = 0.25) {
  if (prevDeg === null) return ((Math.round(nextDeg) % 360) + 360) % 360;
  const delta = (((nextDeg - prevDeg) % 360) + 540) % 360 - 180;
  return ((Math.round(prevDeg + alpha * delta) % 360) + 360) % 360;
}

assert.strictEqual(formatPrecisionDistance(4.26), '4.3 m');
assert.strictEqual(formatPrecisionDistance(240.4), '240 m');
assert.strictEqual(formatPrecisionDistance(1350), '1.35 km');

const aligned = getRelativeSteering(5, 358);
assert.strictEqual(aligned.relativeDeg, 7, 'Shortest arc across North wraparound must be +7°');
assert.strictEqual(aligned.isAligned, true, 'Within ±12° must report aligned');

const turnLeft = getRelativeSteering(350, 20);
assert.strictEqual(turnLeft.relativeDeg, -30, 'Target 350° while facing 20° must steer -30° left');
assert.strictEqual(turnLeft.isAligned, false);

const smoothedNorth = smoothHeadingDegrees(355, 5, 0.5);
assert.strictEqual(smoothedNorth, 0, 'Circular smoothing across 355° -> 5° must average to 0°, not 180°');
console.log('✓ Precision distance, relative steering, and circular compass smoothing verified');

console.log('[TEST] All Incident Priority & Direction tests PASSED successfully!');
