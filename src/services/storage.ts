// WAYLINE Local-First IndexedDB Storage Service
import { StoredMessage, EmergencyIncident, DiscoveredPeer, LocalIdentity } from '../types';
import { 
  generateIdentityKeyPair, 
  exportIdentityKeys, 
  importIdentityKeys,
  generateEcdhKeyPair,
  exportEcdhKeys,
  importEcdhKeys,
  deriveFingerprint
} from './crypto';

const DB_NAME = 'wayline_offline_db';
const DB_VERSION = 2;

class WaylineStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private cachedCryptoKeys: { signingPair: CryptoKeyPair; ecdhPair: CryptoKeyPair } | null = null;

  private getDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains('messages')) {
          const messageStore = db.createObjectStore('messages', { keyPath: 'id' });
          messageStore.createIndex('timestamp', 'timestamp', { unique: false });
          messageStore.createIndex('recipientId', 'recipientId', { unique: false });
          messageStore.createIndex('status', 'status', { unique: false });
        }

        if (!db.objectStoreNames.contains('incidents')) {
          const incidentStore = db.createObjectStore('incidents', { keyPath: 'id' });
          incidentStore.createIndex('timestamp', 'timestamp', { unique: false });
          incidentStore.createIndex('status', 'status', { unique: false });
          incidentStore.createIndex('category', 'category', { unique: false });
        }

        if (!db.objectStoreNames.contains('peers')) {
          const peerStore = db.createObjectStore('peers', { keyPath: 'id' });
          peerStore.createIndex('lastSeen', 'lastSeen', { unique: false });
        }

        if (!db.objectStoreNames.contains('identity')) {
          db.createObjectStore('identity', { keyPath: 'key' });
        }

        // Schema v2: Durable Deduplication Store
        if (!db.objectStoreNames.contains('dedup')) {
          const dedupStore = db.createObjectStore('dedup', { keyPath: 'packetId' });
          dedupStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    return this.dbPromise;
  }

  // --- Identity & Cryptographic Keys ---
  async getCryptoKeys(): Promise<{ signingPair: CryptoKeyPair; ecdhPair: CryptoKeyPair }> {
    if (this.cachedCryptoKeys) return this.cachedCryptoKeys;

    const db = await this.getDB();
    const stored = await new Promise<any>((resolve) => {
      const tx = db.transaction('identity', 'readonly');
      const store = tx.objectStore('identity');
      const req = store.get('crypto_keys');
      req.onsuccess = () => resolve(req.result?.data);
      req.onerror = () => resolve(null);
    });

    if (stored && stored.signing && stored.ecdh) {
      try {
        const signingPair = await importIdentityKeys(stored.signing.publicKeyHex, stored.signing.privateKeyJwk);
        const ecdhPair = await importEcdhKeys(stored.ecdh.publicKeyHex, stored.ecdh.privateKeyJwk);
        this.cachedCryptoKeys = { signingPair, ecdhPair };
        return this.cachedCryptoKeys;
      } catch (e) {
        console.warn('Failed to import stored crypto keys, regenerating:', e);
      }
    }

    // Generate new keypairs
    const signingPair = await generateIdentityKeyPair();
    const ecdhPair = await generateEcdhKeyPair();
    const exportedSigning = await exportIdentityKeys(signingPair);
    const exportedEcdh = await exportEcdhKeys(ecdhPair);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('identity', 'readwrite');
      tx.objectStore('identity').put({
        key: 'crypto_keys',
        data: { signing: exportedSigning, ecdh: exportedEcdh }
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    this.cachedCryptoKeys = { signingPair, ecdhPair };
    return this.cachedCryptoKeys;
  }

  async getOrCreateIdentity(): Promise<LocalIdentity> {
    const keys = await this.getCryptoKeys();
    const db = await this.getDB();
    const exportedSigning = await exportIdentityKeys(keys.signingPair);
    const exportedEcdh = await exportEcdhKeys(keys.ecdhPair);
    const fingerprint = await deriveFingerprint(exportedSigning.publicKeyHex);

    return new Promise((resolve, reject) => {
      const tx = db.transaction('identity', 'readonly');
      const store = tx.objectStore('identity');
      const req = store.get('local_node');

      req.onsuccess = async () => {
        let identity: LocalIdentity;
        if (req.result && req.result.data) {
          identity = req.result.data;
          // Ensure keys and fingerprint are populated
          if (!identity.publicKey || !identity.fingerprint || !identity.ecdhPublicKey) {
            identity.publicKey = exportedSigning.publicKeyHex;
            identity.fingerprint = fingerprint;
            identity.ecdhPublicKey = exportedEcdh.publicKeyHex;
            const writeTx = db.transaction('identity', 'readwrite');
            writeTx.objectStore('identity').put({ key: 'local_node', data: identity });
          }
          resolve(identity);
        } else {
          // Generate new identity
          const randomSuffix = Math.floor(1000 + Math.random() * 9000);
          const platformName = navigator.userAgent.includes('Android') ? 'Android Phone' : 
                               navigator.userAgent.includes('Windows') ? 'Windows PC' : 'Field Device';
          identity = {
            nodeId: fingerprint || ('node_' + Math.random().toString(36).substring(2, 10)),
            nodeName: `${platformName} #${randomSuffix}`,
            created: Date.now(),
            publicKey: exportedSigning.publicKeyHex,
            fingerprint,
            ecdhPublicKey: exportedEcdh.publicKeyHex
          };

          const writeTx = db.transaction('identity', 'readwrite');
          writeTx.objectStore('identity').put({ key: 'local_node', data: identity });
          writeTx.oncomplete = () => resolve(identity);
          writeTx.onerror = () => reject(writeTx.error);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  async updateIdentityName(newName: string): Promise<LocalIdentity> {
    const current = await this.getOrCreateIdentity();
    current.nodeName = newName;
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('identity', 'readwrite');
      tx.objectStore('identity').put({ key: 'local_node', data: current });
      tx.oncomplete = () => resolve(current);
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Messages ---
  async saveMessage(message: StoredMessage): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('messages', 'readwrite');
      tx.objectStore('messages').put(message);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllMessages(): Promise<StoredMessage[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('messages', 'readonly');
      const store = tx.objectStore('messages');
      const req = store.getAll();
      req.onsuccess = () => {
        const sorted = (req.result as StoredMessage[]).sort((a, b) => a.timestamp - b.timestamp);
        resolve(sorted);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async updateMessageStatus(id: string, status: StoredMessage['status'], ackedBy?: string): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('messages', 'readwrite');
      const store = tx.objectStore('messages');
      const getReq = store.get(id);

      getReq.onsuccess = () => {
        if (getReq.result) {
          const msg = getReq.result as StoredMessage;
          msg.status = status;
          if (ackedBy) {
            msg.acknowledgedBy = msg.acknowledgedBy || [];
            if (!msg.acknowledgedBy.includes(ackedBy)) {
              msg.acknowledgedBy.push(ackedBy);
            }
            msg.acknowledgedAt = Date.now();
          }
          store.put(msg);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Incidents (SOS) ---
  async saveIncident(incident: EmergencyIncident): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('incidents', 'readwrite');
      tx.objectStore('incidents').put(incident);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllIncidents(): Promise<EmergencyIncident[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('incidents', 'readonly');
      const store = tx.objectStore('incidents');
      const req = store.getAll();
      req.onsuccess = () => {
        const sorted = (req.result as EmergencyIncident[]).sort((a, b) => b.timestamp - a.timestamp);
        resolve(sorted);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async updateIncidentStatus(id: string, status: EmergencyIncident['status']): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('incidents', 'readwrite');
      const store = tx.objectStore('incidents');
      const getReq = store.get(id);

      getReq.onsuccess = () => {
        if (getReq.result) {
          const inc = getReq.result as EmergencyIncident;
          inc.status = status;
          store.put(inc);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Peers ---
  async savePeer(peer: DiscoveredPeer): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('peers', 'readwrite');
      tx.objectStore('peers').put(peer);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllPeers(): Promise<DiscoveredPeer[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('peers', 'readonly');
      const store = tx.objectStore('peers');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  // --- Durable Deduplication ---
  async saveSeenPacket(packetId: string, timestamp: number = Date.now()): Promise<void> {
    try {
      const db = await this.getDB();
      return new Promise((resolve) => {
        const tx = db.transaction('dedup', 'readwrite');
        tx.objectStore('dedup').put({ packetId, timestamp });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve(); // Non-blocking if storage error
      });
    } catch {
      // Safe fallback if IDB unavailable
    }
  }

  async getRecentSeenPackets(limit: number = 2000): Promise<string[]> {
    try {
      const db = await this.getDB();
      return new Promise((resolve) => {
        const tx = db.transaction('dedup', 'readonly');
        const store = tx.objectStore('dedup');
        const req = store.getAll();
        req.onsuccess = () => {
          const list = (req.result || [])
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, limit)
            .map((item: any) => item.packetId);
          resolve(list);
        };
        req.onerror = () => resolve([]);
      });
    } catch {
      return [];
    }
  }

  async pruneOldSeenPackets(maxAgeMs: number = 86400000): Promise<void> {
    try {
      const db = await this.getDB();
      const cutoff = Date.now() - maxAgeMs;
      return new Promise((resolve) => {
        const tx = db.transaction('dedup', 'readwrite');
        const store = tx.objectStore('dedup');
        const index = store.index('timestamp');
        const range = IDBKeyRange.upperBound(cutoff);
        const req = index.openCursor(range);
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Safe fallback
    }
  }

  // --- Outbox Pending Messages ---
  async getPendingOutboxMessages(): Promise<StoredMessage[]> {
    try {
      const db = await this.getDB();
      return new Promise((resolve) => {
        const tx = db.transaction('messages', 'readonly');
        const store = tx.objectStore('messages');
        const req = store.getAll();
        req.onsuccess = () => {
          const pending = (req.result as StoredMessage[] || []).filter(
            m => m.status === 'SAVED_LOCALLY' || m.status === 'QUEUED'
          );
          resolve(pending);
        };
        req.onerror = () => resolve([]);
      });
    } catch {
      return [];
    }
  }

  // --- Outbox Pending Incidents (Offline SOS recovery) ---
  async getPendingOutboxIncidents(): Promise<EmergencyIncident[]> {
    try {
      const db = await this.getDB();
      return new Promise((resolve) => {
        const tx = db.transaction('incidents', 'readonly');
        const store = tx.objectStore('incidents');
        const req = store.getAll();
        req.onsuccess = () => {
          const pending = ((req.result as EmergencyIncident[]) || []).filter(
            inc => inc.isLocal && (inc.deliveryStatus === 'SAVED_LOCALLY' || inc.deliveryStatus === 'QUEUED')
          );
          resolve(pending);
        };
        req.onerror = () => resolve([]);
      });
    } catch {
      return [];
    }
  }

  async updateIncidentDeliveryStatus(id: string, deliveryStatus: EmergencyIncident['deliveryStatus']): Promise<void> {
    try {
      const db = await this.getDB();
      return new Promise((resolve) => {
        const tx = db.transaction('incidents', 'readwrite');
        const store = tx.objectStore('incidents');
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          if (getReq.result) {
            const inc = getReq.result as EmergencyIncident;
            inc.deliveryStatus = deliveryStatus;
            store.put(inc);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Safe fallback
    }
  }

  // --- Clear / Reset ---
  async clearAllData(): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['messages', 'incidents', 'peers', 'dedup'], 'readwrite');
      tx.objectStore('messages').clear();
      tx.objectStore('incidents').clear();
      tx.objectStore('peers').clear();
      if (tx.objectStoreNames.contains('dedup')) {
        tx.objectStore('dedup').clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export const storage = new WaylineStorage();
