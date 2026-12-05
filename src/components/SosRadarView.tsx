// WAYLINE Live Proximity Radar
// Clean, instrument-grade 360° PPI proximity radar with real-time heading & position motion.

import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldAlert,
  Compass,
  Navigation2,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Radio,
  Minus,
  Plus
} from 'lucide-react';
import { EmergencyIncident, GeoLocationData } from '../types';
import {
  getIncidentPriority,
  getIncidentDirection,
  calculateDistanceExact,
  calculateBearing,
  getRelativeSteering,
  smoothHeadingDegrees
} from '../services/incidentTriage';
import {
  parseCoordinatesInput,
  setBaseAnchorLocation,
  clearBaseAnchorLocation,
  getBaseAnchorLocation,
  selectBestLocation,
  formatLocationLabel
} from '../services/geolocation';
import { transport } from '../services/transport';

interface SosRadarViewProps {
  incidents: EmergencyIncident[];
  userLocation: GeoLocationData | null;
  onResolveIncident: (incident: EmergencyIncident) => void;
  onRefreshLocation: () => void;
  locating?: boolean;
  initialSelectedId?: string | null;
  onLocationPin?: (loc: GeoLocationData | null) => void;
}

const RANGE_PRESETS = [25, 60, 150, 300, 1000] as const;

export const SosRadarView: React.FC<SosRadarViewProps> = ({
  incidents,
  userLocation,
  onResolveIncident,
  onRefreshLocation,
  locating,
  initialSelectedId,
  onLocationPin
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId || null);
  const [showPinBar, setShowPinBar] = useState<boolean>(false);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [manualRangeIndex, setManualRangeIndex] = useState<number | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [compassSupported, setCompassSupported] = useState<boolean>(false);
  const [compassActive, setCompassActive] = useState<boolean>(false);
  const [closingRateMps, setClosingRateMps] = useState<number | null>(null);

  const headingRef = useRef<number | null>(null);
  const hasAbsoluteRef = useRef<boolean>(false);
  const lastMotionRef = useRef<{ id: string; dist: number; ts: number } | null>(null);

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  const handlePinCoords = () => {
    const parsed = parseCoordinatesInput(pinInput);
    if (!parsed) {
      setPinError('Paste "lat, lng" or a Google/Apple Maps link.');
      return;
    }
    const anchor = setBaseAnchorLocation(parsed.latitude, parsed.longitude);
    onLocationPin?.(anchor);
    transport.publishGeoAnchor(anchor);
    setPinInput('');
    setPinError(null);
    setShowPinBar(false);
  };

  const handleClearPin = () => {
    clearBaseAnchorLocation();
    onLocationPin?.(selectBestLocation(null));
    setPinError(null);
    setShowPinBar(false);
  };

  const activeIncidents = incidents.filter((i) => i.status === 'ACTIVE');

  // Attach compass sensor listeners (prefers absolute magnetometer readings)
  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    setCompassSupported(true);

    const handleOrientation = (e: DeviceOrientationEvent, isAbsoluteSource: boolean) => {
      const webkitHeading = (e as any).webkitCompassHeading;
      const isAbsolute = isAbsoluteSource || e.absolute === true || typeof webkitHeading === 'number';
      if (isAbsolute) hasAbsoluteRef.current = true;
      else if (hasAbsoluteRef.current) return;

      const raw = typeof webkitHeading === 'number'
        ? webkitHeading
        : e.alpha !== null
          ? (360 - e.alpha) % 360
          : null;

      if (raw !== null && !isNaN(raw)) {
        const smoothed = smoothHeadingDegrees(headingRef.current, raw, 0.25);
        headingRef.current = smoothed;
        setHeading(smoothed);
        setCompassActive(true);
      }
    };

    const onAbs = (e: Event) => handleOrientation(e as DeviceOrientationEvent, true);
    const onRel = (e: Event) => handleOrientation(e as DeviceOrientationEvent, false);

    const needsPrompt = typeof (DeviceOrientationEvent as any)?.requestPermission === 'function';
    if (!needsPrompt) {
      window.addEventListener('deviceorientationabsolute', onAbs, true);
      window.addEventListener('deviceorientation', onRel, true);
    }

    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbs, true);
      window.removeEventListener('deviceorientation', onRel, true);
    };
  }, []);

  const enableCompass = async () => {
    if (typeof (DeviceOrientationEvent as any)?.requestPermission === 'function') {
      try {
        const response = await (DeviceOrientationEvent as any).requestPermission();
        if (response !== 'granted') return;
      } catch (err) {
        console.warn('Compass permission notice:', err);
        return;
      }
    }
    const handleOnce = (e: Event) => {
      const ev = e as DeviceOrientationEvent;
      const raw = (ev as any).webkitCompassHeading ?? (ev.alpha !== null ? (360 - ev.alpha) % 360 : null);
      if (raw !== null && !isNaN(raw)) {
        const smoothed = smoothHeadingDegrees(headingRef.current, raw, 0.3);
        headingRef.current = smoothed;
        setHeading(smoothed);
        setCompassActive(true);
      }
    };
    window.addEventListener('deviceorientationabsolute', handleOnce, true);
    window.addEventListener('deviceorientation', handleOnce, true);
  };

  useEffect(() => {
    if (activeIncidents.length > 0 && (!selectedId || !activeIncidents.some((i) => i.id === selectedId))) {
      setSelectedId(activeIncidents[0].id);
    }
  }, [activeIncidents, selectedId]);

  const selectedIncident = activeIncidents.find((i) => i.id === selectedId) || activeIncidents[0] || null;
  const selectedPriority = selectedIncident ? getIncidentPriority(selectedIncident, userLocation) : null;
  const selectedDir = selectedIncident ? getIncidentDirection(selectedIncident, userLocation) : null;

  const steering = selectedDir?.bearingDegrees !== undefined
    ? getRelativeSteering(selectedDir.bearingDegrees, heading)
    : null;

  // Live closing / receding velocity (m/s) computed from consecutive distance updates
  useEffect(() => {
    if (!selectedIncident || selectedDir?.distanceExactMeters === undefined) {
      setClosingRateMps(null);
      return;
    }
    const cur = selectedDir.distanceExactMeters;
    const now = Date.now();
    const prev = lastMotionRef.current;
    if (!prev || prev.id !== selectedIncident.id) {
      lastMotionRef.current = { id: selectedIncident.id, dist: cur, ts: now };
      setClosingRateMps(0);
      return;
    }
    const dt = (now - prev.ts) / 1000;
    if (dt >= 1.2) {
      const rate = Number(((cur - prev.dist) / dt).toFixed(1));
      setClosingRateMps(Math.abs(rate) < 0.15 ? 0 : rate);
      lastMotionRef.current = { id: selectedIncident.id, dist: cur, ts: now };
    }
  }, [selectedIncident?.id, selectedDir?.distanceExactMeters, userLocation?.timestamp]);

  // Adaptive range scale: zooms tightly (25m / 60m) for close proximity so walking visibly moves targets
  const focusDist = selectedDir?.distanceExactMeters ?? activeIncidents.reduce((max, inc) => {
    if (userLocation && inc.location) {
      return Math.max(max, calculateDistanceExact(userLocation.latitude, userLocation.longitude, inc.location.latitude, inc.location.longitude));
    }
    return max;
  }, 0);

  const autoRangeIndex = focusDist > 350 ? 4 : focusDist > 140 ? 3 : focusDist > 55 ? 2 : focusDist > 22 ? 1 : 0;
  const effectiveRangeIndex = manualRangeIndex !== null ? manualRangeIndex : autoRangeIndex;
  const radarScaleMeters = RANGE_PRESETS[effectiveRangeIndex];

  const RADAR_SIZE = 320;
  const CENTER = RADAR_SIZE / 2;
  const MAX_RADIUS = CENTER - 26;

  // Subtle tick marks every 30 degrees (12 major azimuth markers)
  const azimuthTicks = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

  const steerLabel = steering
    ? steering.isAligned
      ? 'ON COURSE'
      : steering.relativeDeg > 0
        ? `TURN R ${Math.abs(steering.relativeDeg)}°`
        : `TURN L ${Math.abs(steering.relativeDeg)}°`
    : 'AWAITING BEARING';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Instrument Control Bar */}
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
          <Radio size={15} color="var(--color-ink)" />
          <span style={{ fontSize: '0.82rem', fontWeight: 800, letterSpacing: '0.02em' }}>
            LIVE PROXIMITY RADAR ({activeIncidents.length})
          </span>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-tactile btn-sm"
            onClick={onRefreshLocation}
            disabled={locating}
            style={{
              background: userLocation?.fixQuality === 'HIGH' ? 'var(--color-green-tint)' : 'var(--color-paper)',
              borderColor: userLocation?.fixQuality === 'HIGH' ? 'var(--color-green-border)' : 'var(--color-border)',
              fontSize: '0.73rem'
            }}
          >
            <Navigation2 size={13} color={userLocation ? 'var(--color-green)' : 'var(--color-ink)'} />
            <span>
              {locating ? 'Refining GPS...' : userLocation ? formatLocationLabel(userLocation) : 'Acquire GPS'}
            </span>
          </button>

          <button
            type="button"
            className="btn-tactile btn-sm"
            onClick={() => { setShowPinBar((v) => !v); setPinError(null); }}
            style={{
              background: getBaseAnchorLocation() ? 'var(--color-blue-tint)' : 'var(--color-paper)',
              fontSize: '0.73rem'
            }}
          >
            <MapPin size={13} />
            <span>{getBaseAnchorLocation() ? 'Edit Anchor' : 'Pin Coords'}</span>
          </button>

          {compassSupported && (
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={enableCompass}
              style={{
                background: compassActive ? 'var(--color-blue-tint)' : 'var(--color-paper)',
                borderColor: compassActive ? 'var(--color-blue-border)' : 'var(--color-border)',
                fontSize: '0.73rem'
              }}
            >
              <Compass size={13} color={compassActive ? 'var(--color-blue)' : 'currentColor'} />
              <span>{compassActive ? `${heading}°` : 'Enable Compass'}</span>
            </button>
          )}
        </div>
      </div>

      {showPinBar && (
        <div style={{
          display: 'flex',
          gap: 8,
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: '8px 12px',
          background: 'var(--color-paper-card)',
          border: '1px solid var(--color-blue-border)',
          borderRadius: 'var(--radius-md)'
        }}>
          <input
            type="text"
            value={pinInput}
            onChange={(e) => { setPinInput(e.target.value); setPinError(null); }}
            placeholder="Paste Google/Apple Maps URL or lat, lng..."
            style={{
              flex: '1 1 220px',
              padding: '5px 10px',
              fontSize: '0.8rem',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)',
              background: 'var(--color-paper)'
            }}
          />
          <button type="button" className="btn-tactile btn-sm btn-green" onClick={handlePinCoords}>
            Save Anchor (±5m)
          </button>
          {getBaseAnchorLocation() && (
            <button type="button" className="btn-tactile btn-sm" onClick={handleClearPin}>
              Clear Pin
            </button>
          )}
          {pinError && (
            <span style={{ fontSize: '0.74rem', color: 'var(--color-coral)', fontWeight: 700 }}>{pinError}</span>
          )}
        </div>
      )}

      {/* Main Split Layout: Professional PPI Radar + Target Dossier */}
      <div className="bento-grid">
        <div className="bento-card col-span-6" style={{
          background: '#0F172A',
          color: '#E2E8F0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '16px 14px',
          borderColor: '#1E293B'
        }}>
          {/* Top Scope Metadata & Range Zoom Controls */}
          <div style={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            fontSize: '0.72rem',
            fontFamily: 'var(--font-mono)',
            color: '#94A3B8',
            marginBottom: 10
          }}>
            <span>{heading !== null ? `HDG ${heading}° MAG (LIVE)` : 'NORTH UP'}</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                aria-label="Zoom in radar range"
                onClick={() => setManualRangeIndex(Math.max(0, effectiveRangeIndex - 1))}
                disabled={effectiveRangeIndex === 0}
                style={{
                  background: '#1E293B',
                  border: '1px solid #334155',
                  color: '#E2E8F0',
                  borderRadius: 4,
                  width: 22,
                  height: 22,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: effectiveRangeIndex === 0 ? 'default' : 'pointer',
                  opacity: effectiveRangeIndex === 0 ? 0.4 : 1
                }}
              >
                <Minus size={12} />
              </button>
              <span style={{ minWidth: 54, textAlign: 'center', color: '#E2E8F0', fontWeight: 700 }}>
                {radarScaleMeters >= 1000 ? '1.0 km' : `${radarScaleMeters} m`}
              </span>
              <button
                type="button"
                aria-label="Zoom out radar range"
                onClick={() => setManualRangeIndex(Math.min(RANGE_PRESETS.length - 1, effectiveRangeIndex + 1))}
                disabled={effectiveRangeIndex === RANGE_PRESETS.length - 1}
                style={{
                  background: '#1E293B',
                  border: '1px solid #334155',
                  color: '#E2E8F0',
                  borderRadius: 4,
                  width: 22,
                  height: 22,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: effectiveRangeIndex === RANGE_PRESETS.length - 1 ? 'default' : 'pointer',
                  opacity: effectiveRangeIndex === RANGE_PRESETS.length - 1 ? 0.4 : 1
                }}
              >
                <Plus size={12} />
              </button>
              {manualRangeIndex !== null && (
                <button
                  type="button"
                  onClick={() => setManualRangeIndex(null)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#60A5FA',
                    fontSize: '0.68rem',
                    fontFamily: 'var(--font-mono)',
                    cursor: 'pointer',
                    padding: '0 4px'
                  }}
                >
                  AUTO
                </button>
              )}
            </div>
          </div>

          {/* Target Switcher Bar */}
          {activeIncidents.length > 1 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', marginBottom: 10 }}>
              {activeIncidents.map((inc, idx) => (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => setSelectedId(inc.id)}
                  style={{
                    padding: '3px 9px',
                    borderRadius: 4,
                    border: inc.id === selectedIncident?.id ? '1px solid #93C5FD' : '1px solid #334155',
                    background: inc.id === selectedIncident?.id ? '#1E3A5F' : '#1E293B',
                    color: '#F1F5F9',
                    fontSize: '0.7rem',
                    fontFamily: 'var(--font-mono)',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  T{idx + 1} {inc.category.slice(0, 4)}
                </button>
              ))}
            </div>
          )}

          {/* Clean Calm PPI Proximity Radar Scope */}
          <div style={{ position: 'relative', width: '100%', maxWidth: RADAR_SIZE, aspectRatio: '1 / 1' }}>
            <svg
              viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}
              style={{
                width: '100%',
                height: '100%',
                borderRadius: '50%',
                background: '#0B1220',
                border: '1.5px solid #334155',
                display: 'block'
              }}
            >
              {/* Concentric Range Rings */}
              <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS * 0.33} fill="none" stroke="#1E293B" strokeWidth="1" />
              <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS * 0.66} fill="none" stroke="#1E293B" strokeWidth="1" />
              <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS} fill="none" stroke="#334155" strokeWidth="1" />

              <text x={CENTER + 4} y={CENTER - MAX_RADIUS * 0.33 + 10} fill="#64748B" fontSize="8" fontFamily="monospace">
                {Math.round(radarScaleMeters * 0.33)}m
              </text>
              <text x={CENTER + 4} y={CENTER - MAX_RADIUS * 0.66 + 10} fill="#64748B" fontSize="8" fontFamily="monospace">
                {Math.round(radarScaleMeters * 0.66)}m
              </text>
              <text x={CENTER + 4} y={CENTER - MAX_RADIUS + 10} fill="#94A3B8" fontSize="8" fontFamily="monospace">
                {radarScaleMeters}m
              </text>

              {/* Rotating Compass Grid & Moving Target Layer */}
              <g
                transform={`rotate(${-(heading ?? 0)} ${CENTER} ${CENTER})`}
                style={{ transition: 'transform 160ms linear' }}
              >
                <line x1={CENTER} y1={16} x2={CENTER} y2={RADAR_SIZE - 16} stroke="#1E293B" strokeWidth="1" />
                <line x1={16} y1={CENTER} x2={RADAR_SIZE - 16} y2={CENTER} stroke="#1E293B" strokeWidth="1" />

                {azimuthTicks.map((deg) => {
                  const rad = (deg - 90) * (Math.PI / 180);
                  const x1 = CENTER + Math.cos(rad) * (MAX_RADIUS - 4);
                  const y1 = CENTER + Math.sin(rad) * (MAX_RADIUS - 4);
                  const x2 = CENTER + Math.cos(rad) * MAX_RADIUS;
                  const y2 = CENTER + Math.sin(rad) * MAX_RADIUS;
                  return <line key={deg} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#475569" strokeWidth="1" />;
                })}

                <text x={CENTER} y={20} fill="#F87171" fontSize="10" fontWeight="800" fontFamily="monospace" textAnchor="middle">N</text>
                <text x={RADAR_SIZE - 14} y={CENTER + 4} fill="#94A3B8" fontSize="9.5" fontWeight="700" fontFamily="monospace" textAnchor="middle">E</text>
                <text x={CENTER} y={RADAR_SIZE - 10} fill="#94A3B8" fontSize="9.5" fontWeight="700" fontFamily="monospace" textAnchor="middle">S</text>
                <text x={14} y={CENTER + 4} fill="#94A3B8" fontSize="9.5" fontWeight="700" fontFamily="monospace" textAnchor="middle">W</text>

                {/* Live Moving Target Blips */}
                {activeIncidents.map((inc, index) => {
                  const isSelected = inc.id === selectedIncident?.id;
                  const prio = getIncidentPriority(inc, userLocation);
                  let angleDeg = (index * (360 / Math.max(activeIncidents.length, 1))) + 30;
                  let radiusRatio = 0.45;
                  let uncRadiusPx = 0;

                  if (userLocation && inc.location) {
                    const dist = calculateDistanceExact(
                      userLocation.latitude,
                      userLocation.longitude,
                      inc.location.latitude,
                      inc.location.longitude
                    );
                    angleDeg = calculateBearing(
                      userLocation.latitude,
                      userLocation.longitude,
                      inc.location.latitude,
                      inc.location.longitude
                    ).degrees;
                    radiusRatio = dist <= 1.5 ? 0.04 : Math.min(0.95, Math.max(0.06, dist / radarScaleMeters));
                    uncRadiusPx = Math.min(26, Math.max(7, (inc.location.accuracy / radarScaleMeters) * MAX_RADIUS));
                  } else {
                    const hop = inc.hopCount ?? 0;
                    radiusRatio = hop === 0 ? 0.25 : Math.min(0.55 + hop * 0.15, 0.9);
                  }

                  const rad = (angleDeg - 90) * (Math.PI / 180);
                  const bx = Number((CENTER + Math.cos(rad) * (MAX_RADIUS * radiusRatio)).toFixed(2));
                  const by = Number((CENTER + Math.sin(rad) * (MAX_RADIUS * radiusRatio)).toFixed(2));
                  const blipColor = prio.level === 'P1' ? '#EF4444' : prio.level === 'P2' ? '#F59E0B' : '#38BDF8';

                  return (
                    <g key={inc.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedId(inc.id)}>
                      {isSelected && (
                        <line
                          x1={CENTER}
                          y1={CENTER}
                          x2={bx}
                          y2={by}
                          stroke={blipColor}
                          strokeWidth="1.25"
                          strokeDasharray="3 3"
                          opacity="0.8"
                        />
                      )}
                      <g transform={`translate(${bx}, ${by})`} style={{ transition: 'transform 280ms ease-out' }}>
                        {uncRadiusPx > 0 && (
                          <circle cx={0} cy={0} r={uncRadiusPx} fill={blipColor} fillOpacity="0.1" stroke={blipColor} strokeWidth="0.75" strokeOpacity="0.45" />
                        )}
                        {isSelected && (
                          <circle cx={0} cy={0} r={13} fill="none" stroke="#E2E8F0" strokeWidth="1" strokeDasharray="2 2" opacity="0.75" />
                        )}
                        <circle
                          cx={0}
                          cy={0}
                          r={isSelected ? 7.5 : 6}
                          fill={blipColor}
                          stroke="#0F172A"
                          strokeWidth="1.5"
                        />
                        <text x={0} y={-11} textAnchor="middle" fontSize="8.5" fontFamily="monospace" fontWeight="700" fill="#E2E8F0">
                          T{index + 1}
                        </text>
                      </g>
                    </g>
                  );
                })}
              </g>

              {/* Fixed Ownship Forward Vector Marker */}
              <polygon points={`${CENTER},${CENTER - 12} ${CENTER - 4},${CENTER - 3} ${CENTER + 4},${CENTER - 3}`} fill="#60A5FA" />
              <circle cx={CENTER} cy={CENTER} r="4" fill="#60A5FA" stroke="#0F172A" strokeWidth="1.5" />
            </svg>
          </div>

          {/* Live Proximity Telemetry Readout Strip */}
          {selectedIncident && selectedDir ? (
            <div style={{
              width: '100%',
              marginTop: 12,
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 6,
              fontFamily: 'var(--font-mono)',
              fontSize: '0.73rem'
            }}>
              <div style={{ background: '#1E293B', padding: '7px 8px', borderRadius: 4, border: '1px solid #334155' }}>
                <div style={{ color: '#94A3B8', fontSize: '0.64rem' }}>DISTANCE</div>
                <div style={{ fontWeight: 800, color: '#F8FAFC', marginTop: 2 }}>
                  {selectedDir.precisionDistance || selectedDir.wifiProximity}
                </div>
              </div>
              <div style={{ background: '#1E293B', padding: '7px 8px', borderRadius: 4, border: '1px solid #334155' }}>
                <div style={{ color: '#94A3B8', fontSize: '0.64rem' }}>COURSE</div>
                <div style={{ fontWeight: 800, color: steering?.isAligned ? '#34D399' : '#93C5FD', marginTop: 2 }}>
                  {selectedDir.bearingDegrees !== undefined ? `${selectedDir.cardinal} ${selectedDir.bearingDegrees}°` : 'OMNI'}
                </div>
              </div>
              <div style={{ background: '#1E293B', padding: '7px 8px', borderRadius: 4, border: '1px solid #334155' }}>
                <div style={{ color: '#94A3B8', fontSize: '0.64rem' }}>MOTION</div>
                <div style={{
                  fontWeight: 800,
                  marginTop: 2,
                  color: closingRateMps !== null && closingRateMps < 0
                    ? '#34D399'
                    : closingRateMps !== null && closingRateMps > 0
                      ? '#F87171'
                      : '#CBD5E1'
                }}>
                  {closingRateMps === null
                    ? steerLabel
                    : closingRateMps < 0
                      ? `CLOSING ${Math.abs(closingRateMps)}m/s`
                      : closingRateMps > 0
                        ? `AWAY +${closingRateMps}m/s`
                        : steerLabel}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ marginTop: 14, color: '#94A3B8', fontSize: '0.8rem', fontFamily: 'var(--font-mono)' }}>
              NO ACTIVE TARGETS IN RANGE
            </div>
          )}
        </div>

        {/* Right Column: Selected Target HUD Dossier */}
        <div className="bento-card col-span-6" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-header">
            <span className="card-title">
              <ShieldAlert size={16} color="var(--color-coral)" />
              TARGET DOSSIER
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <span style={{ fontSize: '1.05rem', fontWeight: 900, color: 'var(--color-coral)' }}>
                    [{selectedIncident.category}] EMERGENCY
                  </span>
                  <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--color-ink-muted)' }}>
                    {new Date(selectedIncident.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                <div style={{
                  padding: '10px 12px',
                  background: 'var(--color-paper)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.92rem',
                  fontWeight: 700,
                  lineHeight: 1.4,
                  marginBottom: 12
                }}>
                  {selectedIncident.description}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginBottom: 12 }}>
                  <div style={{ padding: '10px 12px', background: 'var(--color-paper-dark)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)' }}>
                    <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-ink-muted)' }}>BEARING</div>
                    <div style={{ fontSize: '1.02rem', fontWeight: 800, marginTop: 2 }}>
                      {selectedDir.arrow} {selectedDir.cardinal || 'Wi-Fi Omni'} {selectedDir.bearingDegrees !== undefined ? `(${selectedDir.bearingDegrees}°)` : ''}
                    </div>
                  </div>
                  <div style={{ padding: '10px 12px', background: 'var(--color-paper-dark)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)' }}>
                    <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-ink-muted)' }}>LIVE RANGE</div>
                    <div style={{ fontSize: '1.02rem', fontWeight: 800, marginTop: 2, color: 'var(--color-coral)' }}>
                      {selectedDir.precisionDistance || selectedDir.wifiProximity}
                    </div>
                  </div>
                </div>

                <div style={{
                  padding: '10px 12px',
                  background: 'var(--color-paper-dark)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.76rem',
                  fontFamily: 'var(--font-mono)',
                  marginBottom: 12
                }}>
                  <div><strong>Radio Link:</strong> {selectedDir.wifiProximity}</div>
                  {selectedIncident.location ? (
                    <div style={{ marginTop: 4 }}>
                      <strong>Target GPS:</strong> {selectedIncident.location.latitude}, {selectedIncident.location.longitude} (±{selectedIncident.location.accuracy}m
                      {selectedIncident.location.source === 'COARSE_IP' ? ' • Coarse IP Estimate' : selectedIncident.location.source === 'BASE_ANCHOR' ? ' • Base Anchor' : selectedIncident.location.source === 'MESH_ANCHOR' ? ' • Mesh Phone GPS' : ''})
                    </div>
                  ) : (
                    <div style={{ marginTop: 4, color: 'var(--color-ink-muted)' }}>
                      No hardware GPS attached (device/host lacked GPS). Tracking via Wi-Fi mesh proximity.
                    </div>
                  )}
                  <div style={{ marginTop: 4 }}>
                    <strong>Caller:</strong> {selectedIncident.senderName}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {selectedIncident.location && (
                  <>
                    <a
                      href={`geo:${selectedIncident.location.latitude},${selectedIncident.location.longitude}?q=${selectedIncident.location.latitude},${selectedIncident.location.longitude}`}
                      className="btn-tactile btn-sm"
                      title="Open in device offline/native map app"
                      style={{
                        flex: 1,
                        textDecoration: 'none',
                        background: 'var(--color-green-tint)',
                        borderColor: 'var(--color-green-border)'
                      }}
                    >
                      <MapPin size={14} />
                      <span>Offline Map</span>
                    </a>
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${selectedIncident.location.latitude},${selectedIncident.location.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-tactile btn-sm"
                      style={{
                        flex: 1,
                        textDecoration: 'none',
                        background: 'var(--color-yellow-tint)',
                        borderColor: 'var(--color-yellow-border)',
                        color: 'var(--color-yellow)'
                      }}
                    >
                      <ExternalLink size={14} />
                      <span>Google Maps</span>
                    </a>
                  </>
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
              <CheckCircle2 size={40} color="var(--color-green)" style={{ marginBottom: 10 }} />
              <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>No Active Distress Beacons</div>
              <p style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)', marginTop: 4 }}>
                All clear. Emergency broadcasts will appear here with live bearing and proximity tracking.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
