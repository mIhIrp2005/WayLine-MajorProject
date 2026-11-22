// WAYLINE Emergency Incident Triage, Priority Scoring & Directional Navigation Engine
// Calculates triage priority, distance (Haversine), bearing direction, and Wi-Fi mesh radio proximity.

import { EmergencyIncident, GeoLocationData } from '../types';

export interface DirectionData {
  distanceMeters?: number;
  distanceFormatted?: string;
  bearingDegrees?: number;
  cardinal?: string;
  arrow: string;
  wifiProximity: string;
  isDirectWifi: boolean;
  isLocal: boolean;
}

export interface PriorityData {
  level: 'P1' | 'P2' | 'P3' | 'RESOLVED';
  label: string;
  score: number;
  color: string;
  badgeClass: string;
  reason: string;
}

const CARDINALS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'] as const;
const ARROWS = ['↑', '↗', '↗', '→', '→', '↘', '↘', '↓', '↓', '↙', '↙', '←', '←', '↖', '↖', '↑'] as const;

/**
 * Calculates Haversine distance in meters between two geographical points
 */
export function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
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

/**
 * Calculates initial compass bearing (0-360 degrees) and cardinal direction from origin to destination
 */
export function calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): { degrees: number; cardinal: string; arrow: string } {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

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

/**
 * Formats a metric distance in human-friendly notation (e.g. 45m or 1.2km)
 */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${meters}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

/**
 * Computes directional vector and radio proximity for an incident
 */
export function getIncidentDirection(
  incident: EmergencyIncident, 
  userLocation?: GeoLocationData | null
): DirectionData {
  const isLocal = Boolean(incident.isLocal);
  const hopCount = incident.hopCount ?? (isLocal ? 0 : 0);
  const isDirectWifi = hopCount === 0;

  const wifiProximity = isLocal
    ? 'This Device'
    : isDirectWifi
      ? 'Direct Wi-Fi (~15-50m Range)'
      : `Mesh Relayed (${hopCount} hop${hopCount > 1 ? 's' : ''} • ~${(hopCount + 1) * 40}m+)`;

  if (isLocal) {
    return {
      arrow: '●',
      wifiProximity,
      isDirectWifi: true,
      isLocal: true
    };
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

/**
 * Evaluates triage priority (P1 Critical, P2 High, P3 Medium, Resolved)
 * Synthesizes category severity, radio hop count, distance proximity, and elapsed time.
 */
export function getIncidentPriority(
  incident: EmergencyIncident,
  userLocation?: GeoLocationData | null
): PriorityData {
  if (incident.status === 'RESOLVED' || incident.status === 'SAFE') {
    return {
      level: 'RESOLVED',
      label: 'RESOLVED',
      score: 0,
      color: '#73966A',
      badgeClass: 'pill-green',
      reason: 'Incident marked safe'
    };
  }

  let score = 50;
  let reason = 'Active incident';

  // 1. Category severity weight
  switch (incident.category) {
    case 'MEDICAL':
      score = 90;
      reason = 'Life-threatening medical emergency';
      break;
    case 'TRAPPED':
      score = 90;
      reason = 'Person trapped / collapse rescue';
      break;
    case 'FLOOD':
      score = 75;
      reason = 'Hazardous flood / water rising';
      break;
    case 'RESCUE':
      score = 70;
      reason = 'Extraction / evacuation request';
      break;
    case 'GENERAL':
    default:
      score = 50;
      reason = 'General distress report';
      break;
  }

  // 2. Proximity boost: closer victims need immediate response
  if (userLocation && incident.location) {
    const dist = calculateDistance(
      userLocation.latitude,
      userLocation.longitude,
      incident.location.latitude,
      incident.location.longitude
    );
    if (dist < 100) {
      score += 15; // Immediate walking distance
    } else if (dist < 300) {
      score += 8;
    }
  } else if (incident.hopCount === 0 && !incident.isLocal) {
    // Direct Wi-Fi neighbor (within ~30m radio line-of-sight)
    score += 10;
  }

  // 3. Classify into triage tiers
  if (score >= 85) {
    return {
      level: 'P1',
      label: 'P1 • CRITICAL',
      score,
      color: '#EA644B',
      badgeClass: 'pill-coral',
      reason
    };
  }

  if (score >= 65) {
    return {
      level: 'P2',
      label: 'P2 • HIGH',
      score,
      color: '#F2D77A',
      badgeClass: 'pill-yellow',
      reason
    };
  }

  return {
    level: 'P3',
    label: 'P3 • MEDIUM',
    score,
    color: '#A9CDE0',
    badgeClass: 'pill-blue',
    reason
  };
}

/**
 * Sorts incidents by priority descending (P1 first, then closest distance, then newest)
 */
export function sortIncidents(
  incidents: EmergencyIncident[],
  userLocation?: GeoLocationData | null,
  sortBy: 'PRIORITY' | 'DISTANCE' | 'TIME' = 'PRIORITY'
): EmergencyIncident[] {
  return [...incidents].sort((a, b) => {
    // Resolved incidents always sink to the bottom
    const aActive = a.status === 'ACTIVE' ? 1 : 0;
    const bActive = b.status === 'ACTIVE' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;

    if (sortBy === 'PRIORITY') {
      const prioA = getIncidentPriority(a, userLocation).score;
      const prioB = getIncidentPriority(b, userLocation).score;
      if (prioA !== prioB) return prioB - prioA;
    }

    if (sortBy === 'DISTANCE' && userLocation) {
      const distA = a.location ? calculateDistance(userLocation.latitude, userLocation.longitude, a.location.latitude, a.location.longitude) : Infinity;
      const distB = b.location ? calculateDistance(userLocation.latitude, userLocation.longitude, b.location.latitude, b.location.longitude) : Infinity;
      if (distA !== distB) return distA - distB;
    }

    // Default or tie-breaker: newest first
    return b.timestamp - a.timestamp;
  });
}
