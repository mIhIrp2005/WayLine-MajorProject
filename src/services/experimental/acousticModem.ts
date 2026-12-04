// WAYLINE Experimental Acoustic Modem Engine
// Implements audible 2-FSK acoustic transceiver over standard Web Audio API
import { transport } from '../transport';
import { WaylinePacket } from '../../types';

export interface AcousticFrame {
  version: number;
  sessionId: number;
  frameType: 'DATA' | 'ACK' | 'BEACON' | 'RELAY';
  packetId: number;
  senderId: number;
  seq: number;
  totalSeqs: number;
  payload: Uint8Array;
  crc16: number;
}

export interface ModemDiagnostics {
  txPackets: number;
  rxPackets: number;
  corruptedFrames: number;
  ackSuccessCount: number;
  ackFailureCount: number;
  lastRoundTripMs: number | null;
  ambientNoiseDb: number;
  peakSignalDb: number;
  currentCarrierFreq: number | null;
}

export type ModemState = 'IDLE' | 'TRANSMITTING' | 'LISTENING' | 'RECEIVING_FRAME' | 'WAITING_ACK';

export class AcousticModem {
  // Configurable Modulation Frequencies (Audible band chosen for ordinary phone transducers)
  public markFreq = 2000;      // Bit 1 (Hz)
  public spaceFreq = 1500;     // Bit 0 (Hz)
  public syncPilotFreq = 1750; // Pilot / Carrier detection (Hz)
  public sfdFreq = 2300;       // Start Frame Delimiter (Hz)
  public efdFreq = 2600;       // End Frame Delimiter (Hz)
  public symbolDurationMs = 45; // 45ms per bit symbol (~22.2 baud)

  public state: ModemState = 'IDLE';
  public isListening = false;
  public autoAck = true;
  public loopbackEnabled = false; // Allow decoding own transmissions for 1-device speaker-to-mic self-test

  public diagnostics: ModemDiagnostics = {
    txPackets: 0,
    rxPackets: 0,
    corruptedFrames: 0,
    ackSuccessCount: 0,
    ackFailureCount: 0,
    lastRoundTripMs: null,
    ambientNoiseDb: -90,
    peakSignalDb: -90,
    currentCarrierFreq: null
  };

  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private mediaSource: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private pollTimer: any = null;

  // Receiver state machine (symbol-clock locked after SFD falling edge)
  private rxBuffer: number[] = [];
  private rxState: 'SEARCHING_PREAMBLE' | 'SFD_ACTIVE' | 'READING_BITS' = 'SEARCHING_PREAMBLE';
  private bitClockStartMs = 0;
  private nextBitIndex = 0;
  private expectedTotalBits: number | null = null;
  private sfdDetectedAtMs = 0;
  private rxMutedUntilMs = 0;

  // Acknowledgment wait registry
  private pendingAckPacketId: number | null = null;
  private ackTimer: any = null;
  private txStartTime = 0;

  // Event Listeners
  private onFrameCallbacks: Set<(frame: AcousticFrame, rawText: string) => void> = new Set();
  private onAckCallbacks: Set<(packetId: number, latencyMs: number) => void> = new Set();
  private onAckTimeoutCallbacks: Set<(packetId: number) => void> = new Set();
  private onBeaconCallbacks: Set<(senderId: number) => void> = new Set();
  private onDiagnosticCallbacks: Set<() => void> = new Set();
  private onErrorCallbacks: Set<(msg: string) => void> = new Set();

  constructor(public localNodeIdNum: number = Math.floor(100000 + Math.random() * 899999)) {}

  // --- Subscriptions ---
  public onFrame(cb: (frame: AcousticFrame, rawText: string) => void): () => void {
    this.onFrameCallbacks.add(cb);
    return () => this.onFrameCallbacks.delete(cb);
  }

  public onAck(cb: (packetId: number, latencyMs: number) => void): () => void {
    this.onAckCallbacks.add(cb);
    return () => this.onAckCallbacks.delete(cb);
  }

  public onAckTimeout(cb: (packetId: number) => void): () => void {
    this.onAckTimeoutCallbacks.add(cb);
    return () => this.onAckTimeoutCallbacks.delete(cb);
  }

  public onBeacon(cb: (senderId: number) => void): () => void {
    this.onBeaconCallbacks.add(cb);
    return () => this.onBeaconCallbacks.delete(cb);
  }

  public onDiagnostics(cb: () => void): () => void {
    this.onDiagnosticCallbacks.add(cb);
    return () => this.onDiagnosticCallbacks.delete(cb);
  }

  public onError(cb: (msg: string) => void): () => void {
    this.onErrorCallbacks.add(cb);
    return () => this.onErrorCallbacks.delete(cb);
  }

  private notifyDiagnostics() {
    this.onDiagnosticCallbacks.forEach(cb => cb());
  }

  // --- CRC-16 CCITT Calculation ---
  public static calculateCrc16(data: Uint8Array): number {
    let crc = 0xFFFF;
    for (let i = 0; i < data.length; i++) {
      crc ^= (data[i] << 8);
      for (let j = 0; j < 8; j++) {
        if ((crc & 0x8000) !== 0) {
          crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
        } else {
          crc = (crc << 1) & 0xFFFF;
        }
      }
    }
    return crc;
  }

  // --- Binary Serialization & Framing ---
  public encodeFrame(
    frameType: AcousticFrame['frameType'],
    packetId: number,
    payloadText: string,
    sessionId = 42
  ): Uint8Array {
    const encoder = new TextEncoder();
    const payloadBytes = encoder.encode(payloadText).slice(0, 48); // Bound test packet length

    const typeCode = frameType === 'DATA' ? 1 : frameType === 'ACK' ? 2 : frameType === 'BEACON' ? 3 : 4;
    const buffer = new Uint8Array(15 + payloadBytes.length + 2);

    // Byte 0: Version
    buffer[0] = 1;
    // Bytes 1-2: Session ID
    buffer[1] = (sessionId >> 8) & 0xFF;
    buffer[2] = sessionId & 0xFF;
    // Byte 3: Frame Type
    buffer[3] = typeCode;
    // Bytes 4-7: Packet ID (uint32)
    buffer[4] = (packetId >> 24) & 0xFF;
    buffer[5] = (packetId >> 16) & 0xFF;
    buffer[6] = (packetId >> 8) & 0xFF;
    buffer[7] = packetId & 0xFF;
    // Bytes 8-11: Sender ID (uint32)
    buffer[8] = (this.localNodeIdNum >> 24) & 0xFF;
    buffer[9] = (this.localNodeIdNum >> 16) & 0xFF;
    buffer[10] = (this.localNodeIdNum >> 8) & 0xFF;
    buffer[11] = this.localNodeIdNum & 0xFF;
    // Byte 12: Seq (0)
    buffer[12] = 0;
    // Byte 13: Total Seqs (1)
    buffer[13] = 1;
    // Byte 14: Payload Length
    buffer[14] = payloadBytes.length;
    // Bytes 15..15+N: Payload
    buffer.set(payloadBytes, 15);

    // Calculate CRC16 over preceding bytes
    const crc = AcousticModem.calculateCrc16(buffer.subarray(0, 15 + payloadBytes.length));
    buffer[15 + payloadBytes.length] = (crc >> 8) & 0xFF;
    buffer[16 + payloadBytes.length] = crc & 0xFF;

    return buffer;
  }

  public decodeFrame(buffer: Uint8Array): AcousticFrame | null {
    if (buffer.length < 17) return null;
    const version = buffer[0];
    if (version !== 1) return null;

    const sessionId = (buffer[1] << 8) | buffer[2];
    const typeCode = buffer[3];
    const frameType: AcousticFrame['frameType'] = 
      typeCode === 1 ? 'DATA' : typeCode === 2 ? 'ACK' : typeCode === 3 ? 'BEACON' : 'RELAY';

    const packetId = ((buffer[4] << 24) | (buffer[5] << 16) | (buffer[6] << 8) | buffer[7]) >>> 0;
    const senderId = ((buffer[8] << 24) | (buffer[9] << 16) | (buffer[10] << 8) | buffer[11]) >>> 0;
    const seq = buffer[12];
    const totalSeqs = buffer[13];
    const payloadLen = buffer[14];

    if (buffer.length !== 15 + payloadLen + 2) return null;

    // Check CRC16
    const payload = buffer.slice(15, 15 + payloadLen);
    const expectedCrc = (buffer[15 + payloadLen] << 8) | buffer[16 + payloadLen];
    const actualCrc = AcousticModem.calculateCrc16(buffer.subarray(0, 15 + payloadLen));

    if (expectedCrc !== actualCrc) {
      this.diagnostics.corruptedFrames++;
      this.notifyDiagnostics();
      return null;
    }

    return {
      version,
      sessionId,
      frameType,
      packetId,
      senderId,
      seq,
      totalSeqs,
      payload,
      crc16: actualCrc
    };
  }

  /**
   * Hann-windowed Goertzel tone power detector (returns normalized power in dB).
   * Immune to FFT bin quantization across 44.1kHz / 48kHz hardware and avoids symbol smear.
   */
  public static goertzelDb(samples: Float32Array, sampleRate: number, targetFreq: number): number {
    const n = samples.length;
    if (n < 16) return -100;

    const omega = (2 * Math.PI * targetFreq) / sampleRate;
    const coeff = 2 * Math.cos(omega);
    let q0 = 0;
    let q1 = 0;
    let q2 = 0;
    const denom = n - 1 || 1;

    for (let i = 0; i < n; i++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
      q0 = coeff * q1 - q2 + samples[i] * win;
      q2 = q1;
      q1 = q0;
    }

    const power = q1 * q1 + q2 * q2 - q1 * q2 * coeff;
    const normalized = Math.max(1e-12, power / (n * n * 0.25));
    return 10 * Math.log10(normalized);
  }

  // --- AudioContext Initialization ---
  private async getOrCreateAudioContext(): Promise<AudioContext> {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
    }
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  // --- Transmitter: Audible 2-FSK Audio Synthesis ---
  public async transmitPacket(
    payloadText: string,
    frameType: AcousticFrame['frameType'] = 'DATA',
    packetId?: number
  ): Promise<number> {
    const pId = packetId || Math.floor(100000 + Math.random() * 899999);
    const frameBytes = this.encodeFrame(frameType, pId, payloadText);

    // Convert bytes to bit array (MSB first)
    const bits: number[] = [];
    for (let i = 0; i < frameBytes.length; i++) {
      for (let b = 7; b >= 0; b--) {
        bits.push((frameBytes[i] >> b) & 1);
      }
    }

    const ctx = await this.getOrCreateAudioContext();
    this.state = 'TRANSMITTING';
    this.txStartTime = Date.now();
    this.notifyDiagnostics();

    // Sequence:
    // 1. Pilot tone (140ms at 1750 Hz)
    // 2. Start Frame Delimiter (2x symbol duration, min 90ms at 2300 Hz)
    // 3. Data Bits (symbolDurationMs per bit: 1 -> 2000 Hz, 0 -> 1500 Hz)
    // 4. End Frame Delimiter (90ms at 2600 Hz)
    const now = ctx.currentTime + 0.04;
    let scheduledTime = now;

    const scheduleTone = (freq: number, durationSec: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, scheduledTime);
      gain.gain.setValueAtTime(0.0001, scheduledTime);
      gain.gain.linearRampToValueAtTime(0.45, scheduledTime + 0.004);
      gain.gain.setValueAtTime(0.45, Math.max(scheduledTime + 0.004, scheduledTime + durationSec - 0.004));
      gain.gain.linearRampToValueAtTime(0.0001, scheduledTime + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(scheduledTime);
      osc.stop(scheduledTime + durationSec);
      scheduledTime += durationSec;
    };

    const symSec = this.symbolDurationMs / 1000;
    const sfdSec = Math.max(0.09, symSec * 2);

    // 1. Pilot
    scheduleTone(this.syncPilotFreq, 0.14);
    // 2. SFD (falling edge marks exact start of bit 0)
    scheduleTone(this.sfdFreq, sfdSec);
    // 3. Data bits
    for (const bit of bits) {
      scheduleTone(bit === 1 ? this.markFreq : this.spaceFreq, symSec);
    }
    // 4. EFD
    scheduleTone(this.efdFreq, 0.09);

    const totalDurationMs = Math.round((scheduledTime - now) * 1000);
    if (!this.loopbackEnabled) {
      this.rxMutedUntilMs = Date.now() + totalDurationMs + 90;
    }

    this.diagnostics.txPackets++;
    this.notifyDiagnostics();

    // Await playback completion
    await new Promise(r => setTimeout(r, totalDurationMs + 50));

    if (frameType === 'DATA') {
      this.state = 'WAITING_ACK';
      this.pendingAckPacketId = pId;
      // Scale ACK wait dynamically: 17-byte ACK frame tx time + 4500ms margin
      const ackWaitMs = Math.max(8500, Math.round(17 * 8 * this.symbolDurationMs + 5000));
      clearTimeout(this.ackTimer);
      this.ackTimer = setTimeout(() => {
        if (this.pendingAckPacketId === pId) {
          this.diagnostics.ackFailureCount++;
          this.pendingAckPacketId = null;
          this.state = this.isListening ? 'LISTENING' : 'IDLE';
          this.onAckTimeoutCallbacks.forEach(cb => cb(pId));
          this.notifyDiagnostics();
        }
      }, ackWaitMs);
      this.notifyDiagnostics();
    } else {
      this.state = this.isListening ? 'LISTENING' : 'IDLE';
      this.notifyDiagnostics();
    }

    return pId;
  }

  // --- Transmit Acoustic ACK ---
  public async transmitAck(targetPacketId: number): Promise<void> {
    await this.transmitPacket('', 'ACK', targetPacketId);
  }

  // --- Transmit Discovery Beacon ---
  public async transmitBeacon(): Promise<void> {
    await this.transmitPacket(`B:${this.localNodeIdNum}`, 'BEACON');
  }

  // --- Receiver: Real-Time Microphone Capture & Goertzel Tone Discriminator ---
  public async startListening(): Promise<boolean> {
    if (this.isListening) return true;

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            sampleRate: { ideal: 48000 },
            channelCount: { ideal: 1 },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      this.mediaStream = stream;
      const ctx = await this.getOrCreateAudioContext();
      this.mediaSource = ctx.createMediaStreamSource(stream);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024; // ~21ms window at 48kHz: clean center-of-symbol sampling
      analyser.smoothingTimeConstant = 0;
      this.mediaSource.connect(analyser);

      this.analyser = analyser;
      this.isListening = true;
      this.state = 'LISTENING';
      this.resetRxState();

      this.startReceiverLoop();
      this.notifyDiagnostics();
      return true;
    } catch (err: any) {
      this.onErrorCallbacks.forEach(cb => cb(`Microphone error: ${err.message}`));
      return false;
    }
  }

  public stopListening(): void {
    this.isListening = false;
    this.state = 'IDLE';
    clearInterval(this.pollTimer);
    this.pollTimer = null;

    if (this.mediaSource) {
      try { this.mediaSource.disconnect(); } catch {}
      this.mediaSource = null;
    }
    this.analyser = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(t => t.stop());
      this.mediaStream = null;
    }

    if (this.audioCtx && this.audioCtx.state === 'running') {
      try { this.audioCtx.suspend(); } catch {}
    }
    this.notifyDiagnostics();
  }

  private resetRxState() {
    this.rxState = 'SEARCHING_PREAMBLE';
    this.rxBuffer = [];
    this.nextBitIndex = 0;
    this.expectedTotalBits = null;
  }

  private startReceiverLoop() {
    if (!this.analyser || !this.audioCtx) return;

    const analyser = this.analyser;
    const sampleRate = this.audioCtx.sampleRate;
    const windowSize = Math.min(analyser.fftSize, Math.max(256, Math.round(sampleRate * 0.018)));
    const fullTimeBuf = new Float32Array(analyser.fftSize);

    // Poll every 8ms for crisp SFD edge detection & centered symbol sampling
    this.pollTimer = setInterval(() => {
      if (!this.isListening) return;

      // Mute RX bit detection during non-loopback self-transmission so speaker output doesn't jam RX
      if (!this.loopbackEnabled && (this.state === 'TRANSMITTING' || Date.now() < this.rxMutedUntilMs)) {
        if (this.rxState !== 'SEARCHING_PREAMBLE') this.resetRxState();
        return;
      }

      analyser.getFloatTimeDomainData(fullTimeBuf);
      // Use latest windowSize samples for minimum latency
      const samples = fullTimeBuf.subarray(fullTimeBuf.length - windowSize);

      const markDb = AcousticModem.goertzelDb(samples, sampleRate, this.markFreq);
      const spaceDb = AcousticModem.goertzelDb(samples, sampleRate, this.spaceFreq);
      const sfdDb = AcousticModem.goertzelDb(samples, sampleRate, this.sfdFreq);
      const efdDb = AcousticModem.goertzelDb(samples, sampleRate, this.efdFreq);
      const pilotDb = AcousticModem.goertzelDb(samples, sampleRate, this.syncPilotFreq);
      // Reference out-of-band noise bins (950 Hz & 3100 Hz)
      const noiseLow = AcousticModem.goertzelDb(samples, sampleRate, 950);
      const noiseHigh = AcousticModem.goertzelDb(samples, sampleRate, 3100);
      const avgNoise = (noiseLow + noiseHigh) / 2;

      this.diagnostics.ambientNoiseDb = Math.round(avgNoise);

      const nowMs = performance.now();
      const MIN_SNR_DB = 7;

      if (this.rxState === 'SEARCHING_PREAMBLE') {
        if (sfdDb - avgNoise > MIN_SNR_DB && sfdDb > markDb + 3 && sfdDb > spaceDb + 3) {
          this.rxState = 'SFD_ACTIVE';
          this.sfdDetectedAtMs = nowMs;
          this.diagnostics.peakSignalDb = Math.round(sfdDb);
          this.diagnostics.currentCarrierFreq = this.sfdFreq;
          this.notifyDiagnostics();
        } else if (pilotDb - avgNoise > MIN_SNR_DB && pilotDb > markDb && pilotDb > spaceDb) {
          this.diagnostics.currentCarrierFreq = this.syncPilotFreq;
        } else {
          this.diagnostics.currentCarrierFreq = null;
        }
        return;
      }

      if (this.rxState === 'SFD_ACTIVE') {
        const dataDominant = (markDb > sfdDb + 2 || spaceDb > sfdDb + 2) && Math.max(markDb, spaceDb) - avgNoise > MIN_SNR_DB;
        const sfdDropped = sfdDb < markDb || sfdDb < spaceDb || sfdDb - avgNoise <= MIN_SNR_DB;
        if (dataDominant || (sfdDropped && nowMs - this.sfdDetectedAtMs >= this.symbolDurationMs * 0.8)) {
          // Exact falling edge of SFD -> anchor bit-0 symbol clock!
          this.rxState = 'READING_BITS';
          this.rxBuffer = [];
          this.bitClockStartMs = nowMs;
          this.nextBitIndex = 0;
          this.expectedTotalBits = null;
          this.state = 'RECEIVING_FRAME';
          this.notifyDiagnostics();
        } else if (nowMs - this.sfdDetectedAtMs > this.symbolDurationMs * 5) {
          // False alarm SFD pulse
          this.resetRxState();
        }
        return;
      }

      // READING_BITS: sample strictly at center of each symbol slot: t0 + (k + 0.5) * symbolDurationMs
      if (this.rxState === 'READING_BITS') {
        const symMs = this.symbolDurationMs;
        const nextSampleTime = this.bitClockStartMs + (this.nextBitIndex + 0.5) * symMs;

        // Timeout guard against stray noise keeping receiver stuck
        if (nowMs - this.bitClockStartMs > (17 + 48 + 4) * 8 * symMs + 1000) {
          this.resetRxState();
          this.state = 'LISTENING';
          this.notifyDiagnostics();
          return;
        }

        if (nowMs >= nextSampleTime) {
          // Check EFD once minimum 17 bytes have arrived
          if (this.rxBuffer.length >= 17 * 8 && efdDb - avgNoise > MIN_SNR_DB && efdDb > markDb + 2 && efdDb > spaceDb + 2) {
            this.finishFrameReception();
            return;
          }

          const bit = markDb >= spaceDb ? 1 : 0;
          const peakTone = Math.max(markDb, spaceDb);
          this.diagnostics.currentCarrierFreq = bit === 1 ? this.markFreq : this.spaceFreq;
          this.diagnostics.peakSignalDb = Math.round(peakTone);
          this.rxBuffer.push(bit);
          this.nextBitIndex++;

          // Read header byte 14 (bits 112..119) -> payloadLen, to compute exact frame length!
          if (this.expectedTotalBits === null && this.rxBuffer.length >= 15 * 8) {
            let payloadLen = 0;
            for (let b = 0; b < 8; b++) {
              payloadLen = (payloadLen << 1) | this.rxBuffer[14 * 8 + b];
            }
            if (payloadLen <= 48) {
              this.expectedTotalBits = (15 + payloadLen + 2) * 8;
            } else {
              // Invalid length header -> abort bad sync early
              this.diagnostics.corruptedFrames++;
              this.resetRxState();
              this.state = 'LISTENING';
              this.notifyDiagnostics();
              return;
            }
          }

          if (this.expectedTotalBits !== null && this.rxBuffer.length >= this.expectedTotalBits) {
            this.finishFrameReception();
          }
        }
      }
    }, 8);
  }

  private finishFrameReception() {
    const bits = this.rxBuffer;
    this.resetRxState();
    this.state = this.pendingAckPacketId ? 'WAITING_ACK' : 'LISTENING';

    // Convert raw bit buffer to byte array
    const byteCount = Math.floor(bits.length / 8);
    if (byteCount < 17) {
      return;
    }

    const frameBytes = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      let byteVal = 0;
      for (let b = 0; b < 8; b++) {
        byteVal = (byteVal << 1) | bits[i * 8 + b];
      }
      frameBytes[i] = byteVal;
    }

    const frame = this.decodeFrame(frameBytes);
    if (!frame) return;

    // Ignore own packets unless single-device loopback self-test is enabled
    if (frame.senderId === this.localNodeIdNum && !this.loopbackEnabled) return;

    this.diagnostics.rxPackets++;
    const decoder = new TextDecoder();
    const rawText = decoder.decode(frame.payload);

    if (frame.frameType === 'ACK') {
      const ackTargetId = frame.packetId;
      if (this.pendingAckPacketId === ackTargetId) {
        clearTimeout(this.ackTimer);
        const latency = Date.now() - this.txStartTime;
        this.diagnostics.ackSuccessCount++;
        this.diagnostics.lastRoundTripMs = latency;
        this.pendingAckPacketId = null;
        this.state = this.isListening ? 'LISTENING' : 'IDLE';
        this.onAckCallbacks.forEach(cb => cb(ackTargetId, latency));
        this.notifyDiagnostics();
      }
    } else if (frame.frameType === 'BEACON') {
      this.onBeaconCallbacks.forEach(cb => cb(frame.senderId));
    } else {
      // Normal DATA / RELAY frame received
      this.onFrameCallbacks.forEach(cb => cb(frame, rawText));

      // Ingest into unified transport pipeline if the payload contains a WaylinePacket
      try {
        if (rawText.trim().startsWith('{') && rawText.includes('"type"')) {
          const parsed = JSON.parse(rawText);
          if (parsed && parsed.id && parsed.type) {
            transport.processReceivedPacket(parsed as WaylinePacket);
          }
        }
      } catch {
        // Not a structured JSON packet; remains in acoustic lab frame log
      }

      // Automatic acoustic ACK response if enabled
      if (this.autoAck) {
        setTimeout(() => {
          this.transmitAck(frame.packetId);
        }, 120);
      }
    }
    this.notifyDiagnostics();
  }

  public destroy(): void {
    this.stopListening();
    clearTimeout(this.ackTimer);
    this.onFrameCallbacks.clear();
    this.onAckCallbacks.clear();
    this.onAckTimeoutCallbacks.clear();
    this.onBeaconCallbacks.clear();
    this.onDiagnosticCallbacks.clear();
    this.onErrorCallbacks.clear();
  }
}
