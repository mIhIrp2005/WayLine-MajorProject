// WAYLINE Tactical SOS Proximity Radar & Directional Compass View
// Visualizes nearby emergency distress beacons on an interactive 360° radio proximity radar.

import React, { useState, useEffect } from 'react';
import { 
  ShieldAlert, 
  MapPin, 
  Compass, 
  Navigation2, 
  Wifi, 
  CheckCircle2, 
  ExternalLink,
  ChevronRight,
  Radio
} from 'lucide-react';
import { EmergencyIncident, GeoLocationData } from '../types';
import { 
  getIncidentPriority, 
  getIncidentDirection, 
  calculateDistance, 
  calculateBearing 
} from '../services/incidentTriage';

interface SosRadarViewProps {
  incidents: EmergencyIncident[];
  userLocation: GeoLocationData | null;
  onResolveIncident: (incident: EmergencyIncident) => void;
  onRefreshLocation: () => void;
  locating?: boolean;
}

export const SosRadarView: React.FC<SosRadarViewProps> = ({
  incidents,
  userLocation,
  onResolveIncident,
  onRefreshLocation,
  locating
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [compassSupported, setCompassSupported] = useState<boolean>(false);
  const [compassActive, setCompassActive] = useState<boolean>(false);

  const activeIncidents = incidents.filter(i => i.status === 'ACTIVE');

  // Device orientation / physical compass sensor integration
  useEffect(() => {
    if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      setCompassSupported(true);
    }
  }, []);

  const enableCompass = async () => {
    if (typeof (DeviceOrientationEvent as any)?.requestPermission === 'function') {
      try {
        const response = await (DeviceOrientationEvent as any).requestPermission();
        if (response === 'granted') {
          startOrientationListener();
        }
      } catch (err) {
        console.warn('Compass permission notice:', err);
      }
    } else {
      startOrientationListener();
    }
  };

  const startOrientationListener = () => {
    const handleOrientation = (e: DeviceOrientationEvent) => {
      // webkitCompassHeading for iOS Safari, alpha for Android
      const rawHeading = (e as any).webkitCompassHeading ?? (e.alpha !== null ? (360 - e.alpha) : null);
      if (rawHeading !== null && !isNaN(rawHeading)) {
        setHeading(Math.round(rawHeading));
        setCompassActive(true);
      }
    };

    window.addEventListener('deviceorientationabsolute', handleOrientation as any, true);
    window.addEventListener('deviceorientation', handleOrientation, true);
  };

  // Select first active incident by default if none selected
  useEffect(() => {
    if (activeIncidents.length > 0 && (!selectedId || !activeIncidents.some(i => i.id === selectedId))) {
      setSelectedId(activeIncidents[0].id);
    }
  }, [activeIncidents, selectedId]);

  const selectedIncident = activeIncidents.find(i => i.id === selectedId) || activeIncidents[0] || null;
  const selectedPriority = selectedIncident ? getIncidentPriority(selectedIncident, userLocation) : null;
  const selectedDir = selectedIncident ? getIncidentDirection(selectedIncident, userLocation) : null;

  // Radar size parameters
  const RADAR_SIZE = 300;
  const CENTER = RADAR_SIZE / 2;
  const MAX_RADIUS = CENTER - 24; // Padding from edge

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Tactical Radar Control Bar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        padding: '8px 12px',
        background: 'var(--color-paper-card)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-tactile)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="sonar-wrapper" style={{ width: 24, height: 24 }}>
            <span className="sonar-wave" />
            <Radio size={16} color="#EA644B" />
          </div>
          <span style={{ fontSize: '0.85rem', fontWeight: 900 }}>
            TACTICAL PROXIMITY RADAR • {activeIncidents.length} BEACON{activeIncidents.length === 1 ? '' : 'S'} IN RANGE
          </span>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="btn-tactile btn-sm"
            onClick={onRefreshLocation}
            disabled={locating}
            style={{
              background: userLocation ? 'var(--color-green-tint)' : 'var(--color-paper)',
              fontSize: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              gap: 4
            }}
          >
            <Navigation2 size={13} color={userLocation ? '#73966A' : 'var(--color-ink)'} />
            <span>{locating ? 'Calibrating...' : userLocation ? 'GPS Calibrated' : 'Calibrate GPS'}</span>
          </button>

          {compassSupported && (
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={enableCompass}
              style={{
                background: compassActive ? 'var(--color-yellow)' : 'var(--color-paper)',
                fontSize: '0.75rem',
                display: 'flex',
                alignItems: 'center',
                gap: 4
              }}
            >
              <Compass size={13} color="currentColor" />
              <span>{compassActive ? `Heading: ${heading}°` : 'Align Compass'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Radar Screen Layout */}
      <div className="bento-grid">
        {/* Left Column: Tactical Circular Radar Display (Span 6) */}
        <div className="bento-card col-span-6" style={{ 
          background: '#1F2421', 
          color: '#E8EFE9', 
          display: 'flex', 
          flexDirection: 'column', 
          alignItems: 'center',
          padding: '20px 16px',
          position: 'relative',
          overflow: 'hidden'
        }}>
          {/* Radar Screen Header */}
          <div style={{ 
            width: '100%', 
            display: 'flex', 
            justifyContent: 'space-between', 
            fontSize: '0.72rem', 
            fontFamily: 'var(--font-mono)',
            color: '#89A194',
            marginBottom: 8
          }}>
            <span>RANGE: 300M (WIFI MESH)</span>
            <span>BEARING: {heading !== null ? `${heading}° MAG` : 'TRUE NORTH (0°)'}</span>
          </div>

          {/* SVG Circular Radar Screen — Responsive Scaled */}
          <div style={{ position: 'relative', width: '100%', maxWidth: RADAR_SIZE, aspectRatio: '1/1', display: 'flex', justifyContent: 'center' }}>
            <svg 
              viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}
              style={{ 
                width: '100%',
                height: '100%',
                maxWidth: RADAR_SIZE,
                borderRadius: '50%', 
                background: 'radial-gradient(circle at center, #232B25 0%, #151A16 100%)',
                border: '3px solid #3F4F43',
                boxShadow: 'inset 0 0 20px rgba(0,0,0,0.8), 0 4px 12px rgba(0,0,0,0.5)',
                transform: heading !== null ? `rotate(${-heading}deg)` : 'none',
                transition: 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)'
              }}
            >
              {/* Concentric Distance Rings */}
              {/* Ring 1: Direct Wi-Fi Line of Sight (~50m) */}
              <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS * 0.33} fill="none" stroke="#73966A" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.6" />
              {/* Ring 2: Medium Mesh Range (~150m) */}
              <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS * 0.66} fill="none" stroke="#F2D77A" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.5" />
              {/* Ring 3: Extended Multi-hop Mesh (~300m+) */}
              <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS} fill="none" stroke="#EA644B" strokeWidth="1.5" opacity="0.4" />

              {/* Crosshairs: North-South & East-West Axes */}
              <line x1={CENTER} y1={12} x2={CENTER} y2={RADAR_SIZE - 12} stroke="#3F4F43" strokeWidth="1" />
              <line x1={12} y1={CENTER} x2={RADAR_SIZE - 12} y2={CENTER} stroke="#3F4F43" strokeWidth="1" />

              {/* 45° Diagonal Guide Lines */}
              <line x1={CENTER - MAX_RADIUS * 0.707} y1={CENTER - MAX_RADIUS * 0.707} x2={CENTER + MAX_RADIUS * 0.707} y2={CENTER + MAX_RADIUS * 0.707} stroke="#2D3830" strokeWidth="0.8" />
              <line x1={CENTER - MAX_RADIUS * 0.707} y1={CENTER + MAX_RADIUS * 0.707} x2={CENTER + MAX_RADIUS * 0.707} y2={CENTER - MAX_RADIUS * 0.707} stroke="#2D3830" strokeWidth="0.8" />

              {/* Cardinal Perimeter Labels */}
              <text x={CENTER} y={20} fill="#EA644B" fontSize="12" fontWeight="900" textAnchor="middle" fontFamily="sans-serif">N</text>
              <text x={RADAR_SIZE - 14} y={CENTER + 4} fill="#89A194" fontSize="11" fontWeight="800" textAnchor="middle" fontFamily="sans-serif">E</text>
              <text x={CENTER} y={RADAR_SIZE - 10} fill="#89A194" fontSize="11" fontWeight="800" textAnchor="middle" fontFamily="sans-serif">S</text>
              <text x={14} y={CENTER + 4} fill="#89A194" fontSize="11" fontWeight="800" textAnchor="middle" fontFamily="sans-serif">W</text>

              {/* Range Markers Text */}
              <text x={CENTER + 4} y={CENTER - (MAX_RADIUS * 0.33) + 10} fill="#73966A" fontSize="8" fontFamily="monospace">50m (Wi-Fi)</text>
              <text x={CENTER + 4} y={CENTER - (MAX_RADIUS * 0.66) + 10} fill="#F2D77A" fontSize="8" fontFamily="monospace">150m</text>
              <text x={CENTER + 4} y={CENTER - MAX_RADIUS + 10} fill="#EA644B" fontSize="8" fontFamily="monospace">300m</text>

              {/* Center Marker: Current Device (You) */}
              <circle cx={CENTER} cy={CENTER} r="5" fill="#58A6FF" stroke="#FFFFFF" strokeWidth="2" />
            </svg>

            {/* Sweeping Radar Scanner Line */}
            <div style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: RADAR_SIZE,
              height: RADAR_SIZE,
              borderRadius: '50%',
              pointerEvents: 'none',
              background: 'conic-gradient(from 0deg at 50% 50%, rgba(115, 150, 106, 0.28) 0deg, rgba(115, 150, 106, 0.0) 60deg, transparent 60deg)',
              animation: 'spin 4s linear infinite'
            }} />

            {/* Render Active Distress Blips on Radar */}
            {activeIncidents.map((inc, index) => {
              const isSelected = inc.id === selectedId;
              const prio = getIncidentPriority(inc, userLocation);

              let angleDeg = (index * (360 / Math.max(activeIncidents.length, 1))) + 30; // Fallback distributed angle
              let radiusRatio = 0.45;

              if (userLocation && inc.location) {
                const dist = calculateDistance(
                  userLocation.latitude,
                  userLocation.longitude,
                  inc.location.latitude,
                  inc.location.longitude
                );
                const { degrees } = calculateBearing(
                  userLocation.latitude,
                  userLocation.longitude,
                  inc.location.latitude,
                  inc.location.longitude
                );
                angleDeg = degrees;

                if (dist <= 50) {
                  radiusRatio = 0.15 + (dist / 50) * 0.18; // 0-50m
                } else if (dist <= 150) {
                  radiusRatio = 0.33 + ((dist - 50) / 100) * 0.33; // 50-150m
                } else {
                  radiusRatio = Math.min(0.66 + ((dist - 150) / 350) * 0.28, 0.94); // 150m+
                }
              } else {
                // No GPS: plot based on Wi-Fi hop count
                const hop = inc.hopCount ?? 0;
                radiusRatio = hop === 0 ? 0.25 : Math.min(0.55 + hop * 0.15, 0.90);
              }

              // Transform bearing angle (0° = North = straight up) into Cartesian coords
              const rad = (angleDeg - 90) * (Math.PI / 180);
              const blipX = CENTER + Math.cos(rad) * (MAX_RADIUS * radiusRatio);
              const blipY = CENTER + Math.sin(rad) * (MAX_RADIUS * radiusRatio);

              const blipColor = prio.level === 'P1' ? '#EA644B' : prio.level === 'P2' ? '#F2D77A' : '#A9CDE0';

              return (
                <div
                  key={inc.id}
                  onClick={() => setSelectedId(inc.id)}
                  title={`${inc.category}: ${inc.description}`}
                  style={{
                    position: 'absolute',
                    left: `${blipX}px`,
                    top: `${blipY}px`,
                    transform: 'translate(-50%, -50%)',
                    cursor: 'pointer',
                    zIndex: isSelected ? 20 : 10
                  }}
                >
                  {/* Pulsing Beacon Ring */}
                  <div style={{
                    position: 'absolute',
                    inset: -6,
                    borderRadius: '50%',
                    border: `2px solid ${blipColor}`,
                    animation: 'sonar-pulse 1.8s infinite',
                    opacity: 0.8
                  }} />

                  {/* Core Blip Target */}
                  <div style={{
                    width: isSelected ? 18 : 14,
                    height: isSelected ? 18 : 14,
                    borderRadius: '50%',
                    background: blipColor,
                    border: isSelected ? '2px solid #FFFFFF' : '1.5px solid #292D29',
                    boxShadow: `0 0 8px ${blipColor}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.6rem',
                    fontWeight: 900,
                    color: '#292D29'
                  }}>
                    {index + 1}
                  </div>

                  {/* Target Label Callout */}
                  <div style={{
                    position: 'absolute',
                    left: 20,
                    top: -6,
                    background: '#292D29',
                    color: '#FFFFFF',
                    border: `1px solid ${blipColor}`,
                    borderRadius: 4,
                    padding: '1px 5px',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none'
                  }}>
                    [{inc.category.slice(0, 4)}]
                  </div>
                </div>
              );
            })}
          </div>

          {/* Legend and Range Guide */}
          <div style={{
            display: 'flex',
            gap: 12,
            marginTop: 16,
            fontSize: '0.72rem',
            fontFamily: 'var(--font-mono)',
            flexWrap: 'wrap',
            justifyContent: 'center'
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#73966A' }} />
              Inner: Direct Wi-Fi (&lt;50m)
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#F2D77A' }} />
              Mid: Mesh (50-150m)
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#EA644B' }} />
              Outer: Extended Mesh
            </span>
          </div>
        </div>

        {/* Right Column: Selected Target Tactical Dossier (Span 6) */}
        <div className="bento-card col-span-6" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-header">
            <span className="card-title">
              <ShieldAlert size={16} color="var(--color-coral)" />
              TARGET HUD DOSSIER
            </span>
            {selectedPriority && (
              <span className={`pill ${selectedPriority.badgeClass}`} style={{ fontWeight: 900 }}>
                {selectedPriority.label}
              </span>
            )}
          </div>

          {selectedIncident && selectedDir && selectedPriority ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                {/* Category & Status */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontSize: '1.1rem', fontWeight: 900, color: '#EA644B' }}>
                    [{selectedIncident.category}] EMERGENCY
                  </span>
                  <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--color-ink-muted)' }}>
                    Reported {new Date(selectedIncident.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                {/* Distress Description */}
                <div style={{
                  padding: '12px 14px',
                  background: 'var(--color-paper)',
                  border: '1.5px solid var(--color-ink)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.95rem',
                  fontWeight: 700,
                  lineHeight: 1.4,
                  marginBottom: 14
                }}>
                  {selectedIncident.description}
                </div>

                {/* Target Bearing & Distance Telemetry Card */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  gap: 8,
                  marginBottom: 14
                }}>
                  <div style={{
                    padding: '10px 12px',
                    background: 'var(--color-paper-dark)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)'
                  }}>
                    <div style={{ fontSize: '0.68rem', fontWeight: 800, color: 'var(--color-ink-muted)' }}>
                      DIRECTION & VECTOR
                    </div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900, marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{selectedDir.arrow}</span>
                      <span>{selectedDir.cardinal || 'Wi-Fi Omni'}</span>
                      {selectedDir.bearingDegrees !== undefined && (
                        <span style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                          ({selectedDir.bearingDegrees}°)
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{
                    padding: '10px 12px',
                    background: 'var(--color-paper-dark)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)'
                  }}>
                    <div style={{ fontSize: '0.68rem', fontWeight: 800, color: 'var(--color-ink-muted)' }}>
                      ESTIMATED RANGE
                    </div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900, marginTop: 2, color: 'var(--color-coral)' }}>
                      {selectedDir.distanceFormatted || selectedDir.wifiProximity}
                    </div>
                  </div>
                </div>

                {/* Radio Link & GPS Coordinates */}
                <div style={{
                  padding: '10px 12px',
                  background: 'var(--color-paper-dark)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.78rem',
                  fontFamily: 'var(--font-mono)',
                  marginBottom: 14
                }}>
                  <div><strong>Radio Link:</strong> {selectedDir.wifiProximity}</div>
                  {selectedIncident.location ? (
                    <div style={{ marginTop: 4 }}>
                      <strong>GPS:</strong> {selectedIncident.location.latitude}, {selectedIncident.location.longitude} (±{selectedIncident.location.accuracy}m)
                    </div>
                  ) : (
                    <div style={{ marginTop: 4, color: 'var(--color-ink-muted)' }}>
                      No hardware GPS. Position tracked via Wi-Fi radio mesh.
                    </div>
                  )}
                  <div style={{ marginTop: 4 }}>
                    <strong>Caller:</strong> {selectedIncident.senderName} ({selectedIncident.senderId})
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {selectedIncident.location && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${selectedIncident.location.latitude},${selectedIncident.location.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-tactile btn-sm"
                    style={{
                      flex: 1,
                      textDecoration: 'none',
                      background: 'var(--color-yellow)',
                      color: '#292D29',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6
                    }}
                  >
                    <ExternalLink size={14} />
                    <span>Open in Maps</span>
                  </a>
                )}

                <button
                  type="button"
                  className="btn-tactile btn-sm btn-green"
                  onClick={() => onResolveIncident(selectedIncident)}
                  style={{ flex: 1 }}
                >
                  <CheckCircle2 size={14} />
                  <span>Mark Resolved / Safe</span>
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center', padding: '32px 0' }}>
              <CheckCircle2 size={40} color="#73966A" style={{ marginBottom: 10 }} />
              <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>No Active Distress Beacons</div>
              <p style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)', marginTop: 4 }}>
                All clear. Emergency broadcasts will instantly appear on the radar scope.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
