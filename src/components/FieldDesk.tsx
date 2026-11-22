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
  Download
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
  const [selectedUrlOverride, setSelectedUrlOverride] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [showHostInput, setShowHostInput] = useState(false);
  const [hostInputValue, setHostInputValue] = useState(transportState.customHost || '');
  const [showHotspotPrompt, setShowHotspotPrompt] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('wayline_hotspot_prompt_dismissed');
    } catch {
      return true;
    }
  });

  const activeIncidents = incidents.filter(i => i.status === 'ACTIVE');
  const connectedPeers = peers.filter(p => p.status === 'CONNECTED');
  const recentMessages = messages.slice(-4).reverse();

  // Dynamic application URL: adapts to actual host IP, Wi-Fi hotspot, or manual selection
  const defaultAppUrl = getCanonicalAppUrl(
    transportState.listeningAddress,
    transportState.httpsListeningAddress,
    transportState.hasHttps
  );
  const canonicalAppUrl = selectedUrlOverride || defaultAppUrl;

  const isListeningValid = Boolean(
    transportState.listeningAddress && 
    !transportState.listeningAddress.includes('Awaiting') && 
    !transportState.listeningAddress.includes('unreachable') &&
    !transportState.listeningAddress.includes('Checking')
  );

  const localNodeUrl = isListeningValid ? `http://${transportState.listeningAddress}` : '';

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

  return (
    <div>
      {/* Header Info */}
      <div className="page-header">
        <div className="page-title-group">
          <h1>Field Desk</h1>
          <p>
            Local emergency mesh status for{' '}
            <button
              type="button"
              onClick={() => onNavigateTab('settings')}
              title="Click to change your callsign / name"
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
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button 
            className="btn-tactile btn-sm"
            onClick={onRefreshDiscovery}
            title="Search for nearby devices"
          >
            <RefreshCw size={14} />
            Search Nearby Devices
          </button>
          <button 
            className="btn-tactile btn-coral"
            onClick={onOpenSos}
          >
            <ShieldAlert size={18} />
            TRANSMIT SOS
          </button>
        </div>
      </div>

      {/* Extend Mesh Range Hotspot Prompt for Connecting Peers */}
      {showHotspotPrompt && (
        <div className="bento-card" style={{ marginBottom: 18, background: 'rgba(56, 189, 248, 0.05)', borderColor: 'rgba(56, 189, 248, 0.2)', padding: '12px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ width: 34, height: 34, borderRadius: 'var(--radius-sm)', background: 'rgba(56, 189, 248, 0.12)', border: '1px solid rgba(56, 189, 248, 0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-blue)', flexShrink: 0 }}>
                <Wifi size={17} />
              </div>
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>Extend Mesh via Portable Hotspot</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)', marginTop: 2, maxWidth: 520, lineHeight: 1.4 }}>
                  Turn on your mobile hotspot so nearby devices can join. When peers connect, have them scan your QR code or open <strong>{canonicalAppUrl}</strong> to join the mesh.
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button 
                type="button"
                className="btn-tactile btn-sm"
                onClick={() => setShowQrModal(true)}
                style={{ background: 'var(--color-yellow)', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <QrCode size={15} />
                <span>Show Join QR Code</span>
              </button>
              {typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && (
                <a 
                  href="intent:#Intent;action=android.settings.TETHER_SETTINGS;end" 
                  className="btn-tactile btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  Hotspot Settings
                </a>
              )}
              <button 
                type="button"
                className="btn-tactile btn-sm"
                onClick={() => {
                  setShowHotspotPrompt(false);
                  try { sessionStorage.setItem('wayline_hotspot_prompt_dismissed', '1'); } catch {}
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bento Grid */}
      <div className="bento-grid">
        
        {/* Large Tile 1: Local Network Status (Span 7) */}
        <div className="bento-card bento-card-interactive col-span-7" style={{ minHeight: 240 }}>
          <div className="card-header">
            <span className="card-title">
              <Radio size={16} color="var(--color-coral)" />
              LOCAL MESH RADIO
            </span>
            <span className={`pill ${transportState.isCompanionConnected ? 'pill-green' : 'pill-yellow'}`}>
              <span className="live-beacon-dot" />
              {transportState.isCompanionConnected ? 'MESH READY' : 'DEVICE ONLY (OFFLINE)'}
            </span>
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 12 }}>
              <div className="sonar-wrapper" style={{ borderRadius: 'var(--radius-md)' }}>
                {transportState.isCompanionConnected && <span className="sonar-wave" />}
                <div style={{ 
                  width: 52, 
                  height: 52, 
                  borderRadius: 'var(--radius-md)', 
                  background: transportState.peerCount > 0 ? 'rgba(34, 197, 94, 0.12)' : 'rgba(148, 163, 184, 0.08)',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  {transportState.peerCount > 0 ? (
                    <Wifi size={26} color="var(--color-green)" />
                  ) : (
                    <WifiOff size={26} color="var(--color-ink-muted)" />
                  )}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '1.4rem', fontWeight: 900 }}>
                  {transportState.peerCount > 0 
                    ? `${transportState.peerCount} Active Peer${transportState.peerCount > 1 ? 's' : ''} Connected`
                    : 'No Nearby Peers in Range'}
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)', marginTop: 2, fontFamily: 'var(--font-mono)' }}>
                  Radio Link: {transportState.activeTransport === 'UDP_LAN' ? 'Local Wi-Fi Mesh' : transportState.activeTransport}
                </div>
              </div>
            </div>

            <p style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)' }}>
              {transportState.isCompanionConnected
                ? `Your Node Address: ${transportState.listeningAddress}`
                : 'Offline standalone mode • Messages saved locally in IndexedDB'}
            </p>

            {transportState.isCompanionConnected ? (
              <div style={{ 
                marginTop: 10, 
                padding: '10px 14px', 
                background: 'var(--color-paper-dark)', 
                border: '1px solid var(--color-border)', 
                borderRadius: 'var(--radius-sm)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                      SHARE / JOIN LINK:
                    </div>
                    <div style={{ fontSize: '0.95rem', fontWeight: 900, color: 'var(--color-coral)', fontFamily: 'var(--font-mono)', marginTop: 2, wordBreak: 'break-all' }}>
                      {canonicalAppUrl}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn-tactile btn-sm"
                      onClick={handleCopyLink}
                      aria-label="Copy link to clipboard"
                      style={{
                        background: copiedLink ? 'var(--color-green)' : 'var(--color-paper-card)',
                        color: copiedLink ? '#FFFFFF' : 'var(--color-ink)'
                      }}
                    >
                      {copiedLink ? <Check size={14} /> : <Copy size={14} />}
                      {copiedLink ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      className="btn-tactile btn-sm"
                      onClick={() => setShowQrModal(true)}
                      style={{ background: 'var(--color-yellow)' }}
                      aria-label="Show QR code"
                    >
                      <QrCode size={15} />
                      QR Code
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ 
                marginTop: 10, 
                padding: '10px 14px', 
                background: 'rgba(234, 179, 8, 0.08)', 
                border: '1px solid rgba(234, 179, 8, 0.25)', 
                borderRadius: 'var(--radius-sm)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--color-yellow)' }}>
                      STANDALONE MODE (No host connected)
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-muted)', marginTop: 2 }}>
                      {transportState.customHost ? `Target: ${transportState.customHost}` : 'Host not responding at browser origin.'}
                      {transportState.lastError ? ` (${transportState.lastError})` : ''}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-tactile btn-sm"
                      onClick={() => transport.autoDiscoverHost()}
                      disabled={transportState.isScanning}
                      style={{ background: 'var(--color-yellow)' }}
                      title="Probes common gateways and subnet for running node"
                    >
                      <RefreshCw size={13} className={transportState.isScanning ? 'spin' : ''} />
                      {transportState.isScanning ? 'Probing...' : 'Auto-Detect Host'}
                    </button>
                    {!showHostInput ? (
                      <button
                        type="button"
                        className="btn-tactile btn-sm"
                        onClick={() => {
                          setHostInputValue(transportState.customHost || '');
                          setShowHostInput(true);
                        }}
                      >
                        Set Host IP
                      </button>
                    ) : null}
                    {transportState.customHost && (
                      <button
                        type="button"
                        className="btn-tactile btn-sm"
                        onClick={() => {
                          transport.setHostOverride(null);
                          setShowHostInput(false);
                        }}
                        style={{ background: 'var(--color-paper-card)' }}
                        title="Reset to browser default origin"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                {showHostInput && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = hostInputValue.trim();
                      if (trimmed) transport.setHostOverride(trimmed);
                      setShowHostInput(false);
                    }}
                    style={{ display: 'flex', gap: 6, marginTop: 10, alignItems: 'center' }}
                  >
                    <input
                      type="text"
                      value={hostInputValue}
                      onChange={(e) => setHostInputValue(e.target.value)}
                      placeholder="e.g. 192.168.43.50"
                      autoFocus
                      aria-label="Host IP address"
                      style={{
                        flex: 1,
                        padding: '6px 10px',
                        fontSize: '0.82rem',
                        fontFamily: 'var(--font-mono)',
                        border: '2px solid var(--color-ink)',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--color-paper)'
                      }}
                    />
                    <button type="submit" className="btn-tactile btn-sm" style={{ background: 'var(--color-green)', color: '#fff' }}>
                      Connect
                    </button>
                    <button type="button" className="btn-tactile btn-sm" onClick={() => setShowHostInput(false)}>
                      Cancel
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--color-border)' }}>
            <span style={{ fontSize: '0.78rem', fontFamily: 'var(--font-mono)' }}>
              Node ID: <code>{identity.nodeId}</code>
            </span>
            <button 
              className="btn-tactile btn-sm"
              onClick={() => onNavigateTab('nearby')}
            >
              Inspect Peers <ArrowRight size={14} />
            </button>
          </div>
        </div>

        {/* Large Tile 2: SOS & Active Incident Hub (Span 5) */}
        <div className={`bento-card bento-card-interactive col-span-5 ${activeIncidents.length > 0 ? 'coral-tint' : ''}`} style={{ minHeight: 240 }}>
          <div className="card-header">
            <span className="card-title">
              <ShieldAlert size={16} color="var(--color-coral)" />
              EMERGENCY BEACONS
            </span>
            {activeIncidents.length > 0 ? (
              <span className="pill pill-coral">
                <span className="live-beacon-dot" />
                {activeIncidents.length} ACTIVE
              </span>
            ) : (
              <span className="pill pill-green">
                <CheckCircle2 size={13} />
                ALL CLEAR
              </span>
            )}
          </div>

          <div style={{ flex: 1 }}>
            {activeIncidents.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {activeIncidents.slice(0, 2).map((inc) => {
                  const priority = getIncidentPriority(inc);
                  const dir = getIncidentDirection(inc);
                  return (
                    <div key={inc.id} style={{ 
                      background: 'var(--color-paper)', 
                      padding: '10px 12px', 
                      borderRadius: 'var(--radius-md)', 
                      border: '1.5px solid var(--color-ink)' 
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', fontWeight: 800 }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <span className={`pill ${priority.badgeClass}`} style={{ padding: '0px 6px', fontSize: '0.68rem', fontWeight: 900 }}>
                            {priority.level}
                          </span>
                          <span style={{ color: '#EA644B' }}>[{inc.category}]</span>
                        </div>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                          {new Date(inc.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.85rem', fontWeight: 600, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {inc.description}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, fontSize: '0.72rem', color: 'var(--color-ink-muted)' }}>
                        <span style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span>{dir.arrow}</span>
                          <span>{dir.distanceFormatted ? `${dir.distanceFormatted} (${dir.cardinal})` : dir.wifiProximity}</span>
                        </span>
                        <span className="pill pill-muted" style={{ padding: '1px 6px' }}>{inc.deliveryStatus}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center', padding: '16px 0' }}>
                <CheckCircle2 size={36} color="#73966A" style={{ marginBottom: 8 }} />
                <div style={{ fontWeight: 800, fontSize: '1rem' }}>No Active Local Distress Calls</div>
                <p style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)', marginTop: 4 }}>
                  In an emergency, tap below to broadcast your situation to nearby peers.
                </p>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button 
              className="btn-tactile btn-coral"
              style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              onClick={onOpenSos}
            >
              <ShieldAlert size={15} />
              <span>ACTIVATE SOS</span>
            </button>
            <button
              type="button"
              className="btn-tactile"
              style={{ background: 'var(--color-yellow)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              onClick={() => onNavigateTab('incidents')}
              title="Open tactical proximity radar scope and triage log"
            >
              <Compass size={15} />
              <span>RADAR HUD</span>
            </button>
          </div>
        </div>

        {/* Medium Tile 1: Messages Preview (Span 6) */}
        <div className="bento-card bento-card-interactive col-span-6" style={{ minHeight: 220 }}>
          <div className="card-header">
            <span className="card-title">
              <MessageSquare size={16} color="#A9CDE0" />
              RECENT LOCAL MESSAGES
            </span>
            <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }}>
              {messages.length} Total
            </span>
          </div>

          <div style={{ flex: 1 }}>
            {recentMessages.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {recentMessages.map((m) => (
                  <div key={m.id} style={{ 
                    padding: '8px 10px', 
                    background: 'var(--color-paper)', 
                    border: '1px solid var(--color-border)', 
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.82rem'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                      <span style={{ fontWeight: 800, color: 'var(--color-ink)' }}>{m.senderName}</span>
                      <span style={{ fontSize: '0.7rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                        {m.status}
                      </span>
                    </div>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {m.content}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-ink-muted)', fontSize: '0.85rem' }}>
                No messages yet. Send a local broadcast or direct dispatch.
              </div>
            )}
          </div>

          <button 
            className="btn-tactile btn-sm"
            style={{ alignSelf: 'flex-start', marginTop: 12 }}
            onClick={() => onNavigateTab('messages')}
          >
            Open Message Stream <ArrowRight size={14} />
          </button>
        </div>

        {/* Medium Tile 2: Nearby Peers (Span 6) */}
        <div className="bento-card bento-card-interactive col-span-6" style={{ minHeight: 220 }}>
          <div className="card-header">
            <span className="card-title">
              <Users size={16} color="#73966A" />
              NEARBY PEERS IN RANGE
            </span>
            <span className="pill pill-muted">
              {peers.length} Discovered
            </span>
          </div>

          <div style={{ flex: 1 }}>
            {peers.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {peers.map((p) => (
                  <div key={p.id} style={{ 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center', 
                    padding: '8px 10px', 
                    background: 'var(--color-paper)', 
                    border: '1px solid var(--color-ink)', 
                    borderRadius: 'var(--radius-sm)'
                  }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.85rem' }}>{p.name}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--color-ink-muted)', fontFamily: 'var(--font-mono)' }}>
                        {p.address} • {p.transport}
                      </div>
                    </div>
                    <span className={`pill ${p.status === 'CONNECTED' ? 'pill-green' : 'pill-yellow'}`} style={{ fontSize: '0.68rem', padding: '2px 8px' }}>
                      {p.status}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--color-ink-muted)', fontSize: '0.85rem' }}>
                <Users size={28} style={{ opacity: 0.4, marginBottom: 6 }} />
                <div>No devices currently discovered.</div>
                <div style={{ fontSize: '0.75rem', marginTop: 4 }}>
                  Ensure peer devices are on the same Wi-Fi or mobile hotspot.
                </div>
              </div>
            )}
          </div>

          <button 
            className="btn-tactile btn-sm"
            style={{ alignSelf: 'flex-start', marginTop: 12 }}
            onClick={() => onNavigateTab('nearby')}
          >
            View Network Topology <ArrowRight size={14} />
          </button>
        </div>

      </div>

      {/* QR Code Phone Scanner Modal */}
      {showQrModal && (
        <div className="modal-overlay" onClick={() => setShowQrModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center', maxWidth: 420 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 900 }}>Field Onboarding & Quick Join</h3>
              <button onClick={() => setShowQrModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            {/* Toggle Mode: Web App QR vs Wi-Fi Hotspot QR */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 14, background: 'var(--color-paper-card)', padding: 4, borderRadius: 6, border: '1.5px solid var(--color-ink)' }}>
              <button
                type="button"
                onClick={() => setQrMode('app')}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  borderRadius: 4,
                  border: 'none',
                  background: qrMode === 'app' ? 'var(--color-yellow)' : 'transparent',
                  color: 'var(--color-ink)',
                  cursor: 'pointer'
                }}
              >
                1. Open WAYLINE App
              </button>
              <button
                type="button"
                onClick={() => setQrMode('wifi')}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  borderRadius: 4,
                  border: 'none',
                  background: qrMode === 'wifi' ? 'var(--color-yellow)' : 'transparent',
                  color: 'var(--color-ink)',
                  cursor: 'pointer'
                }}
              >
                2. Connect Wi-Fi Hotspot
              </button>
            </div>

            <p style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)', marginBottom: 12 }}>
              {qrMode === 'app' 
                ? "Scan with phone camera to open WAYLINE directly in Chrome/Safari without typing URLs."
                : "Scan with phone camera to automatically connect to the field hotspot."}
            </p>

            {qrMode === 'app' && transportState.hasHttps && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 10, justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn-tactile btn-sm"
                  onClick={() => {
                    const httpUrl = canonicalAppUrl.replace(/^https:/, 'http:').replace(/:8767/, ':8765');
                    setSelectedUrlOverride(httpUrl);
                  }}
                  style={{
                    background: canonicalAppUrl.startsWith('http:') ? 'var(--color-yellow)' : 'var(--color-paper-card)',
                    fontSize: '0.72rem'
                  }}
                >
                  HTTP (Fast Join • No SSL warnings)
                </button>
                <button
                  type="button"
                  className="btn-tactile btn-sm"
                  onClick={() => {
                    const httpsUrl = canonicalAppUrl.replace(/^http:/, 'https:').replace(/:8765/, ':8767');
                    setSelectedUrlOverride(httpsUrl);
                  }}
                  style={{
                    background: canonicalAppUrl.startsWith('https:') ? 'var(--color-yellow)' : 'var(--color-paper-card)',
                    fontSize: '0.72rem'
                  }}
                >
                  HTTPS (Voice Calling)
                </button>
              </div>
            )}

            {qrMode === 'wifi' && (
              <div style={{ marginBottom: 12, textAlign: 'left', display: 'flex', gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 800 }}>HOTSPOT SSID:</label>
                  <input
                    type="text"
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    style={{ width: '100%', padding: '4px 6px', fontSize: '0.78rem', borderRadius: 4, border: '1px solid var(--color-ink)' }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 800 }}>PASSWORD:</label>
                  <input
                    type="text"
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    style={{ width: '100%', padding: '4px 6px', fontSize: '0.78rem', borderRadius: 4, border: '1px solid var(--color-ink)' }}
                  />
                </div>
              </div>
            )}

            {qrDataUrl && (
              <div style={{ 
                background: '#FFFFFF', 
                padding: 14, 
                borderRadius: 'var(--radius-md)', 
                border: '1px solid rgba(255, 255, 255, 0.2)', 
                display: 'inline-block',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)'
              }}>
                <img src={qrDataUrl} alt="Quick Join QR Code" style={{ width: 220, height: 220, display: 'block' }} />
              </div>
            )}

            <div style={{ marginTop: 12, fontSize: '0.88rem', fontWeight: 800, fontFamily: 'var(--font-mono)', color: 'var(--color-coral)', wordBreak: 'break-all' }}>
              {qrMode === 'app' ? canonicalAppUrl : `SSID: ${wifiSsid}`}
            </div>

            {/* PWA Home Screen Installation Guide */}
            <div style={{
              marginTop: 14,
              padding: '12px 14px',
              background: 'var(--color-paper-dark)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-sm)',
              textAlign: 'left',
              fontSize: '0.78rem',
              lineHeight: 1.5
            }}>
              <div style={{ fontWeight: 800, marginBottom: 6, color: 'var(--color-blue)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Download size={14} />
                <span>Permanent Offline Setup (No Popups Needed):</span>
              </div>
              <div>• <strong>iPhone (Safari):</strong> Tap <strong>Share</strong> → <strong>Add to Home Screen</strong></div>
              <div>• <strong>Android (Chrome):</strong> Tap <strong>Menu (three dots)</strong> → <strong>Install app / Add to Home screen</strong></div>
              <div style={{ marginTop: 6, color: 'var(--color-ink-muted)', fontSize: '0.74rem' }}>
                Once saved to your home screen, WAYLINE launches in fullscreen offline mode without captive portal prompts.
              </div>
            </div>

            {/* Android Intent Escape Button */}
            {typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && (
              <div style={{ marginTop: 10 }}>
                <a
                  href={canonicalAppUrl.replace(/^https?:\/\//, 'intent://') + `#Intent;scheme=${canonicalAppUrl.startsWith('https') ? 'https' : 'http'};package=com.android.chrome;end`}
                  className="btn-tactile btn-sm"
                  style={{ textDecoration: 'none', background: 'var(--color-paper-card)', color: 'var(--color-ink)', display: 'inline-block' }}
                >
                  Open in Chrome (Bypass Sandboxed Webview)
                </a>
              </div>
            )}

            {canonicalAppUrl.startsWith('https:') && (
              <div style={{
                marginTop: 10,
                padding: '10px 12px',
                background: 'rgba(245, 158, 11, 0.08)',
                border: '1px solid rgba(245, 158, 11, 0.25)',
                borderRadius: 'var(--radius-sm)',
                fontSize: '0.76rem',
                color: 'var(--color-ink)',
                textAlign: 'left',
                lineHeight: 1.45
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3, fontWeight: 700, color: 'var(--color-yellow)' }}>
                  <Lock size={13} />
                  <span>HTTPS on Mobile Browser</span>
                </div>
                If Chrome/Safari warns <em>"Connection is not private"</em>, tap <strong>Advanced → Proceed</strong>. Or install the Root CA cert in Settings for trusted WebRTC voice calls.
              </div>
            )}

            {transportState.availableInterfaces && transportState.availableInterfaces.length > 0 && (
              <div style={{ marginTop: 12, textAlign: 'left' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--color-ink-muted)', marginBottom: 4 }}>
                  DETECTED ADAPTERS (click to switch):
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {transportState.availableInterfaces.flatMap(iface => [
                    { label: `${iface.name} [HTTP - Instant Join]`, url: iface.url },
                    ...(iface.httpsUrl ? [{ label: `${iface.name} [HTTPS - Voice Calling]`, url: iface.httpsUrl }] : [])
                  ]).map(item => (
                    <button
                      key={item.url}
                      type="button"
                      onClick={() => setSelectedUrlOverride(item.url)}
                      style={{
                        padding: '4px 8px',
                        fontSize: '0.75rem',
                        fontFamily: 'var(--font-mono)',
                        border: canonicalAppUrl === item.url ? '1px solid var(--color-blue)' : '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-sm)',
                        background: canonicalAppUrl === item.url ? 'rgba(56, 189, 248, 0.15)' : 'var(--color-paper-card)',
                        color: canonicalAppUrl === item.url ? '#38BDF8' : 'var(--color-ink)',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <strong>{item.label}:</strong> {item.url}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
