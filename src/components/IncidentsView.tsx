import React, { useState, useEffect } from 'react';
import { 
  ShieldAlert, 
  MapPin, 
  Clock, 
  CheckCircle2, 
  Filter, 
  Radio, 
  Plus, 
  Navigation2,
  AlertTriangle,
  Compass,
  Wifi,
  ArrowUpRight,
  ExternalLink,
  List
} from 'lucide-react';
import { EmergencyIncident, EmergencyCategory, LocalIdentity, GeoLocationData } from '../types';
import { storage } from '../services/storage';
import { protocol } from '../services/protocol';
import { transport } from '../services/transport';
import { 
  getIncidentPriority, 
  getIncidentDirection, 
  sortIncidents 
} from '../services/incidentTriage';
import {
  watchPrecisionLocation,
  acquireBestFix,
  selectBestLocation,
  parseCoordinatesInput,
  setBaseAnchorLocation,
  clearBaseAnchorLocation,
  getBaseAnchorLocation,
  formatLocationLabel
} from '../services/geolocation';
import { SosRadarView } from './SosRadarView';

interface IncidentsViewProps {
  identity: LocalIdentity;
  incidents: EmergencyIncident[];
  onOpenSos: () => void;
  onIncidentUpdated: () => void;
}

export const IncidentsView: React.FC<IncidentsViewProps> = ({
  identity,
  incidents,
  onOpenSos,
  onIncidentUpdated
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'radar'>('list');
  const [selectedRadarId, setSelectedRadarId] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'PRIORITY' | 'DISTANCE' | 'TIME'>('PRIORITY');
  const [userLocation, setUserLocation] = useState<GeoLocationData | null>(() => selectBestLocation(null));
  const [locating, setLocating] = useState<boolean>(false);
  const [showPinBar, setShowPinBar] = useState<boolean>(false);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);

  useEffect(() => {
    // Live continuous precision geolocation for real-time AirTag-style tracker bearing & distance
    const stopWatch = watchPrecisionLocation(
      (loc) => {
        setUserLocation(loc);
        // Share sharp GNSS fixes over Wi-Fi LAN so GPS-less desktop/laptop hosts stop falling back to ISP IP
        if (loc.source === 'GNSS' && loc.accuracy <= 25) {
          transport.publishGeoAnchor(loc);
        }
      },
      () => {}
    );
    const unsubTransport = transport.subscribe(() => {
      setUserLocation((prev) => selectBestLocation(prev));
    });
    return () => {
      stopWatch();
      unsubTransport();
    };
  }, []);

  const handlePinCoordinates = () => {
    const parsed = parseCoordinatesInput(pinInput);
    if (!parsed) {
      setPinError('Paste "lat, lng" or a Google / Apple Maps link.');
      return;
    }
    const anchor = setBaseAnchorLocation(parsed.latitude, parsed.longitude);
    setUserLocation(anchor);
    transport.publishGeoAnchor(anchor);
    setPinInput('');
    setPinError(null);
    setShowPinBar(false);
  };

  const handleClearPin = () => {
    clearBaseAnchorLocation();
    setUserLocation(selectBestLocation(null));
    setPinError(null);
    setShowPinBar(false);
  };

  const handleRefreshLocation = async () => {
    setLocating(true);
    transport.requestPeerGeoAnchors();
    try {
      const refined = await acquireBestFix({
        maxWaitMs: 5000,
        targetAccuracyMeters: 8,
        onProgress: (loc) => setUserLocation(loc)
      });
      setUserLocation(refined);
    } catch {
      // Keep existing live watch fix if manual calibration times out
    } finally {
      setLocating(false);
    }
  };

  const filteredIncidents = incidents.filter(i => {
    if (filterCategory !== 'ALL' && i.category !== filterCategory) return false;
    if (filterStatus !== 'ALL' && i.status !== filterStatus) return false;
    return true;
  });

  const sortedIncidents = sortIncidents(filteredIncidents, userLocation, sortBy);

  const handleResolveIncident = async (incident: EmergencyIncident) => {
    const newStatus = incident.status === 'ACTIVE' ? 'RESOLVED' : 'ACTIVE';
    // 1. Update local storage
    await storage.updateIncidentStatus(incident.id, newStatus);

    // 2. Broadcast status update packet across mesh
    const statusPacket = protocol.createStatusUpdatePacket(identity, incident.id, newStatus);
    await transport.sendPacket(statusPacket);

    onIncidentUpdated();
  };

  const getCategoryBadgeClass = (category: EmergencyCategory) => {
    switch (category) {
      case 'MEDICAL': return 'pill-coral';
      case 'TRAPPED': return 'pill-coral';
      case 'FLOOD': return 'pill-blue';
      case 'RESCUE': return 'pill-yellow';
      default: return 'pill-muted';
    }
  };

  return (
    <div>
      {/* Header */}
      <div className="page-header">
        <div className="page-title-group">
          <h1>Emergency Incident Log</h1>
          <p>Triage registry & proximity radar of distress alerts on this local network</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{
            display: 'inline-flex',
            background: 'var(--color-paper-dark)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-sm)',
            padding: 3,
            gap: 3
          }}>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              style={{
                padding: '5px 12px',
                fontSize: '0.78rem',
                fontWeight: 700,
                border: viewMode === 'list' ? '1px solid var(--color-border)' : '1px solid transparent',
                borderRadius: 'var(--radius-sm)',
                background: viewMode === 'list' ? 'var(--color-paper-card)' : 'transparent',
                color: viewMode === 'list' ? 'var(--color-ink)' : 'var(--color-ink-muted)',
                boxShadow: viewMode === 'list' ? 'var(--shadow-tactile)' : 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5
              }}
            >
              <List size={14} />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('radar')}
              style={{
                padding: '5px 12px',
                fontSize: '0.78rem',
                fontWeight: 700,
                border: viewMode === 'radar' ? '1px solid var(--color-border)' : '1px solid transparent',
                borderRadius: 'var(--radius-sm)',
                background: viewMode === 'radar' ? 'var(--color-paper-card)' : 'transparent',
                color: viewMode === 'radar' ? 'var(--color-ink)' : 'var(--color-ink-muted)',
                boxShadow: viewMode === 'radar' ? 'var(--shadow-tactile)' : 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5
              }}
            >
              <Compass size={14} />
              <span>Proximity Radar</span>
            </button>
          </div>

          <button 
            className="btn-tactile btn-coral"
            onClick={onOpenSos}
          >
            <Plus size={16} />
            Report Emergency
          </button>
        </div>
      </div>

      {viewMode === 'radar' ? (
        <SosRadarView
          incidents={incidents}
          userLocation={userLocation}
          onResolveIncident={handleResolveIncident}
          onRefreshLocation={handleRefreshLocation}
          locating={locating}
          initialSelectedId={selectedRadarId}
          onLocationPin={(loc) => setUserLocation(loc)}
        />
      ) : (
        <>

      {/* Filter and Triage Toolbar */}
      <div style={{ 
        display: 'flex', 
        gap: 8, 
        flexWrap: 'wrap', 
        alignItems: 'center', 
        marginBottom: 16, 
        padding: '10px 12px', 
        background: 'var(--color-paper-card)', 
        border: '1px solid var(--color-border)', 
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-tactile)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 800 }}>
          <Filter size={14} />
          <span>FILTER:</span>
        </div>

        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          style={{
            flex: '1 1 120px',
            padding: '6px 10px',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-paper)',
            fontSize: '0.82rem',
            fontWeight: 700
          }}
        >
          <option value="ALL">All Categories</option>
          <option value="MEDICAL">Medical</option>
          <option value="TRAPPED">Trapped / Injured</option>
          <option value="FLOOD">Flood / Rising Water</option>
          <option value="RESCUE">Rescue Request</option>
          <option value="GENERAL">General</option>
        </select>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          style={{
            flex: '1 1 120px',
            padding: '6px 10px',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-paper)',
            fontSize: '0.82rem',
            fontWeight: 700
          }}
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active Incidents</option>
          <option value="RESOLVED">Resolved</option>
        </select>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 800, marginLeft: 'auto' }}>
          <Compass size={14} color="var(--color-coral)" />
          <span>SORT:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            style={{
              padding: '6px 10px',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--color-paper)',
              fontSize: '0.82rem',
              fontWeight: 700
            }}
          >
            <option value="PRIORITY">Priority (Urgency + Proximity)</option>
            <option value="DISTANCE">Distance (Closest)</option>
            <option value="TIME">Newest First</option>
          </select>
        </div>

        <button
          type="button"
          onClick={handleRefreshLocation}
          className="btn-tactile btn-sm"
          disabled={locating}
          title="Update your current device GPS for real-time bearing and distance calculation"
          style={{
            background: userLocation?.source === 'COARSE_IP'
              ? 'var(--color-yellow-tint)'
              : userLocation
                ? 'var(--color-green-tint)'
                : 'var(--color-paper)',
            display: 'flex',
            alignItems: 'center',
            gap: 4
          }}
        >
          <Navigation2 size={13} color={userLocation?.source === 'COARSE_IP' ? '#B45309' : userLocation ? '#73966A' : 'var(--color-ink)'} />
          <span>
            {locating ? 'Locating...' : userLocation ? formatLocationLabel(userLocation) : 'Acquire GPS'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => { setShowPinBar(v => !v); setPinError(null); }}
          className="btn-tactile btn-sm"
          title="Pin exact shelter/host coordinates or paste a Google/Apple Maps link"
          style={{
            background: getBaseAnchorLocation() ? 'var(--color-blue-tint)' : 'var(--color-paper)',
            display: 'flex',
            alignItems: 'center',
            gap: 4
          }}
        >
          <MapPin size={13} />
          <span>{getBaseAnchorLocation() ? 'Edit Anchor' : 'Pin Exact Coords'}</span>
        </button>
      </div>

      {showPinBar && (
        <div style={{
          display: 'flex',
          gap: 8,
          flexWrap: 'wrap',
          alignItems: 'center',
          marginBottom: 14,
          padding: '10px 12px',
          background: 'var(--color-paper-card)',
          border: '1px solid var(--color-blue-border)',
          borderRadius: 'var(--radius-md)'
        }}>
          <input
            type="text"
            value={pinInput}
            onChange={(e) => { setPinInput(e.target.value); setPinError(null); }}
            placeholder="Paste Google/Apple Maps link or lat, lng (e.g. 28.6139, 77.2090)..."
            style={{
              flex: '1 1 240px',
              padding: '6px 10px',
              fontSize: '0.82rem',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)',
              background: 'var(--color-paper)'
            }}
          />
          <button type="button" className="btn-tactile btn-sm btn-green" onClick={handlePinCoordinates}>
            Save Anchor (±5m)
          </button>
          {getBaseAnchorLocation() && (
            <button type="button" className="btn-tactile btn-sm" onClick={handleClearPin}>
              Clear Pin
            </button>
          )}
          {pinError && (
            <span style={{ fontSize: '0.75rem', color: 'var(--color-coral)', fontWeight: 700 }}>{pinError}</span>
          )}
        </div>
      )}

      {/* Incident Cards */}
      {sortedIncidents.length === 0 ? (
        <div className="bento-card" style={{ textAlign: 'center', padding: '48px 24px' }}>
          <CheckCircle2 size={40} color="#73966A" style={{ margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '1.2rem', fontWeight: 900 }}>No Incidents In Selected Filter</h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--color-ink-muted)', marginTop: 4 }}>
            All clear. Emergency broadcasts from yourself or nearby nodes appear here in real time.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {sortedIncidents.map((incident) => {
            const isSelf = incident.senderId === identity.nodeId;
            const priority = getIncidentPriority(incident, userLocation);
            const dir = getIncidentDirection(incident, userLocation);

            return (
              <div 
                key={incident.id} 
                className={`bento-card ${incident.status === 'ACTIVE' ? (priority.level === 'P1' ? 'coral-tint' : '') : ''}`}
                style={{ padding: '20px' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {/* Priority Tier Badge */}
                    <span 
                      className={`pill ${priority.badgeClass}`}
                      title={priority.reason}
                      style={{ fontWeight: 900 }}
                    >
                      {priority.label}
                    </span>

                    <span className={`pill ${getCategoryBadgeClass(incident.category)}`}>
                      {incident.category}
                    </span>

                    <span className={`pill ${incident.status === 'ACTIVE' ? 'pill-coral' : 'pill-green'}`}>
                      {incident.status}
                    </span>

                    {isSelf && (
                      <span className="pill pill-muted">
                        ORIGINATED ON THIS DEVICE
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '0.75rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                    Reported {new Date(incident.timestamp).toLocaleString()}
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <p style={{ fontSize: '1.05rem', fontWeight: 700, lineHeight: 1.4 }}>
                    {incident.description}
                  </p>
                </div>

                {/* Priority Direction & Range Radar Box */}
                <div style={{ 
                  marginTop: 12, 
                  padding: '10px 14px', 
                  background: 'var(--color-paper)', 
                  border: '1px solid var(--color-border)', 
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    {/* Direction Compass Arrow */}
                    <div style={{
                      width: 40,
                      height: 40,
                      borderRadius: '50%',
                      background: priority.level === 'P1' ? 'var(--color-coral-tint)' : 'var(--color-yellow-tint)',
                      border: '1px solid var(--color-border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '1.3rem',
                      fontWeight: 900
                    }}>
                      {dir.arrow}
                    </div>

                    <div>
                      <div style={{ fontSize: '0.88rem', fontWeight: 900, display: 'flex', alignItems: 'center', gap: 6 }}>
                        {dir.distanceFormatted ? (
                          <span>Vector: <strong>{dir.distanceFormatted}</strong> away ({dir.cardinal} • {dir.bearingDegrees}°)</span>
                        ) : (
                          <span>Proximity: <strong>{dir.wifiProximity}</strong></span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                        Radio Range: {dir.wifiProximity}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    {incident.location ? (
                      <>
                        <div style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono)', color: incident.location.source === 'COARSE_IP' ? '#B45309' : 'var(--color-ink-muted)' }}>
                          {incident.location.latitude}, {incident.location.longitude} (±{incident.location.accuracy}m{incident.location.source === 'COARSE_IP' ? ' Approx IP' : ''})
                        </div>
                        <a
                          href={`geo:${incident.location.latitude},${incident.location.longitude}?q=${incident.location.latitude},${incident.location.longitude}`}
                          className="btn-tactile btn-sm"
                          title="Open in device offline/native map app"
                          style={{ textDecoration: 'none', background: 'var(--color-green-tint)', borderColor: 'var(--color-green-border)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <MapPin size={12} />
                          Offline Map
                        </a>
                        <a
                          href={`https://www.google.com/maps/dir/?api=1&destination=${incident.location.latitude},${incident.location.longitude}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-tactile btn-sm"
                          style={{ textDecoration: 'none', background: 'var(--color-paper-card)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <ExternalLink size={12} />
                          Google Maps
                        </a>
                      </>
                    ) : (
                      <span style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono)', color: 'var(--color-ink-muted)' }}>
                        No GPS fix on alert — track via Wi-Fi Radar
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn-tactile btn-sm"
                      onClick={() => { setSelectedRadarId(incident.id); setViewMode('radar'); }}
                      style={{ background: 'var(--color-blue-tint)', borderColor: 'var(--color-blue-border)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <Compass size={12} />
                      Radar
                    </button>
                  </div>
                </div>

                {/* Footer Actions */}
                <div style={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center', 
                  marginTop: 16, 
                  paddingTop: 12, 
                  borderTop: '1px solid var(--color-border)',
                  flexWrap: 'wrap',
                  gap: 10
                }}>
                  <div style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }}>
                    Sender: <strong>{incident.senderName}</strong> ({incident.senderId}) • {incident.deliveryStatus}
                  </div>

                  <button
                    className={`btn-tactile btn-sm ${incident.status === 'ACTIVE' ? 'btn-green' : ''}`}
                    onClick={() => handleResolveIncident(incident)}
                  >
                    <CheckCircle2 size={14} />
                    {incident.status === 'ACTIVE' ? 'Mark Incident Resolved / Safe' : 'Reopen Incident'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      </>
      )}
    </div>
  );
};
