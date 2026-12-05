import React, { useState, useEffect, useRef } from 'react';
import { 
  ShieldAlert, 
  X, 
  MapPin, 
  HeartPulse, 
  Waves, 
  LifeBuoy, 
  AlertOctagon,
  Flame,
  CheckCircle2,
  Info,
  Clock,
  XCircle,
  Check
} from 'lucide-react';
import { EmergencyCategory, GeoLocationData, LocalIdentity } from '../types';
import { protocol } from '../services/protocol';
import { storage } from '../services/storage';
import { transport } from '../services/transport';
import { watchPrecisionLocation, acquireBestFix, selectBestLocation, parseCoordinatesInput, setBaseAnchorLocation } from '../services/geolocation';

interface SosModalProps {
  isOpen: boolean;
  onClose: () => void;
  identity: LocalIdentity;
  onIncidentCreated: () => void;
}

export const SosModal: React.FC<SosModalProps> = ({
  isOpen,
  onClose,
  identity,
  onIncidentCreated
}) => {
  const [category, setCategory] = useState<EmergencyCategory>('MEDICAL');
  const [description, setDescription] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [includeLocation, setIncludeLocation] = useState(true);
  const [location, setLocation] = useState<GeoLocationData | undefined>();
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(true); // default true for emergency auto-submit
  const [submitting, setSubmitting] = useState(false);

  // 10-second emergency auto-submit countdown
  const [countdown, setCountdown] = useState<number>(10);
  const [autoSubmitActive, setAutoSubmitActive] = useState<boolean>(true);
  const autoSubmitTimerRef = useRef<any>(null);

  // Reset or run countdown on modal open
  useEffect(() => {
    if (!isOpen) {
      if (autoSubmitTimerRef.current) clearInterval(autoSubmitTimerRef.current);
      setCountdown(10);
      setAutoSubmitActive(true);
      return;
    }

    // Seed with best known local/anchor fix immediately so 10s auto-dispatch never fires blind
    const initialBest = selectBestLocation(null);
    if (initialBest) {
      setLocation(initialBest);
    }

    // Continuously refine hardware GPS while the SOS dialog is open so auto-dispatch gets the sharpest fix
    setLocationLoading(!initialBest);
    setLocationError(null);
    const stopGpsWatch = watchPrecisionLocation(
      (loc) => {
        setLocation(loc);
        setLocationLoading(false);
        setLocationError(null);
        if (loc.source === 'GNSS' && loc.accuracy <= 25) {
          transport.publishGeoAnchor(loc);
        }
      },
      (errMsg) => {
        if (!selectBestLocation(null)) {
          setLocationError(`GPS unavailable (${errMsg}). Paste coordinates / Maps link or landmark below.`);
        }
        setLocationLoading(false);
      }
    );

    setCountdown(10);
    setAutoSubmitActive(true);

    autoSubmitTimerRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(autoSubmitTimerRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      stopGpsWatch();
      if (autoSubmitTimerRef.current) clearInterval(autoSubmitTimerRef.current);
    };
  }, [isOpen]);

  // Handle Escape key dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelAutoSubmit();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // When countdown reaches 0 and auto-submit is still active, trigger SOS dispatch
  useEffect(() => {
    if (isOpen && autoSubmitActive && countdown === 0 && !submitting) {
      triggerSosDispatch();
    }
  }, [countdown, autoSubmitActive, isOpen]);

  if (!isOpen) return null;

  const cancelAutoSubmit = () => {
    if (autoSubmitTimerRef.current) clearInterval(autoSubmitTimerRef.current);
    setAutoSubmitActive(false);
  };

  const categories: { key: EmergencyCategory; label: string; icon: React.ReactNode; color: string }[] = [
    { key: 'MEDICAL', label: 'Medical Assistance', icon: <HeartPulse size={18} />, color: '#EA644B' },
    { key: 'TRAPPED', label: 'Trapped / Injured', icon: <AlertOctagon size={18} />, color: '#EA644B' },
    { key: 'FLOOD', label: 'Flood / Rising Water', icon: <Waves size={18} />, color: '#A9CDE0' },
    { key: 'RESCUE', label: 'Rescue Request', icon: <LifeBuoy size={18} />, color: '#F2D77A' },
    { key: 'GENERAL', label: 'General Emergency', icon: <Flame size={18} />, color: '#5E635C' }
  ];

  const handleFetchLocation = async () => {
    setLocationLoading(true);
    setLocationError(null);
    try {
      const best = await acquireBestFix({
        maxWaitMs: 6000,
        targetAccuracyMeters: 10,
        onProgress: (loc) => setLocation(loc)
      });
      setLocation(best);
    } catch (err: any) {
      setLocationError(err.message || 'GPS unavailable. Enter your location or landmark below.');
    } finally {
      setLocationLoading(false);
    }
  };

  const triggerSosDispatch = async () => {
    setSubmitting(true);
    try {
      const parsedManual = parseCoordinatesInput(manualLocation);
      let resolvedLocation: GeoLocationData | undefined = includeLocation
        ? (selectBestLocation(location || null) || location)
        : undefined;

      if (includeLocation && parsedManual) {
        resolvedLocation = setBaseAnchorLocation(parsedManual.latitude, parsedManual.longitude);
      }

      const fullDescription = [
        description.trim() || `Urgent ${category} assistance requested.`,
        manualLocation.trim() ? `[Location Note: ${manualLocation.trim()}]` : ''
      ].filter(Boolean).join(' ');

      const { packet, incident } = protocol.createSosPacket(
        identity,
        category,
        fullDescription,
        resolvedLocation
      );

      // 1. Pre-sign with ECDSA key if ready, persist signed rawPacket in IndexedDB, then transmit
      try {
        const keys = await storage.getCryptoKeys();
        if (keys?.signingPair?.privateKey) {
          await protocol.signPacket(packet, keys.signingPair.privateKey);
        }
      } catch {}
      incident.rawPacket = packet;
      await storage.saveIncident(incident);

      // 2. Transmit to real connected peers
      await transport.sendPacket(packet);

      onIncidentCreated();
      onClose();
    } catch (e: any) {
      console.error('Failed to dispatch SOS:', e);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendSos = async () => {
    if (!confirmed) return;
    cancelAutoSubmit();
    await triggerSosDispatch();
  };

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) { cancelAutoSubmit(); onClose(); } }}>
      <div 
        className="modal-dialog" 
        role="dialog" 
        aria-modal="true" 
        aria-labelledby="sos-dialog-title"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ background: 'var(--color-coral)', padding: 6, borderRadius: 6, border: '1px solid rgba(255, 255, 255, 0.25)' }}>
              <ShieldAlert size={24} color="#FFF" />
            </div>
            <div>
              <h2 id="sos-dialog-title" style={{ fontSize: '1.25rem', fontWeight: 900 }}>EMERGENCY BROADCAST</h2>
              <p style={{ fontSize: '0.75rem', color: 'var(--color-ink-muted)' }}>Local network distress beacon</p>
            </div>
          </div>
          <button 
            onClick={() => {
              cancelAutoSubmit();
              onClose();
            }}
            aria-label="Close emergency broadcast"
            style={{ 
              background: 'none', 
              border: 'none', 
              cursor: 'pointer', 
              padding: 8,
              minWidth: 36,
              minHeight: 36,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* 10-Second Auto-Submit Emergency Banner */}
        {autoSubmitActive ? (
          <div style={{
            background: 'var(--color-coral)',
            color: '#FFFFFF',
            border: '1px solid rgba(255, 255, 255, 0.3)',
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            boxShadow: 'var(--shadow-tactile)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock size={20} className="pulse" />
              <div>
                <div style={{ fontWeight: 900, fontSize: '0.88rem', letterSpacing: '0.04em' }}>
                  AUTO-TRANSMITTING IN {countdown}s
                </div>
                <div style={{ fontSize: '0.72rem', opacity: 0.9 }}>
                  Emergency broadcast will fire automatically
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={cancelAutoSubmit}
              className="btn-tactile"
              style={{
                background: 'var(--color-paper-card)',
                color: 'var(--color-coral)',
                border: '1px solid var(--color-border)',
                padding: '6px 12px',
                fontSize: '0.78rem',
                fontWeight: 800
              }}
            >
              Cancel / Stop
            </button>
          </div>
        ) : (
          <div style={{ 
            background: 'var(--color-yellow-tint)', 
            border: '1px solid var(--color-yellow-border)', 
            padding: '8px 12px', 
            borderRadius: 'var(--radius-md)',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.78rem'
          }}>
            <span>Auto-dispatch paused. Fill out details and click Transmit.</span>
            <button
              type="button"
              onClick={() => { setAutoSubmitActive(true); setCountdown(10); }}
              style={{ background: 'none', border: 'underline', color: 'var(--color-ink)', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer' }}
            >
              Restart Timer
            </button>
          </div>
        )}

        {/* Warning Banner */}
        <div style={{ 
          background: 'var(--color-paper-card)', 
          border: '1px solid var(--color-border)', 
          padding: '8px 12px', 
          borderRadius: 'var(--radius-md)',
          marginBottom: 16,
          display: 'flex',
          gap: 8,
          fontSize: '0.75rem',
          color: 'var(--color-ink-muted)'
        }}>
          <Info size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            Offline Local Transmission: Broadcasts to nearby WAYLINE devices on local Wi-Fi / hotspot. Does not call 911.
          </span>
        </div>

        {/* Category Selection */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, marginBottom: 8, fontFamily: 'var(--font-mono)' }}>
            1. SELECT EMERGENCY CATEGORY
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
            {categories.map((c) => (
              <button
                key={c.key}
                type="button"
                className="btn-tactile"
                style={{
                  justifyContent: 'flex-start',
                  padding: '8px 12px',
                  fontSize: '0.82rem',
                  background: category === c.key ? 'var(--color-paper-dark)' : 'var(--color-paper-card)',
                  border: category === c.key ? '1px solid var(--color-blue)' : '1px solid var(--color-border)',
                  boxShadow: category === c.key ? 'var(--shadow-tactile)' : 'none'
                }}
                onClick={() => {
                  setCategory(c.key);
                  cancelAutoSubmit();
                }}
              >
                {c.icon}
                <span style={{ fontWeight: category === c.key ? 800 : 600 }}>{c.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Description Input */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, marginBottom: 6, fontFamily: 'var(--font-mono)' }}>
            2. DETAILS (PEOPLE COUNT, HAZARDS, INJURIES)
          </label>
          <textarea
            rows={2}
            value={description}
            onFocus={cancelAutoSubmit}
            onChange={(e) => {
              setDescription(e.target.value);
              cancelAutoSubmit();
            }}
            placeholder="e.g. 2 adults trapped in attic, rising water, need extraction..."
            style={{
              width: '100%',
              padding: 10,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              background: 'var(--color-paper-card)',
              fontFamily: 'inherit',
              fontSize: '0.9rem',
              resize: 'none'
            }}
          />
        </div>

        {/* Location Attachment & Manual Landmark Fallback */}
        <div style={{ 
          background: 'var(--color-paper-dark)', 
          border: '1px solid var(--color-border)', 
          borderRadius: 'var(--radius-md)', 
          padding: '12px', 
          marginBottom: 16 
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700 }}>
              <MapPin size={16} />
              <span>Location / Coordinates</span>
            </div>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={handleFetchLocation}
              disabled={locationLoading}
            >
              {locationLoading ? 'Acquiring...' : location ? 'Re-acquire GPS' : 'Acquire GPS'}
            </button>
          </div>

          {location && (
            <div style={{
              marginTop: 8,
              fontSize: '0.78rem',
              fontFamily: 'var(--font-mono)',
              color: location.source === 'COARSE_IP' ? '#D97706' : 'var(--color-green)',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              flexWrap: 'wrap'
            }}>
              <Check size={13} />
              <span>
                Lat: {location.latitude}, Lng: {location.longitude} (±{location.accuracy}m
                {location.source === 'BASE_ANCHOR' ? ' • Base Pin' : location.source === 'MESH_ANCHOR' ? ' • Mesh Phone GPS' : location.source === 'COARSE_IP' ? ' • Coarse IP Estimate' : ' • GNSS'})
              </span>
            </div>
          )}

          {location?.source === 'COARSE_IP' && (
            <div style={{ marginTop: 4, fontSize: '0.72rem', color: '#B45309', lineHeight: 1.3 }}>
              Host has no hardware GPS — IP estimate may be several km off. Connect a phone with GPS or paste exact coords / Maps link below.
            </div>
          )}

          {locationError && (
            <div style={{ marginTop: 6, fontSize: '0.74rem', color: 'var(--color-coral)', lineHeight: 1.3 }}>
              {locationError}
            </div>
          )}

          {/* Manual Landmark / Coords / Maps URL fallback */}
          <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--color-border)' }}>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: 4, color: 'var(--color-ink-muted)' }}>
              LANDMARK OR EXACT COORDS / GOOGLE MAPS LINK (AUTO-PARSED):
            </label>
            <input
              type="text"
              value={manualLocation}
              onFocus={cancelAutoSubmit}
              onChange={(e) => {
                const val = e.target.value;
                setManualLocation(val);
                const parsed = parseCoordinatesInput(val);
                if (parsed) {
                  setLocation({
                    latitude: parsed.latitude,
                    longitude: parsed.longitude,
                    accuracy: 5,
                    timestamp: Date.now(),
                    fixQuality: 'HIGH',
                    source: 'BASE_ANCHOR'
                  });
                  setLocationError(null);
                }
                cancelAutoSubmit();
              }}
              placeholder="e.g. 2nd floor front room OR 28.6139, 77.2090 OR Maps URL"
              style={{
                width: '100%',
                padding: '6px 10px',
                fontSize: '0.82rem',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--color-border)',
                background: 'var(--color-paper-card)'
              }}
            />
          </div>
        </div>

        {/* Deliberate Confirmation Checkbox */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: 10, 
          marginBottom: 16, 
          padding: '8px 12px', 
          background: 'var(--color-coral-tint)', 
          borderRadius: 'var(--radius-md)',
          border: '1px dashed var(--color-coral)'
        }}>
          <input
            type="checkbox"
            id="sos-confirm"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            style={{ width: 18, height: 18, cursor: 'pointer' }}
          />
          <label htmlFor="sos-confirm" style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--color-ink)', cursor: 'pointer' }}>
            I confirm this is an active emergency requiring immediate peer alert.
          </label>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-tactile"
            style={{ flex: '1 1 100px' }}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-tactile btn-coral"
            style={{ flex: '2 1 180px' }}
            disabled={!confirmed || submitting}
            onClick={handleSendSos}
          >
            <ShieldAlert size={18} />
            {submitting ? 'Broadcasting...' : autoSubmitActive ? `SEND NOW (${countdown}s)` : 'TRANSMIT SOS NOW'}
          </button>
        </div>
      </div>
    </div>
  );
};
