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
import { Download, X } from 'lucide-react';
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
  const [showInstallBanner, setShowInstallBanner] = useState(false);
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

  // Listen for native PWA installation prompt
  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      if (!sessionStorage.getItem('wayline_install_dismissed')) {
        setShowInstallBanner(true);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setShowInstallBanner(false);
      }
      setDeferredPrompt(null);
    }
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

  return (
    <div className="app-container">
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
  );
};
