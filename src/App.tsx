import React, { useState, useEffect, useCallback } from 'react';
import { Navigation, ActiveTab } from './components/Navigation';
import { FieldDesk } from './components/FieldDesk';
import { MessagesView } from './components/MessagesView';
import { NearbyView } from './components/NearbyView';
import { IncidentsView } from './components/IncidentsView';
import { SettingsView } from './components/SettingsView';
import { SosModal } from './components/SosModal';
import { AcousticLabView } from './components/experimental/AcousticLabView';
import { VoiceRoomsView } from './components/voice/VoiceRoomsView';
import { CallModal } from './components/voice/CallModal';
import { FloatingCallBar } from './components/voice/FloatingCallBar';
import { Download, X, ShieldCheck, Share, MoreVertical } from 'lucide-react';
import { 
  LocalIdentity, 
  TransportState, 
  DiscoveredPeer, 
  StoredMessage, 
  EmergencyIncident 
} from './types';
import { storage } from './services/storage';
import { transport } from './services/transport';
import './styles/bento-crayon.css';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('field-desk');
  const [identity, setIdentity] = useState<LocalIdentity | null>(null);
  const [transportState, setTransportState] = useState<TransportState>(transport.state);
  const [peers, setPeers] = useState<DiscoveredPeer[]>(transport.peers);
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [incidents, setIncidents] = useState<EmergencyIncident[]>([]);
  const [isOfflineReady, setIsOfflineReady] = useState(false);
  const [isSosOpen, setIsSosOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallBanner, setShowInstallBanner] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('wayline_install_dismissed');
    } catch {
      return true;
    }
  });
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('wayline_theme') as 'light' | 'dark') || 'light';
    } catch {
      return 'light';
    }
  });

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('wayline_theme', next);
      } catch {}
      document.documentElement.setAttribute('data-theme', next);
      const meta = document.getElementById('meta-theme-color');
      if (meta) meta.setAttribute('content', next === 'dark' ? '#090D14' : '#F4F0E8');
      return next;
    });
  }, []);

  const setThemeExplicit = useCallback((newTheme: 'light' | 'dark') => {
    setTheme(newTheme);
    try {
      localStorage.setItem('wayline_theme', newTheme);
    } catch {}
    document.documentElement.setAttribute('data-theme', newTheme);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', newTheme === 'dark' ? '#090D14' : '#F4F0E8');
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#090D14' : '#F4F0E8');
  }, [theme]);

  const isStandalone = typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );

  // Listen for native PWA installation prompt and completion
  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      if (!sessionStorage.getItem('wayline_install_dismissed')) {
        setShowInstallBanner(true);
      }
    };

    const handleAppInstalled = () => {
      setShowInstallBanner(false);
      setShowInstallModal(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    let popupTimer: any = null;
    try {
      if (!isStandalone && !localStorage.getItem('wayline_install_modal_dismissed')) {
        popupTimer = setTimeout(() => setShowInstallModal(true), 700);
      }
    } catch {}

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if (popupTimer) clearTimeout(popupTimer);
    };
  }, [isStandalone]);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setShowInstallBanner(false);
      }
      setDeferredPrompt(null);
      return;
    }
    setShowInstallModal(true);
  };

  // Load persistent local data
  const loadData = useCallback(async () => {
    const id = await storage.getOrCreateIdentity();
    setIdentity(id);

    const msgs = await storage.getAllMessages();
    setMessages(msgs);

    const incs = await storage.getAllIncidents();
    setIncidents(incs);

    const savedPeers = await storage.getAllPeers();
    if (transport.peers.length === 0 && savedPeers.length > 0) {
      setPeers(savedPeers);
    }
  }, []);

  // Check Service Worker offline readiness
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        if (reg.active) {
          // Verify cache readiness
          const messageChannel = new MessageChannel();
          messageChannel.port1.onmessage = (event) => {
            if (event.data && event.data.ready) {
              setIsOfflineReady(true);
            }
          };
          reg.active.postMessage({ type: 'CHECK_CACHE_STATUS' }, [messageChannel.port2]);
        }
      }).catch(err => {
        console.warn('SW registration warning:', err);
      });
    }

    loadData();

    // Subscribe to real-time transport updates
    const unsubscribe = transport.subscribe(async () => {
      setTransportState({ ...transport.state });
      setPeers([...transport.peers]);
      const msgs = await storage.getAllMessages();
      setMessages(msgs);
      const incs = await storage.getAllIncidents();
      setIncidents(incs);
    });

    return () => unsubscribe();
  }, [loadData]);

  if (!identity) {
    return (
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        height: '100vh', 
        background: 'var(--color-paper)',
        fontFamily: 'var(--font-mono)' 
      }}>
        Initializing WAYLINE Node...
      </div>
    );
  }

  const activeIncidentsCount = incidents.filter(i => i.status === 'ACTIVE').length;

  const dismissInstallModal = () => {
    setShowInstallModal(false);
    try {
      localStorage.setItem('wayline_install_modal_dismissed', '1');
    } catch {}
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', width: '100%' }}>
      {/* PWA Home Screen Installation Prompt */}
      {showInstallBanner && !isStandalone && (
        <div style={{
          background: 'var(--color-paper-card)',
          color: 'var(--color-ink)',
          padding: '6px 12px',
          borderBottom: '1px solid var(--color-border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: '0.78rem',
          width: '100%',
          zIndex: 90
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
            <Download size={14} color="var(--color-blue)" style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Add to Home Screen for offline field launch
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            <button
              type="button"
              className="btn-tactile btn-sm"
              style={{ background: 'var(--color-blue)', color: '#FFFFFF', borderColor: 'var(--color-blue)', padding: '2px 8px', fontSize: '0.72rem' }}
              onClick={handleInstallClick}
            >
              Install
            </button>
            <button
              type="button"
              onClick={() => {
                setShowInstallBanner(false);
                sessionStorage.setItem('wayline_install_dismissed', '1');
              }}
              aria-label="Dismiss banner"
              style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'inline-flex', color: 'var(--color-ink-muted)' }}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="app-container" style={{ flex: 1, minHeight: 0 }}>

      {/* Navigation Shell */}
      <Navigation
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenSos={() => setIsSosOpen(true)}
        transportState={transportState}
        activeIncidentsCount={activeIncidentsCount}
        unreadMessagesCount={messages.length}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* Main Content Viewport */}
      <main className="main-viewport">
        {activeTab === 'field-desk' && (
          <FieldDesk
            identity={identity}
            transportState={transportState}
            peers={peers}
            incidents={incidents}
            messages={messages}
            isOfflineReady={isOfflineReady}
            onOpenSos={() => setIsSosOpen(true)}
            onNavigateTab={(tab) => setActiveTab(tab)}
            onRefreshDiscovery={() => transport.triggerDiscoveryRefresh()}
          />
        )}

        {activeTab === 'messages' && (
          <MessagesView
            identity={identity}
            messages={messages}
            peers={peers}
            onMessageSent={loadData}
            onTriggerSos={() => setIsSosOpen(true)}
          />
        )}

        {activeTab === 'nearby' && (
          <NearbyView
            identity={identity}
            transportState={transportState}
            peers={peers}
            messages={messages}
            onRefreshDiscovery={() => transport.triggerDiscoveryRefresh()}
          />
        )}

        {activeTab === 'voice' && (
          <VoiceRoomsView />
        )}

        {activeTab === 'incidents' && (
          <IncidentsView
            identity={identity}
            incidents={incidents}
            onOpenSos={() => setIsSosOpen(true)}
            onIncidentUpdated={loadData}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            identity={identity}
            transportState={transportState}
            isOfflineReady={isOfflineReady}
            theme={theme}
            onSetTheme={setThemeExplicit}
            onIdentityUpdated={(newId) => {
              setIdentity(newId);
              transport.updateIdentity(newId);
            }}
            onDataCleared={loadData}
            onOpenAcousticLab={() => setActiveTab('acoustic-lab')}
          />
        )}

        {activeTab === 'acoustic-lab' && (
          <AcousticLabView
            localNodeName={identity.nodeName}
          />
        )}
      </main>

      {/* Emergency Distress Modal */}
      <SosModal
        isOpen={isSosOpen}
        onClose={() => setIsSosOpen(false)}
        identity={identity}
        onIncidentCreated={loadData}
      />

      {/* Voice 1-on-1 Call Notifications & Ringing Dialog */}
      <CallModal />

      {/* Persistent Active Call / Voice Room Floating Bar */}
      <FloatingCallBar />
      </div>

      {/* Auto-Popup Cross-Platform PWA Install Dialog */}
      {showInstallModal && !isStandalone && (
        <div className="modal-overlay" onClick={dismissInstallModal}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Download size={18} color="var(--color-blue)" />
                <h3 style={{ fontSize: '1.05rem', fontWeight: 900, margin: 0 }}>Install WAYLINE App</h3>
              </div>
              <button
                type="button"
                onClick={dismissInstallModal}
                aria-label="Close install guide"
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--color-ink)' }}
              >
                <X size={18} />
              </button>
            </div>

            <p style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)', marginBottom: 12, lineHeight: 1.45 }}>
              Add WAYLINE to your Home Screen for instant offline launch and SOS alerts without needing internet.
            </p>

            {deferredPrompt ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  type="button"
                  className="btn-tactile"
                  style={{ width: '100%', background: 'var(--color-blue)', color: '#FFFFFF', borderColor: 'var(--color-blue)', padding: '12px' }}
                  onClick={handleInstallClick}
                >
                  <Download size={16} />
                  <span>Install WAYLINE Now</span>
                </button>
              </div>
            ) : typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent) ? (
              <div style={{ fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--color-ink-muted)' }}>
                <div style={{ background: 'var(--color-paper)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', padding: 12, color: 'var(--color-ink)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <Share size={15} color="var(--color-blue)" />
                    <span>1. Tap the <strong>Share</strong> button in Safari toolbar</span>
                  </div>
                  <div>2. Scroll down and tap <strong>Add to Home Screen</strong></div>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--color-ink-muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ background: 'var(--color-paper)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', padding: 12, color: 'var(--color-ink)' }}>
                  <div style={{ fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <MoreVertical size={15} color="var(--color-blue)" />
                    <span>Install Now (Works Immediately)</span>
                  </div>
                  <div>Tap your browser menu (<strong>⋮</strong>) and choose <strong>Add to home screen</strong> or <strong>Install app</strong>.</div>
                </div>

                {transportState.hasHttps && transportState.httpsListeningAddress && !window.isSecureContext && (
                  <div style={{ background: 'var(--color-blue-tint)', border: '1px solid var(--color-blue-border)', borderRadius: 'var(--radius-sm)', padding: 12, color: 'var(--color-ink)' }}>
                    <div style={{ fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <ShieldCheck size={15} color="var(--color-blue)" />
                      <span>Optional: Full 1-Tap PWA + Voice (HTTPS)</span>
                    </div>
                    <p style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)', marginBottom: 8 }}>
                      Install the local certificate once to trust HTTPS on local Wi-Fi:
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <a href="/wayline-ca.crt" download="wayline-ca.crt" className="btn-tactile btn-sm" style={{ textDecoration: 'none' }}>
                        1. Trust Cert
                      </a>
                      <a
                        href={`https://${transportState.httpsListeningAddress}`}
                        className="btn-tactile btn-sm"
                        style={{ background: 'var(--color-blue)', color: '#FFFFFF', borderColor: 'var(--color-blue)', textDecoration: 'none' }}
                      >
                        2. Open HTTPS
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={dismissInstallModal}
              style={{
                marginTop: 14,
                width: '100%',
                background: 'transparent',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
                padding: '8px 12px',
                fontSize: '0.8rem',
                fontWeight: 600,
                color: 'var(--color-ink-muted)',
                cursor: 'pointer'
              }}
            >
              Not Now
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
