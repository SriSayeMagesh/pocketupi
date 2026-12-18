/** Web Crypto API utilities matching backend ECDSA P-256 & SHA-256 hash-chaining. */

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function generateDeviceKeyPair(): Promise<{
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeySpki: string;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, // non-extractable private key!
    ['sign', 'verify']
  );
  const spki = await crypto.subtle.exportKey('spki', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicKeySpki: arrayBufferToBase64(spki),
  };
}

export function canonicalOfflineMessage(
  prevHash: string,
  payerVpa: string,
  payeeVpa: string,
  amount: number,
  counter: number,
  nonce: string,
  createdOfflineAt: string
): string {
  return `${prevHash}|${payerVpa}|${payeeVpa}|${amount.toFixed(2)}|${counter}|${nonce}|${createdOfflineAt}`;
}

export async function sha256Hex(message: string): Promise<string> {
  const encoded = new TextEncoder().encode(message);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function signCanonicalMessage(privateKey: CryptoKey, message: string): Promise<string> {
  const encoded = new TextEncoder().encode(message);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoded);
  return arrayBufferToBase64(sig);
}

export async function verifyOfflineSignature(
  publicKeySpkiB64: string,
  message: string,
  signatureB64: string
): Promise<boolean> {
  try {
    const pubKey = await crypto.subtle.importKey(
      'spki',
      base64ToArrayBuffer(publicKeySpkiB64),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const encoded = new TextEncoder().encode(message);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      base64ToArrayBuffer(signatureB64),
      encoded
    );
  } catch {
    return false;
  }
}

export const P256_SPKI_PREFIX = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE';

export function compressSpki(spkiB64: string): string {
  return spkiB64.startsWith(P256_SPKI_PREFIX) ? spkiB64.slice(P256_SPKI_PREFIX.length) : spkiB64;
}

export function decompressSpki(compactOrFull: string): string {
  return compactOrFull.startsWith(P256_SPKI_PREFIX) ? compactOrFull : `${P256_SPKI_PREFIX}${compactOrFull}`;
}

export function encodeCompactBearerQr(params: {
  tx_ref: string;
  payer_vpa: string;
  payee_vpa: string;
  amount: number;
  counter: number;
  nonce: string;
  created_offline_at: string;
  prev_hash: string;
  signature_b64: string;
  public_key_spki: string;
}): string {
  const pkShort = compressSpki(params.public_key_spki);
  return [
    'P2',
    params.tx_ref,
    params.payer_vpa,
    params.payee_vpa,
    params.amount.toFixed(2),
    String(params.counter),
    params.nonce,
    params.created_offline_at,
    params.prev_hash,
    params.signature_b64,
    pkShort,
  ].join('|');
}

export function speakSoundbox(text: string): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-IN';
      utter.rate = 0.98;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore if speech synthesis blocked by browser policy
    }
  }
}

/** Synthesize the signature crisp two-tone rising GPay payment chime offline via Web Audio API. */
export function playGpaySuccessSound(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [
      { freq: 1046.5, start: 0, dur: 0.14, gain: 0.18 }, // C6
      { freq: 1318.5, start: 0.09, dur: 0.28, gain: 0.22 }, // E6
      { freq: 1567.98, start: 0.18, dur: 0.42, gain: 0.16 }, // G6 shimmer
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      g.gain.setValueAtTime(0.001, now + n.start);
      g.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
    setTimeout(() => ctx.close().catch(() => {}), 800);
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}
