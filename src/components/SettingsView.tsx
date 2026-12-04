import React, { useState } from 'react';
import { 
  Settings, 
  HardDrive, 
  CheckCircle2, 
  Trash2, 
  User, 
  Radio, 
  Volume2,
  ShieldCheck,
  Download,
  Lock,
  KeyRound,
  Check,
  AlertCircle,
  Sun,
  Moon
} from 'lucide-react';
import { LocalIdentity, TransportState } from '../types';
import { storage } from '../services/storage';
import { getCanonicalAppUrl } from '../services/config';
import { transport } from '../services/transport';

interface SettingsViewProps {
  identity: LocalIdentity;
  transportState: TransportState;
  isOfflineReady: boolean;
  theme?: 'light' | 'dark';
  onSetTheme?: (t: 'light' | 'dark') => void;
  onIdentityUpdated: (newIdentity: LocalIdentity) => void;
  onDataCleared: () => void;
  onOpenAcousticLab?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  identity,
  transportState,
  isOfflineReady,
  theme = 'light',
  onSetTheme,
  onIdentityUpdated,
  onDataCleared,
  onOpenAcousticLab
}) => {
  const [nodeName, setNodeName] = useState(identity.nodeName);
  const [isSavingName, setIsSavingName] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [hostInput, setHostInput] = useState(transportState.customHost || '');

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeName.trim()) return;
    setIsSavingName(true);
    try {
      const updated = await storage.updateIdentityName(nodeName.trim());
      transport.updateIdentity(updated);
      onIdentityUpdated(updated);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2000);
    } catch (e) {
      console.error(e);
    } finally {
      setIsSavingName(false);
    }
  };

  const handleClearData = async () => {
    if (window.confirm('Wipe all local IndexedDB messages, incidents, and peers from this device?')) {
      await storage.clearAllData();
      onDataCleared();
      alert('Local storage cleared successfully.');
    }
  };

  return (
    <div>
      {/* Header */}
      <div className="page-header">
        <div className="page-title-group">
          <h1>Settings & Diagnostics</h1>
          <p>Device callsign, connection endpoints, and offline cache</p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 16 }}>
        
        {/* Appearance & Theme Toggle Card */}
        <div className="bento-card col-span-12">
          <div className="card-header">
            <span className="card-title">
              {theme === 'dark' ? <Moon size={16} color="var(--color-blue)" /> : <Sun size={16} color="var(--color-yellow)" />}
              APPEARANCE & THEME
            </span>
            <span className="pill pill-blue">
              {theme === 'dark' ? 'DARK (TACTICAL)' : 'CREAMY LIGHT (DEFAULT)'}
            </span>
          </div>

          <p style={{ fontSize: '0.84rem', color: 'var(--color-ink-muted)', marginBottom: 14, lineHeight: 1.45 }}>
            Choose your preferred interface theme. The default <strong>Creamy Light Theme</strong> uses a soft warm paper palette to eliminate blue glare and eye strain; the <strong>Dark Theme</strong> provides a low-light tactical scope to save battery and reduce night-time eye fatigue.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <button
              type="button"
              className="btn-tactile"
              onClick={() => onSetTheme?.('light')}
              style={{
                padding: '12px 14px',
                justifyContent: 'flex-start',
                background: theme === 'light' ? 'var(--color-paper-dark)' : 'var(--color-paper-card)',
                borderColor: theme === 'light' ? 'var(--color-blue)' : 'var(--color-border)',
                borderWidth: theme === 'light' ? 2 : 1,
                boxShadow: theme === 'light' ? 'var(--shadow-tactile)' : 'none',
                cursor: 'pointer'
              }}
            >
              <div style={{
                width: 28,
                height: 28,
                borderRadius: 'var(--radius-sm)',
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--color-yellow)',
                flexShrink: 0
              }}>
                <Sun size={16} />
              </div>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>Creamy Light (Default)</div>
                <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-muted)', marginTop: 2 }}>Soft warm cream canvas & zero eye glare</div>
              </div>
            </button>

            <button
              type="button"
              className="btn-tactile"
              onClick={() => onSetTheme?.('dark')}
              style={{
                padding: '12px 14px',
                justifyContent: 'flex-start',
                background: theme === 'dark' ? 'var(--color-paper-dark)' : 'var(--color-paper-card)',
                borderColor: theme === 'dark' ? 'var(--color-blue)' : 'var(--color-border)',
                borderWidth: theme === 'dark' ? 2 : 1,
                boxShadow: theme === 'dark' ? 'var(--shadow-tactile)' : 'none',
                cursor: 'pointer'
              }}
            >
              <div style={{
                width: 28,
                height: 28,
                borderRadius: 'var(--radius-sm)',
                background: 'rgba(59, 130, 246, 0.12)',
                border: '1px solid rgba(59, 130, 246, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--color-blue)',
                flexShrink: 0
              }}>
                <Moon size={16} />
              </div>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>Dark Theme</div>
                <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-muted)', marginTop: 2 }}>Obsidian low-light tactical scope</div>
              </div>
            </button>
          </div>
        </div>

        {/* Node Identity Card */}
        <div className="bento-card">
          <div className="card-header">
            <span className="card-title">
              <User size={16} />
              NODE IDENTITY
            </span>
          </div>

          <form onSubmit={handleSaveName}>
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, fontFamily: 'var(--font-mono)', marginBottom: 6 }}>
                DISPLAY CALLSIGN / DEVICE NAME
              </label>
              <input
                type="text"
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-paper)',
                  fontSize: '0.95rem',
                  fontWeight: 700
                }}
              />
            </div>

            <div style={{ marginBottom: 14, fontSize: '0.78rem', fontFamily: 'var(--font-mono)', color: 'var(--color-ink-muted)' }}>
              <div>Node ID: <code>{identity.nodeId}</code></div>
              {identity.fingerprint && (
                <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 4, color: 'var(--color-blue)' }}>
                  <ShieldCheck size={14} color="var(--color-blue)" />
                  <span>ECDSA P-256 Identity: <code>{identity.fingerprint}</code></span>
                </div>
              )}
              {identity.ecdhPublicKey && (
                <div style={{ marginTop: 4, fontSize: '0.72rem', color: 'var(--color-green)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Check size={12} />
                  <span>ECDH P-256 Forward Secrecy Key active</span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="submit"
                className="btn-tactile btn-sm"
                disabled={isSavingName}
              >
                {isSavingName ? 'Saving...' : 'Update Callsign'}
              </button>
              {saveSuccess && (
                <span style={{ fontSize: '0.78rem', color: 'var(--color-green)', fontWeight: 700 }}>
                  Saved!
                </span>
              )}
            </div>
          </form>
        </div>

        {/* Trust Profile & Transport Security Card */}
        <div className="bento-card">
          <div className="card-header">
            <span className="card-title">
              <ShieldCheck size={16} />
              HOTSPOT TRUST & TLS SECURITY
            </span>
            <span className="pill pill-green">WEB CRYPTO NATIVE</span>
          </div>

          <p style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)', marginBottom: 12, lineHeight: 1.5 }}>
            WAYLINE uses native Web Crypto (AES-256-GCM, ECDH PFS, and ECDSA signatures) so application messages remain 100% encrypted regardless of the transport certificate.
          </p>

          <div style={{ 
            padding: '10px 12px', 
            background: 'var(--color-paper)', 
            border: '1.5px solid var(--color-ink)', 
            borderRadius: 'var(--radius-sm)',
            fontSize: '0.78rem',
            marginBottom: 12,
            lineHeight: 1.4
          }}>
            <div style={{ fontWeight: 800, marginBottom: 4 }}>Responder Device TLS Trust Profile:</div>
            <div>Captive portals land on plain HTTP to ensure Android/iOS captive network assistants never crash on self-signed certs. To use secure WebRTC audio/mic calling over HTTPS (port 8767), responders can install the host's CA certificate.</div>
            <div style={{ marginTop: 6, fontSize: '0.74rem', color: 'var(--color-ink-muted)' }}>
              <strong>Android:</strong> Settings → Security → Install certificate → CA certificate.<br />
              <strong>iOS:</strong> Download profile → Settings → Profile Downloaded → Install, then Settings → General → About → Certificate Trust Settings → Enable Full Trust.
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <a 
              href="/wayline-ca.crt" 
              download="wayline-ca.crt"
              className="btn-tactile btn-sm"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Download size={14} />
              Download Root Cert (.crt)
            </a>
            {transportState.hasHttps && transportState.httpsListeningAddress && (
              <a
                href={transportState.httpsListeningAddress.startsWith('http') ? transportState.httpsListeningAddress : `https://${transportState.httpsListeningAddress}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-tactile btn-sm"
                style={{ textDecoration: 'none', background: 'rgba(56, 189, 248, 0.12)', color: 'var(--color-blue)', border: '1px solid rgba(56, 189, 248, 0.3)' }}
              >
                Open HTTPS WebRTC Node
              </a>
            )}
          </div>
        </div>

        {/* Dynamic Host Connection Card */}
        <div className="bento-card">
          <div className="card-header">
            <span className="card-title">
              <Radio size={16} />
              DYNAMIC HOST NODE
            </span>
            <span className={`pill ${transportState.isCompanionConnected ? 'pill-green' : 'pill-yellow'}`}>
              {transportState.isCompanionConnected ? 'HOST CONNECTED' : 'STANDALONE'}
            </span>
          </div>

          <p style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)', marginBottom: 12 }}>
            Switch host IP dynamically if host device changes or when host is not the hotspot gateway.
          </p>

          <div style={{ marginBottom: 12 }}>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, fontFamily: 'var(--font-mono)', marginBottom: 4 }}>
              HOST IP / DOMAIN:
            </label>
            <input
              type="text"
              placeholder="e.g. 192.168.43.50 or wayline.local"
              value={hostInput}
              onChange={(e) => setHostInput(e.target.value)}
              style={{
                width: '100%',
                padding: '8px 10px',
                borderRadius: 'var(--radius-sm)',
                border: '1.5px solid var(--color-ink)',
                background: 'var(--color-paper)',
                fontSize: '0.9rem',
                fontFamily: 'var(--font-mono)'
              }}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={() => transport.setHostOverride(hostInput.trim())}
              disabled={!hostInput.trim()}
            >
              Connect to Host
            </button>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={async () => {
                const found = await transport.autoDiscoverHost();
                if (found) setHostInput(found);
              }}
              disabled={transportState.isScanning}
              style={{ background: 'var(--color-yellow)' }}
            >
              {transportState.isScanning ? 'Probing...' : 'Auto-Detect on Subnet'}
            </button>
            {transportState.customHost && (
              <button
                type="button"
                className="btn-tactile btn-sm"
                onClick={() => {
                  transport.setHostOverride(null);
                  setHostInput('');
                }}
                style={{ background: 'var(--color-paper-card)' }}
              >
                Reset Default
              </button>
            )}
          </div>

          <div style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--color-ink-muted)' }}>
            Active: <code>{transportState.listeningAddress}</code>
            {transportState.lastError && <div style={{ color: 'var(--color-coral)', marginTop: 4 }}>{transportState.lastError}</div>}
          </div>
        </div>

        {/* PWA & Cache Status */}
        <div className="bento-card blue-tint">
          <div className="card-header">
            <span className="card-title">
              <HardDrive size={16} />
              OFFLINE CACHE INSPECTION
            </span>
            <span className={`pill ${isOfflineReady ? 'pill-green' : 'pill-yellow'}`}>
              {isOfflineReady ? 'CACHE VERIFIED' : 'UNVERIFIED'}
            </span>
          </div>

          <p style={{ fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--color-ink)' }}>
            Service Worker precaches HTML, JS, CSS, and application manifests. Once loaded, WAYLINE reopens completely offline without reaching an internet server.
          </p>

          <div style={{ 
            marginTop: 14, 
            padding: '12px 14px', 
            background: 'var(--color-paper-dark)', 
            border: '1px solid var(--color-border)', 
            borderRadius: 'var(--radius-sm)',
            fontSize: '0.78rem',
            fontFamily: 'var(--font-mono)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6
          }}>
            <div>Status: {isOfflineReady ? '100% Precached & Ready' : 'Service worker registering...'}</div>
            <div>Canonical PWA URL: <code>{getCanonicalAppUrl()}</code></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>Secure Context:</span>
              {typeof window !== 'undefined' && window.isSecureContext ? (
                <span style={{ color: 'var(--color-green)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Check size={13} /> Enabled (HTTPS / localhost)
                </span>
              ) : (
                <span style={{ color: 'var(--color-yellow)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <AlertCircle size={13} /> Insecure origin (Microphone blocked by Chrome)
                </span>
              )}
            </div>
            <div>Local Node Adapter: {transportState.isCompanionConnected ? transportState.listeningAddress : 'Offline / Standalone'}</div>
            <div>Storage Engine: HTML5 IndexedDB (wayline_offline_db)</div>
            <div>Cache Name: wayline-cache-v1</div>
          </div>
        </div>

        {/* Experimental Acoustic Lab Navigation Card */}
        {onOpenAcousticLab && (
          <div className="bento-card col-span-12">
            <div className="card-header">
              <span className="card-title">
                <Volume2 size={16} color="var(--color-coral)" />
                ACOUSTIC COMMUNICATION TESTING FACILITY
              </span>
              <span className="pill pill-yellow">EXPERIMENTAL</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <p style={{ fontSize: '0.85rem', color: 'var(--color-ink-muted)', maxWidth: 540 }}>
                Test speaker-to-microphone data transfers, audible 2-FSK modulation, round-trip acoustic ACKs, and discovery beacons across two physical devices without network connectivity.
              </p>
              <button
                className="btn-tactile btn-sm"
                onClick={onOpenAcousticLab}
              >
                <Volume2 size={14} />
                Open Acoustic Lab
              </button>
            </div>
          </div>
        )}

        {/* Danger Zone: Clear Local Data */}
        <div className="bento-card col-span-12" style={{ borderStyle: 'dashed' }}>
          <div className="card-header">
            <span className="card-title" style={{ color: 'var(--color-coral)' }}>
              <Trash2 size={16} color="var(--color-coral)" />
              LOCAL DATA MANAGEMENT
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <p style={{ fontSize: '0.85rem', color: 'var(--color-ink-muted)', maxWidth: 500 }}>
              Wipe locally stored emergency records, messages, and peer history from this browser's IndexedDB.
            </p>

            <button
              className="btn-tactile btn-sm"
              style={{ color: 'var(--color-coral)', borderColor: 'rgba(239, 68, 68, 0.3)' }}
              onClick={handleClearData}
            >
              <Trash2 size={14} />
              Wipe Local Storage
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
