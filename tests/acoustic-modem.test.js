// Automated Verification for WAYLINE Experimental Acoustic Modem & Framing
import assert from 'node:assert';

console.log('[TEST] Starting Experimental Acoustic Modem framing & CRC verification...');

// CRC-16 CCITT (0x1021) Algorithm
function calculateCrc16(data) {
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

// Encode Frame
function encodeTestFrame(frameType, packetId, payloadText, senderId = 554433, sessionId = 42) {
  const encoder = new TextEncoder();
  const payloadBytes = encoder.encode(payloadText);

  const typeCode = frameType === 'DATA' ? 1 : frameType === 'ACK' ? 2 : frameType === 'BEACON' ? 3 : 4;
  const buffer = new Uint8Array(15 + payloadBytes.length + 2);

  buffer[0] = 1; // Version
  buffer[1] = (sessionId >> 8) & 0xFF;
  buffer[2] = sessionId & 0xFF;
  buffer[3] = typeCode;

  buffer[4] = (packetId >> 24) & 0xFF;
  buffer[5] = (packetId >> 16) & 0xFF;
  buffer[6] = (packetId >> 8) & 0xFF;
  buffer[7] = packetId & 0xFF;

  buffer[8] = (senderId >> 24) & 0xFF;
  buffer[9] = (senderId >> 16) & 0xFF;
  buffer[10] = (senderId >> 8) & 0xFF;
  buffer[11] = senderId & 0xFF;

  buffer[12] = 0; // Seq
  buffer[13] = 1; // Total Seqs
  buffer[14] = payloadBytes.length;
  buffer.set(payloadBytes, 15);

  const crc = calculateCrc16(buffer.subarray(0, 15 + payloadBytes.length));
  buffer[15 + payloadBytes.length] = (crc >> 8) & 0xFF;
  buffer[16 + payloadBytes.length] = crc & 0xFF;

  return buffer;
}

// Decode Frame
function decodeTestFrame(buffer) {
  if (buffer.length < 17) return null;
  const version = buffer[0];
  if (version !== 1) return null;

  const sessionId = (buffer[1] << 8) | buffer[2];
  const typeCode = buffer[3];
  const frameType = typeCode === 1 ? 'DATA' : typeCode === 2 ? 'ACK' : typeCode === 3 ? 'BEACON' : 'RELAY';

  const packetId = ((buffer[4] << 24) | (buffer[5] << 16) | (buffer[6] << 8) | buffer[7]) >>> 0;
  const senderId = ((buffer[8] << 24) | (buffer[9] << 16) | (buffer[10] << 8) | buffer[11]) >>> 0;
  const seq = buffer[12];
  const totalSeqs = buffer[13];
  const payloadLen = buffer[14];

  if (buffer.length !== 15 + payloadLen + 2) return null;

  const payload = buffer.slice(15, 15 + payloadLen);
  const expectedCrc = (buffer[15 + payloadLen] << 8) | buffer[16 + payloadLen];
  const actualCrc = calculateCrc16(buffer.subarray(0, 15 + payloadLen));

  if (expectedCrc !== actualCrc) {
    return { error: 'CRC_MISMATCH', expectedCrc, actualCrc };
  }

  const decoder = new TextDecoder();
  const text = decoder.decode(payload);

  return { version, sessionId, frameType, packetId, senderId, seq, totalSeqs, text, crc: actualCrc };
}

// 1. Test Frame Encoding & Decoding Round-Trip
const originalText = 'WAYLINE_ACOUSTIC_P2P_01';
const testPacketId = 887766;
const rawEncoded = encodeTestFrame('DATA', testPacketId, originalText);
assert.ok(rawEncoded.length >= 17, 'Encoded buffer must meet minimum frame length');

const decoded = decodeTestFrame(rawEncoded);
assert.strictEqual(decoded.version, 1);
assert.strictEqual(decoded.frameType, 'DATA');
assert.strictEqual(decoded.packetId, testPacketId);
assert.strictEqual(decoded.text, originalText);
assert.ok(decoded.crc > 0, 'Valid CRC must be positive integer');
console.log('✓ Bit-level frame encoding and decoding round-trip verified');

// 2. Test CRC Integrity on Corrupted Frame
const corrupted = new Uint8Array(rawEncoded);
// Flip a single bit in the payload
corrupted[16] ^= 0x01;
const corruptResult = decodeTestFrame(corrupted);
assert.ok(corruptResult.error === 'CRC_MISMATCH', 'Corrupted bit must trigger CRC_MISMATCH rejection');
console.log('✓ CRC-16 corrupted frame rejection verified');

// 3. Test Truncated Frame Handling
const truncated = rawEncoded.slice(0, 12);
const truncResult = decodeTestFrame(truncated);
assert.strictEqual(truncResult, null, 'Truncated frame must return null safely without throwing');
console.log('✓ Truncated frame safe handling verified');

// 4. Test Acoustic ACK Packet Matching
const ackFrame = encodeTestFrame('ACK', testPacketId, `ACK:${testPacketId}`, 998877);
const decodedAck = decodeTestFrame(ackFrame);
assert.strictEqual(decodedAck.frameType, 'ACK');
assert.strictEqual(decodedAck.packetId, testPacketId, 'ACK packet ID must match target packet ID');
console.log('✓ Acoustic ACK packet matching and session verification verified');

// 5. Test Discovery Beacon Frame
const beaconFrame = encodeTestFrame('BEACON', 12345, 'BEACON:554433');
const decodedBeacon = decodeTestFrame(beaconFrame);
assert.strictEqual(decodedBeacon.frameType, 'BEACON');
console.log('✓ Acoustic discovery beacon framing verified');

// 6. Test Multi-Device Relay Hop Frame
const relayFrame = encodeTestFrame('RELAY', 991122, 'FORWARD_HOP_2');
const decodedRelay = decodeTestFrame(relayFrame);
assert.strictEqual(decodedRelay.frameType, 'RELAY');
assert.strictEqual(decodedRelay.text, 'FORWARD_HOP_2');
console.log('✓ Multi-hop acoustic relay frame verification verified');

// 7. Real Synthesized 2-FSK Audio Waveform -> Goertzel & Symbol-Clock Demodulation
function goertzelDb(samples, sampleRate, targetFreq) {
  const n = samples.length;
  const omega = (2 * Math.PI * targetFreq) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0, q1 = 0, q2 = 0;
  const denom = n - 1 || 1;
  for (let i = 0; i < n; i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    q0 = coeff * q1 - q2 + samples[i] * win;
    q2 = q1;
    q1 = q0;
  }
  const power = q1 * q1 + q2 * q2 - q1 * q2 * coeff;
  return 10 * Math.log10(Math.max(1e-12, power / (n * n * 0.25)));
}

const sampleRate = 48000;
const symMs = 45;
const markFreq = 2000;
const spaceFreq = 1500;
const sfdFreq = 2300;
const efdFreq = 2600;
const pilotFreq = 1750;

// Encode a message that exercises consecutive 0s and 1s (0x00, 0xFF bytes inside header/packetId)
const audioFrame = encodeTestFrame('DATA', 0x00FF00FF, 'SOS_ACOUSTIC_OK', 123456);
const bits = [];
for (let i = 0; i < audioFrame.length; i++) {
  for (let b = 7; b >= 0; b--) bits.push((audioFrame[i] >> b) & 1);
}

const segments = [
  { freq: pilotFreq, ms: 140 },
  { freq: sfdFreq, ms: 90 },
  ...bits.map((b) => ({ freq: b === 1 ? markFreq : spaceFreq, ms: symMs })),
  { freq: efdFreq, ms: 90 }
];
const totalSamples = segments.reduce((acc, s) => acc + Math.round((s.ms / 1000) * sampleRate), 0);
const pcm = new Float32Array(totalSamples);
let cursor = 0;
let phase = 0;
for (const seg of segments) {
  const count = Math.round((seg.ms / 1000) * sampleRate);
  const inc = (2 * Math.PI * seg.freq) / sampleRate;
  for (let i = 0; i < count; i++) {
    // Include realistic mild ambient noise
    const noise = (Math.sin(cursor * 0.13) + Math.cos(cursor * 0.07)) * 0.02;
    pcm[cursor++] = 0.45 * Math.sin(phase) + noise;
    phase += inc;
  }
}

// Simulate 8ms receiver poll loop with SFD falling-edge clock lock + Goertzel centered window
const winSize = Math.round(sampleRate * 0.018);
const stepSamples = Math.round(sampleRate * 0.008);
let rxState = 'SEARCHING_PREAMBLE';
let rxBits = [];
let bitClockSample = 0;
let nextBitIdx = 0;
let expectedBits = null;
let decodedAudioResult = null;

for (let pos = winSize; pos < pcm.length; pos += stepSamples) {
  const win = pcm.subarray(pos - winSize, pos);
  const mDb = goertzelDb(win, sampleRate, markFreq);
  const sDb = goertzelDb(win, sampleRate, spaceFreq);
  const sfdDb = goertzelDb(win, sampleRate, sfdFreq);
  const noiseAvg = (goertzelDb(win, sampleRate, 950) + goertzelDb(win, sampleRate, 3100)) / 2;

  if (rxState === 'SEARCHING_PREAMBLE') {
    if (sfdDb - noiseAvg > 7 && sfdDb > mDb + 3 && sfdDb > sDb + 3) {
      rxState = 'SFD_ACTIVE';
    }
  } else if (rxState === 'SFD_ACTIVE') {
    if ((mDb > sfdDb + 2 || sDb > sfdDb + 2) && Math.max(mDb, sDb) - noiseAvg > 7) {
      rxState = 'READING_BITS';
      bitClockSample = pos;
      nextBitIdx = 0;
    }
  } else if (rxState === 'READING_BITS') {
    const targetSample = bitClockSample + (nextBitIdx + 0.5) * (symMs / 1000) * sampleRate;
    if (pos >= targetSample) {
      rxBits.push(mDb >= sDb ? 1 : 0);
      nextBitIdx++;
      if (expectedBits === null && rxBits.length >= 15 * 8) {
        let len = 0;
        for (let b = 0; b < 8; b++) len = (len << 1) | rxBits[14 * 8 + b];
        expectedBits = (15 + len + 2) * 8;
      }
      if (expectedBits !== null && rxBits.length >= expectedBits) {
        const outBytes = new Uint8Array(rxBits.length / 8);
        for (let i = 0; i < outBytes.length; i++) {
          let v = 0;
          for (let b = 0; b < 8; b++) v = (v << 1) | rxBits[i * 8 + b];
          outBytes[i] = v;
        }
        decodedAudioResult = decodeTestFrame(outBytes);
        break;
      }
    }
  }
}

assert(decodedAudioResult && !decodedAudioResult.error, 'Synthesized 2-FSK PCM waveform must decode cleanly without CRC error');
assert.strictEqual(decodedAudioResult.packetId, 0x00FF00FF, 'Consecutive 0x00 and 0xFF bit runs must survive intact');
assert.strictEqual(decodedAudioResult.text, 'SOS_ACOUSTIC_OK');
console.log('✓ End-to-end 48kHz 2-FSK Goertzel DSP + symbol-clock recovery verified');

console.log('[TEST] All Acoustic Modem unit tests PASSED successfully!\n');
