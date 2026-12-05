// WAYLINE Voice Peer Connection Handler
// Manages individual WebRTC RTCPeerConnection for real audio streams

import { AudioLevelMonitor } from './voiceDiagnostics';

export interface VoicePeerCallbacks {
  onSignal: (signal: any) => void;
  onConnectionStateChange: (state: RTCIceConnectionState) => void;
  onRemoteAudioLevel?: (level: number, isSpeaking: boolean) => void;
  onPlaybackBlocked?: (blocked: boolean) => void;
}

function tuneOpusSdp(sdp?: string): string | undefined {
  if (!sdp) return sdp;
  return sdp.replace(/a=fmtp:111 ([^\r\n]+)/g, (_m, params) => {
    const extras = ['useinbandfec=1', 'usedtx=1', 'maxaveragebitrate=32000', 'ptime=20'];
    let updated = params;
    for (const opt of extras) {
      const key = opt.split('=')[0];
      if (!updated.includes(key)) updated += `;${opt}`;
    }
    return `a=fmtp:111 ${updated}`;
  });
}

export class VoicePeer {
  public readonly peerId: string;
  public readonly peerName: string;
  public pc: RTCPeerConnection;
  private audioElement: HTMLAudioElement | null = null;
  private remoteStream: MediaStream | null = null;
  private audioMeter: AudioLevelMonitor | null = null;
  private callbacks: VoicePeerCallbacks;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private unlockListener: (() => void) | null = null;
  private isDestroyed = false;
  private speakerMode = true;

  constructor(peerId: string, peerName: string, callbacks: VoicePeerCallbacks) {
    this.peerId = peerId;
    this.peerName = peerName;
    this.callbacks = callbacks;

    this.pc = new RTCPeerConnection({
      iceServers: [] // Zero-cloud offline LAN ICE (host candidates)
    });

    this.setupListeners();
  }

  private setupListeners() {
    this.pc.onicecandidate = (event) => {
      if (event.candidate && !this.isDestroyed) {
        this.callbacks.onSignal({ type: 'candidate', candidate: event.candidate });
      }
    };

    this.pc.oniceconnectionstatechange = () => {
      if (this.isDestroyed) return;
      console.log(`[VoicePeer] ICE state with ${this.peerName} (${this.peerId}): ${this.pc.iceConnectionState}`);
      this.callbacks.onConnectionStateChange(this.pc.iceConnectionState);
    };

    this.pc.onconnectionstatechange = () => {
      if (this.isDestroyed) return;
      if (this.pc.connectionState === 'connected') {
        this.callbacks.onConnectionStateChange('connected');
      } else if (this.pc.connectionState === 'failed') {
        this.callbacks.onConnectionStateChange('failed');
      } else if (this.pc.connectionState === 'closed') {
        this.callbacks.onConnectionStateChange('closed');
      }
    };

    this.pc.ontrack = (event) => {
      if (this.isDestroyed) return;
      console.log(`[VoicePeer] Received remote audio track from ${this.peerName}`);
      
      if (event.streams && event.streams[0]) {
        this.remoteStream = event.streams[0];
      } else {
        this.remoteStream = new MediaStream([event.track]);
      }

      this.playRemoteStream(this.remoteStream);

      // Start remote audio level meter if callback provided
      if (this.callbacks.onRemoteAudioLevel) {
        this.audioMeter = new AudioLevelMonitor((level, isSpeaking) => {
          if (!this.isDestroyed && this.callbacks.onRemoteAudioLevel) {
            this.callbacks.onRemoteAudioLevel(level, isSpeaking);
          }
        });
        this.audioMeter.start(this.remoteStream);
      }
    };
  }

  private playRemoteStream(stream: MediaStream) {
    if (typeof document === 'undefined') return;

    if (!this.audioElement) {
      this.audioElement = document.createElement('audio');
      this.audioElement.autoplay = true;
      this.audioElement.setAttribute('playsinline', 'true');
      this.audioElement.style.display = 'none';
      document.body.appendChild(this.audioElement);
    }

    this.audioElement.srcObject = stream;
    void this.setSpeakerMode(this.speakerMode);
    this.attemptAudioPlay();
  }

  // Route audio to loudspeaker (default) or normal/earpiece mode using setSinkId when supported, with volume fallback
  public async setSpeakerMode(speaker: boolean): Promise<void> {
    this.speakerMode = speaker;
    if (!this.audioElement || this.isDestroyed) return;

    const audioEl = this.audioElement as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    let switchedSink = false;

    if (typeof audioEl.setSinkId === 'function' && typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter((d) => d.kind === 'audiooutput');
        if (outputs.length > 0) {
          const target = speaker
            ? outputs.find((d) => /speaker|loudspeaker/i.test(d.label)) || outputs.find((d) => d.deviceId === 'default')
            : outputs.find((d) => /earpiece|handset|receiver/i.test(d.label));

          if (target) {
            await audioEl.setSinkId(target.deviceId);
            switchedSink = true;
          }
        }
      } catch {
        // Fallback cleanly when OS hides output sinks or blocks setSinkId
      }
    }

    // Attenuate volume for normal handset mode when no separate earpiece hardware sink is exposed by the browser
    audioEl.volume = speaker || switchedSink ? 1.0 : 0.35;
  }

  public attemptAudioPlay() {
    if (!this.audioElement || this.isDestroyed) return;
    this.audioElement.play().then(() => {
      this.callbacks.onPlaybackBlocked?.(false);
    }).catch((err) => {
      console.warn(`[VoicePeer] Autoplay blocked for ${this.peerName}:`, err.message);
      this.callbacks.onPlaybackBlocked?.(true);
      if (typeof window !== 'undefined' && !this.unlockListener) {
        this.unlockListener = () => {
          this.unlockListener = null;
          this.attemptAudioPlay();
        };
        window.addEventListener('pointerdown', this.unlockListener, { once: true });
      }
    });
  }

  public setLocalStream(stream: MediaStream) {
    const senders = this.pc.getSenders();
    for (const track of stream.getAudioTracks()) {
      const existing = senders.find(s => s.track?.id === track.id);
      if (!existing) {
        this.pc.addTrack(track, stream);
      }
    }
  }

  public async createOffer(): Promise<void> {
    const offer = await this.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: false
    });
    const tunedOffer = { type: offer.type, sdp: tuneOpusSdp(offer.sdp) };
    await this.pc.setLocalDescription(tunedOffer);
    this.callbacks.onSignal({ type: 'offer', sdp: tunedOffer.sdp });
  }

  public async handleOffer(sdp: string): Promise<void> {
    await this.pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp }));
    await this.flushCandidates();
    const answer = await this.pc.createAnswer();
    const tunedAnswer = { type: answer.type, sdp: tuneOpusSdp(answer.sdp) };
    await this.pc.setLocalDescription(tunedAnswer);
    this.callbacks.onSignal({ type: 'answer', sdp: tunedAnswer.sdp });
  }

  public async handleAnswer(sdp: string): Promise<void> {
    await this.pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp }));
    await this.flushCandidates();
  }

  private async flushCandidates(): Promise<void> {
    while (this.pendingCandidates.length > 0) {
      const cand = this.pendingCandidates.shift();
      if (cand) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {}
      }
    }
  }

  public async handleCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc.remoteDescription) {
      this.pendingCandidates.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Safe drop if candidate arrives after close
    }
  }

  public destroy() {
    this.isDestroyed = true;
    this.pendingCandidates = [];
    if (this.unlockListener && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.unlockListener);
      this.unlockListener = null;
    }
    if (this.audioMeter) {
      this.audioMeter.stop();
      this.audioMeter = null;
    }
    if (this.audioElement) {
      try {
        this.audioElement.srcObject = null;
        this.audioElement.remove();
      } catch {}
      this.audioElement = null;
    }
    try {
      this.pc.close();
    } catch {}
  }
}
