import React, { useState, useEffect } from 'react';
import { 
  Radio, 
  ShieldAlert, 
  Users, 
  MessageSquare, 
  Wifi, 
  WifiOff, 
  CheckCircle2, 
  ArrowRight, 
  RefreshCw, 
  QrCode, 
  X,
  Copy,
  Check,
  Compass,
  Edit3,
  Lock,
  Download,
  ChevronRight,
  ExternalLink,
  Share2
} from 'lucide-react';
import QRCode from 'qrcode';
import { 
  TransportState, 
  DiscoveredPeer, 
  EmergencyIncident, 
  StoredMessage, 
  LocalIdentity 
} from '../types';
import { getCanonicalAppUrl } from '../services/config';
import { transport } from '../services/transport';
import { getIncidentPriority, getIncidentDirection } from '../services/incidentTriage';

interface FieldDeskProps {
  identity: LocalIdentity;
  transportState: TransportState;
  peers: DiscoveredPeer[];
  incidents: EmergencyIncident[];
  messages: StoredMessage[];
  isOfflineReady: boolean;
  onOpenSos: () => void;
  onNavigateTab: (tab: any) => void;
  onRefreshDiscovery: () => void;
}

export const FieldDesk: React.FC<FieldDeskProps> = ({
  identity,
  transportState,
  peers,
  incidents,
  messages,
  isOfflineReady,
  onOpenSos,
  onNavigateTab,
  onRefreshDiscovery
}) => {
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrMode, setQrMode] = useState<'app' | 'wifi'>('app');
  const [wifiSsid, setWifiSsid] = useState('WAYLINE_MESH');
  const [wifiPassword, setWifiPassword] = useState('wayline123');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [preferHttpsQr, setPreferHttpsQr] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const activeIncidents = incidents.filter(i => i.status === 'ACTIVE');
  const recentMessages = messages.slice(-3).reverse();

  // Dynamic application URL: HTTP avoids self-signed SSL wall on new phones; HTTPS unlocks voice + 1-tap WebAPK
  const canonicalAppUrl = preferHttpsQr
    ? getCanonicalAppUrl(transportState.listeningAddress, transportState.httpsListeningAddress, transportState.hasHttps)
    : getCanonicalAppUrl(transportState.listeningAddress, null, false);

  useEffect(() => {
    const payload = qrMode === 'wifi'
      ? `WIFI:T:WPA;S:${wifiSsid.trim()};P:${wifiPassword.trim()};;`
      : canonicalAppUrl;

    QRCode.toDataURL(payload, { width: 220, margin: 1, color: { dark: '#0A0D14', light: '#FFFFFF' } })
      .then(url => setQrDataUrl(url))
      .catch(err => console.error(err));
  }, [canonicalAppUrl, qrMode, wifiSsid, wifiPassword]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(canonicalAppUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch (err) {
      console.warn('Copy failed', err);
    }
  };

  const handleShareLink = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'WAYLINE Emergency Mesh',
          text: 'Open WAYLINE on Wi-Fi and add to Home Screen:',
          url: canonicalAppUrl
        });
        return;
      } catch {}
    }
    handleCopyLink();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Station Header Bar */}
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div className="page-title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900 }}>Field Station</h1>
            <span className={`pill ${transportState.isCompanionConnected ? 'pill-green' : 'pill-yellow'}`}>
              <span className="live-beacon-dot" />
              {transportState.isCompanionConnected ? 'MESH ONLINE' : 'STANDALONE'}
            </span>
          </div>
          <p style={{ marginTop: 2, fontSize: '0.8rem' }}>
            Callsign:{' '}
            <button
              type="button"
              onClick={() => onNavigateTab('settings')}
              title="Click to change your callsign"
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                fontWeight: 700,
                color: 'var(--color-ink)',
                cursor: 'pointer',
                fontFamily: 'inherit',
                fontSize: 'inherit',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4
              }}
            >
              <span>{identity.nodeName}</span>
              <Edit3 size={11} style={{ opacity: 0.65 }} />
            </button>
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button 
            type="button"
            className="btn-tactile btn-sm"
            onClick={onRefreshDiscovery}
            title="Search for nearby devices"
          >
            <RefreshCw size={13} className={transportState.isScanning ? 'spin' : ''} />
            <span>Search Nearby</span>
          </button>
          <button 
            type="button"
            className="btn-tactile btn-sm"
            onClick={() => setShowQrModal(true)}
            style={{ background: 'var(--color-yellow-tint)', borderColor: 'var(--color-yellow-border)', color: 'var(--color-yellow)' }}
          >
            <QrCode size={14} />
            <span>Join QR</span>
          </button>
        </div>
      </div>

      {/* Primary Operational Card — High Density, Single Card */}
      <div className="bento-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{
              width: 36,
              height: 36,
              borderRadius: 'var(--radius-sm)',
              background: transportState.isCompanionConnected ? 'var(--color-green-tint)' : 'var(--color-yellow-tint)',
              border: `1px solid ${transportState.isCompanionConnected ? 'var(--color-green-border)' : 'var(--color-yellow-border)'}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: transportState.isCompanionConnected ? 'var(--color-green)' : 'var(--color-yellow)',
              flexShrink: 0
            }}>
              {transportState.isCompanionConnected ? <Wifi size={18} /> : <WifiOff size={18} />}
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.94rem' }}>
                {transportState.isCompanionConnected ? 'Local Wi-Fi Mesh Connected' : 'Standalone Radio (No Gateway)'}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                {transportState.isCompanionConnected
                  ? `Node IP: ${transportState.listeningAddress}`
                  : 'Operating locally • Offline IndexedDB cache active'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={handleShareLink}
              title="Share WAYLINE link with nearby devices"
            >
              <Share2 size={13} />
              <span>Share</span>
            </button>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={handleCopyLink}
              title="Copy join link"
            >
              {copiedLink ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedLink ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={() => setShowQrModal(true)}
              title="Show QR Code for mobile join"
            >
              <QrCode size={13} />
              <span>QR Code</span>
            </button>
          </div>
        </div>

        {/* Live Glanceable Metrics Grid */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 8,
          paddingTop: 10,
          borderTop: '1px solid var(--color-border)'
        }}>
          <button
            type="button"
            onClick={() => onNavigateTab('nearby')}
            style={{
              background: 'var(--color-paper)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-sm)',
              padding: '8px 10px',
              textAlign: 'left',
              cursor: 'pointer'
            }}
          >
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-ink-muted)', textTransform: 'uppercase' }}>Peers</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 900, color: transportState.peerCount > 0 ? 'var(--color-green)' : 'var(--color-ink)', marginTop: 2 }}>
              {transportState.peerCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('incidents')}
            style={{
              background: 'var(--color-paper)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-sm)',
              padding: '8px 10px',
              textAlign: 'left',
              cursor: 'pointer'
            }}
          >
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-ink-muted)', textTransform: 'uppercase' }}>Active SOS</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 900, color: activeIncidents.length > 0 ? 'var(--color-coral)' : 'var(--color-green)', marginTop: 2 }}>
              {activeIncidents.length}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('messages')}
            style={{
              background: 'var(--color-paper)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-sm)',
              padding: '8px 10px',
              textAlign: 'left',
              cursor: 'pointer'
            }}
          >
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-ink-muted)', textTransform: 'uppercase' }}>Messages</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 900, color: 'var(--color-ink)', marginTop: 2 }}>
              {messages.length}
            </div>
          </button>
        </div>
      </div>

      {/* Emergency Distress Beacon Alert (High Priority) */}
      {activeIncidents.length > 0 ? (
        <div className="bento-card" style={{ background: 'var(--color-coral-tint)', borderColor: 'var(--color-coral-border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="live-beacon-dot" style={{ color: 'var(--color-coral)' }} />
              <span style={{ fontWeight: 800, fontSize: '0.85rem', color: 'var(--color-coral)' }}>
                {activeIncidents.length} ACTIVE DISTRESS BEACON{activeIncidents.length > 1 ? 'S' : ''}
              </span>
            </div>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={() => onNavigateTab('incidents')}
              style={{ background: 'var(--color-coral)', color: '#FFFFFF', borderColor: 'var(--color-coral)' }}
            >
              <Compass size={13} />
              <span>Track on Radar</span>
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activeIncidents.slice(0, 2).map(inc => {
              const prio = getIncidentPriority(inc);
              const dir = getIncidentDirection(inc);
              return (
                <div
                  key={inc.id}
                  onClick={() => onNavigateTab('incidents')}
                  style={{
                    background: 'var(--color-paper-card)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
                    <span className={`pill ${prio.badgeClass}`} style={{ fontSize: '0.65rem', padding: '1px 6px' }}>{prio.level}</span>
                    <strong style={{ fontSize: '0.82rem' }}>{inc.category}</strong>
                    <span style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {inc.description}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, fontFamily: 'var(--font-mono)', fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-coral)' }}>
                    <span>{dir.arrow}</span>
                    <span>{dir.distanceFormatted || dir.wifiProximity}</span>
                    <ChevronRight size={14} style={{ color: 'var(--color-ink-muted)' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div style={{
          padding: '10px 14px',
          background: 'var(--color-paper-card)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-md)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '0.8rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--color-green)', fontWeight: 700 }}>
            <CheckCircle2 size={16} />
            <span>All Stations Quiet — Zero Distress Beacons</span>
          </div>
          <button
            type="button"
            className="btn-tactile btn-sm"
            onClick={() => onNavigateTab('incidents')}
            style={{ fontSize: '0.74rem', padding: '4px 8px' }}
          >
            <Compass size={13} />
            <span>Radar Scope</span>
          </button>
        </div>
      )}

      {/* 2-Column Stations Grid */}
      <div className="bento-grid">
        {/* Messages Station */}
        <div className="bento-card col-span-6">
          <div className="card-header" style={{ marginBottom: 10 }}>
            <span className="card-title">
              <MessageSquare size={15} color="var(--color-blue)" />
              RECENT TRAFFIC
            </span>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={() => onNavigateTab('messages')}
              style={{ fontSize: '0.74rem', padding: '3px 8px' }}
            >
              <span>Chat Stream</span>
              <ArrowRight size={12} />
            </button>
          </div>

          {recentMessages.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {recentMessages.map(m => (
                <div
                  key={m.id}
                  onClick={() => onNavigateTab('messages')}
                  style={{
                    background: 'var(--color-paper)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px 10px',
                    fontSize: '0.8rem',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2, fontSize: '0.74rem' }}>
                    <strong style={{ color: 'var(--color-ink)' }}>{m.senderName}</strong>
                    <span style={{ color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)', fontSize: '0.68rem' }}>
                      {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-ink-muted)' }}>
                    {m.content}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)', padding: '10px 0' }}>
              No messages stored. Open Chat to broadcast to nearby mesh devices.
            </div>
          )}
        </div>

        {/* Nearby Peers Station */}
        <div className="bento-card col-span-6">
          <div className="card-header" style={{ marginBottom: 10 }}>
            <span className="card-title">
              <Users size={15} color="var(--color-green)" />
              DISCOVERED PEERS
            </span>
            <button
              type="button"
              className="btn-tactile btn-sm"
              onClick={() => onNavigateTab('nearby')}
              style={{ fontSize: '0.74rem', padding: '3px 8px' }}
            >
              <span>Topology</span>
              <ArrowRight size={12} />
            </button>
          </div>

          {peers.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {peers.slice(0, 3).map(p => (
                <div
                  key={p.id}
                  onClick={() => onNavigateTab('nearby')}
                  style={{
                    background: 'var(--color-paper)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px 10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.8rem',
                    cursor: 'pointer'
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{p.name}</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                      {p.address}
                    </div>
                  </div>
                  <span className={`pill ${p.status === 'CONNECTED' ? 'pill-green' : 'pill-muted'}`} style={{ fontSize: '0.65rem' }}>
                    {p.status}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)', padding: '10px 0' }}>
              Listening on local radio. Turn on mobile hotspot or Wi-Fi to link peers.
            </div>
          )}
        </div>
      </div>

      {/* QR Code Phone Scanner Modal */}
      {showQrModal && (
        <div className="modal-overlay" onClick={() => setShowQrModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center', maxWidth: 400 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 900 }}>Field Join & QR Scanner</h3>
              <button 
                onClick={() => setShowQrModal(false)} 
                aria-label="Close modal"
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Toggle Mode: Web App QR vs Wi-Fi Hotspot QR */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, background: 'var(--color-paper-dark)', padding: 3, borderRadius: 'var(--radius-sm)' }}>
              <button
                type="button"
                onClick={() => setQrMode('app')}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  borderRadius: 4,
                  border: 'none',
                  background: qrMode === 'app' ? 'var(--color-paper-card)' : 'transparent',
                  color: 'var(--color-ink)',
                  boxShadow: qrMode === 'app' ? 'var(--shadow-tactile)' : 'none',
                  cursor: 'pointer'
                }}
              >
                1. Web App Link
              </button>
              <button
                type="button"
                onClick={() => setQrMode('wifi')}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  borderRadius: 4,
                  border: 'none',
                  background: qrMode === 'wifi' ? 'var(--color-paper-card)' : 'transparent',
                  color: 'var(--color-ink)',
                  boxShadow: qrMode === 'wifi' ? 'var(--shadow-tactile)' : 'none',
                  cursor: 'pointer'
                }}
              >
                2. Hotspot Access
              </button>
            </div>

            {qrMode === 'wifi' && (
              <div style={{ marginBottom: 12, textAlign: 'left', display: 'flex', gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--color-ink-muted)' }}>SSID:</label>
                  <input
                    type="text"
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    style={{ width: '100%', padding: '4px 8px', fontSize: '0.78rem', borderRadius: 4, border: '1px solid var(--color-border)' }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--color-ink-muted)' }}>PASSWORD:</label>
                  <input
                    type="text"
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    style={{ width: '100%', padding: '4px 8px', fontSize: '0.78rem', borderRadius: 4, border: '1px solid var(--color-border)' }}
                  />
                </div>
              </div>
            )}

            {qrDataUrl && (
              <div style={{ 
                background: '#FFFFFF', 
                padding: 12, 
                borderRadius: 'var(--radius-md)', 
                border: '1px solid rgba(0, 0, 0, 0.1)', 
                display: 'inline-block',
                boxShadow: 'var(--shadow-tactile)'
              }}>
                <img src={qrDataUrl} alt="Join QR Code" style={{ width: 200, height: 200, display: 'block' }} />
              </div>
            )}

            <div style={{ marginTop: 10, fontSize: '0.84rem', fontWeight: 800, fontFamily: 'var(--font-mono)', color: 'var(--color-coral)', wordBreak: 'break-all' }}>
              {qrMode === 'app' ? canonicalAppUrl : `Wi-Fi: ${wifiSsid}`}
            </div>

            {qrMode === 'app' && transportState.hasHttps && transportState.httpsListeningAddress && (
              <div style={{ marginTop: 8, display: 'inline-flex', gap: 4, background: 'var(--color-paper-dark)', padding: 2, borderRadius: 'var(--radius-sm)' }}>
                <button
                  type="button"
                  onClick={() => setPreferHttpsQr(false)}
                  style={{
                    padding: '3px 8px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    border: 'none',
                    borderRadius: 4,
                    background: !preferHttpsQr ? 'var(--color-paper-card)' : 'transparent',
                    color: 'var(--color-ink)',
                    cursor: 'pointer'
                  }}
                >
                  HTTP (Instant Open)
                </button>
                <button
                  type="button"
                  onClick={() => setPreferHttpsQr(true)}
                  style={{
                    padding: '3px 8px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    border: 'none',
                    borderRadius: 4,
                    background: preferHttpsQr ? 'var(--color-paper-card)' : 'transparent',
                    color: 'var(--color-ink)',
                    cursor: 'pointer'
                  }}
                >
                  HTTPS (Voice + Cert)
                </button>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-tactile btn-sm"
                onClick={handleShareLink}
              >
                <Share2 size={13} />
                <span>Share</span>
              </button>
              <button
                type="button"
                className="btn-tactile btn-sm"
                onClick={handleCopyLink}
              >
                {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedLink ? 'Copied' : 'Copy URL'}</span>
              </button>
              {typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && (
                <a
                  href={canonicalAppUrl.replace(/^https?:\/\//, 'intent://') + `#Intent;scheme=${canonicalAppUrl.startsWith('https') ? 'https' : 'http'};package=com.android.chrome;end`}
                  className="btn-tactile btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={13} />
                  <span>Open in Chrome</span>
                </a>
              )}
            </div>

            {/* Expandable Technical Setup Guide */}
            <details style={{ marginTop: 12, textAlign: 'left', fontSize: '0.74rem', color: 'var(--color-ink-muted)', background: 'var(--color-paper)', padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--color-ink)' }}>
                Wi-Fi Auto-Popup &amp; Offline Install Guide
              </summary>
              <div style={{ marginTop: 6, lineHeight: 1.45 }}>
                <div>• <strong>Same Wi-Fi Router:</strong> Regular Wi-Fi routers send DNS to the router instead of this device. Share the link/QR above, or set your router&apos;s DHCP DNS to this host IP so connecting phones pop up automatically.</div>
                <div style={{ marginTop: 4 }}>• <strong>Install App:</strong> Once opened, tap the popup or browser menu → <em>Add to Home Screen</em>.</div>
                {transportState.availableInterfaces && transportState.availableInterfaces.length > 0 && (
                  <div style={{ marginTop: 6 }}>
                    <strong>Detected Subnet Interfaces:</strong>
                    {transportState.availableInterfaces.map(iface => (
                      <div key={iface.url} style={{ fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                        • {iface.name}: {iface.url}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </details>
          </div>
        </div>
      )}
    </div>
  );
};
