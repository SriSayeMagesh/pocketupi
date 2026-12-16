import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, ShieldCheck, Volume2, VolumeX } from 'lucide-react';

interface StepItem {
  badge: string;
  title: string;
  speech: string;
  summary: string;
  realTech: string;
  scene: 'ESCROW' | 'SIGN' | 'VERIFY' | 'SETTLE';
}

const STEPS: StepItem[] = [
  {
    badge: 'STEP 1 • RBI ESCROW LOCK',
    title: 'Pre-Locked Digital Cash Inside Your Phone',
    speech:
      'Hi! I am Aarav. Before you lose network, your bank locks up to ₹2,000 in an RBI Escrow Pool and puts a signed token inside your phone chip!',
    summary:
      'Just like keeping ₹500 cash in your pocket before entering a tunnel, your bank sets aside money in a regulated RBI Escrow account and stores a hardware-protected spending limit on your device.',
    realTech: 'Real RBI Tech: UPI Lite / RBI Offline Payment Framework (Hardware Keystore / TEE).',
    scene: 'ESCROW',
  },
  {
    badge: 'STEP 2 • PRIVATE KEY & SERIAL COUNTER',
    title: 'PIN 1112 Stamps a Tamper-Proof Digital Seal',
    speech:
      'When you enter PIN 1112 offline, your private key stamps an unforgeable signature with serial counter #1, #2 and a SHA-256 hash!',
    summary:
      'Your secret private key never leaves your phone. Every offline payment gets a unique monotonic counter (#1, #2) chained to the previous receipt—making copy-paste double spending impossible.',
    realTech: 'Real Crypto Tech: ECDSA P-256 Digital Signature + Monotonic Counter + SHA-256 Hash Chain.',
    scene: 'SIGN',
  },
  {
    badge: 'STEP 3 • ZERO-INTERNET PUBLIC KEY CHECK',
    title: 'Shopkeeper Verifies Offline & Hears the Chime',
    speech:
      'No internet? No problem! The shopkeeper checks your digital seal with your public key in 0.1 seconds—the same math DigiLocker uses!',
    summary:
      'The merchant phone does not need to call any bank. It verifies your signature locally using your public key. If anyone alters even ₹1 in the receipt, the cryptographic check fails instantly.',
    realTech: 'Real DPI Tech: Asymmetric Public-Key Verification (same pattern as Aadhaar XML & DigiLocker).',
    scene: 'VERIFY',
  },
  {
    badge: 'STEP 4 • NPCI AUTO-SYNC & SETTLEMENT',
    title: 'When Signal Returns, Money Settles From Escrow',
    speech:
      'The moment 4G returns, NPCI verifies your serial counter to block cheats and moves real money from Escrow into the shopkeeper bank!',
    summary:
      'Either phone uploads the signed receipts when online. The NPCI Switch verifies the sequence number and hash chain, rejects replays, and triggers real bank settlement from the RBI Escrow Pool.',
    realTech: 'Real Banking Tech: Idempotent Switch Clearing + Deferred RBI Interbank Net Settlement.',
    scene: 'SETTLE',
  },
];

const AnimatedCharacter: React.FC<{ isTalking: boolean; scene: StepItem['scene'] }> = ({ isTalking, scene }) => {
  const accent =
    scene === 'ESCROW'
      ? '#059669'
      : scene === 'SIGN'
        ? '#1A73E8'
        : scene === 'VERIFY'
          ? '#0D9488'
          : '#7C3AED';

  return (
    <svg viewBox="0 0 110 128" className="h-28 w-24 shrink-0 overflow-visible">
      {/* Ground shadow */}
      <ellipse cx="44" cy="121" rx="26" ry="5" fill="#CBD5E1" opacity="0.6" />

      <g className="animate-buddy-float">
        {/* Torso / Smart FinTech Jacket */}
        <path d="M22 114 C22 86, 66 86, 66 114 Z" fill={accent} />
        <path d="M36 92 L44 106 L52 92 Z" fill="#FFFFFF" />
        {/* ID Badge */}
        <rect x="48" y="99" width="11" height="8" rx="2" fill="#FDE68A" />

        {/* Waving/Pointing Right Arm */}
        <g className="animate-buddy-wave">
          <path d="M62 94 Q78 80 86 64" stroke="#FDBA74" strokeWidth="7" strokeLinecap="round" fill="none" />
          <circle cx="87" cy="62" r="5" fill="#FDBA74" />
        </g>

        {/* Left Arm */}
        <path d="M26 95 Q15 102 18 110" stroke="#FDBA74" strokeWidth="6.5" strokeLinecap="round" fill="none" />

        {/* Neck & Head */}
        <rect x="38" y="72" width="12" height="12" rx="4" fill="#FDBA74" />
        <circle cx="44" cy="48" r="24" fill="#FED7AA" />

        {/* Hair */}
        <path d="M20 44 C20 22, 68 20, 68 44 C62 33, 28 33, 20 44 Z" fill="#1E293B" />

        {/* Smart Glasses */}
        <rect x="27" y="40" width="14" height="10" rx="3" fill="#FFFFFF" fillOpacity="0.4" stroke="#0F172A" strokeWidth="2" />
        <rect x="47" y="40" width="14" height="10" rx="3" fill="#FFFFFF" fillOpacity="0.4" stroke="#0F172A" strokeWidth="2" />
        <line x1="41" y1="45" x2="47" y2="45" stroke="#0F172A" strokeWidth="2" />

        {/* Blinking Eyes */}
        <g className="animate-buddy-blink">
          <circle cx="34" cy="45" r="2.3" fill="#0F172A" />
          <circle cx="54" cy="45" r="2.3" fill="#0F172A" />
        </g>

        {/* Cheeks */}
        <circle cx="28" cy="54" r="3" fill="#FB7185" opacity="0.35" />
        <circle cx="60" cy="54" r="3" fill="#FB7185" opacity="0.35" />

        {/* Animated Talking Mouth */}
        {isTalking ? (
          <ellipse cx="44" cy="60" rx="4.5" ry="3.6" fill="#991B1B" className="animate-buddy-talk" />
        ) : (
          <path d="M38 59 Q44 64 50 59" stroke="#9A3412" strokeWidth="2.3" strokeLinecap="round" fill="none" />
        )}
      </g>
    </svg>
  );
};

const SceneDiagram: React.FC<{ scene: StepItem['scene'] }> = ({ scene }) => {
  if (scene === 'ESCROW') {
    return (
      <svg viewBox="0 0 240 82" className="h-20 w-full">
        <rect x="6" y="14" width="64" height="54" rx="10" fill="#ECFDF5" stroke="#059669" strokeWidth="2" />
        <text x="38" y="36" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#065F46">BANK</text>
        <text x="38" y="51" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#047857">RBI Escrow</text>

        <line x1="74" y1="41" x2="152" y2="41" stroke="#94A3B8" strokeWidth="2" strokeDasharray="4 3" />
        <g className="animate-packet">
          <circle cx="88" cy="41" r="10" fill="#10B981" />
          <text x="88" y="44" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#FFFFFF">₹</text>
        </g>

        <rect x="158" y="10" width="76" height="62" rx="12" fill="#064E3B" />
        <text x="196" y="33" textAnchor="middle" fontSize="8.5" fill="#A7F3D0">POCKET CHIP</text>
        <text x="196" y="51" textAnchor="middle" fontSize="13" fontWeight="bold" fill="#FFFFFF">₹2,000</text>
        <text x="196" y="64" textAnchor="middle" fontSize="7.5" fill="#6EE7B7">Signed Limit</text>
      </svg>
    );
  }
  if (scene === 'SIGN') {
    return (
      <svg viewBox="0 0 240 82" className="h-20 w-full">
        <rect x="8" y="14" width="76" height="54" rx="10" fill="#EFF6FF" stroke="#1D4ED8" strokeWidth="2" />
        <text x="46" y="35" textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#1E40AF">PRIVATE KEY</text>
        <text x="46" y="52" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#2563EB">PIN: 1112</text>

        <line x1="88" y1="41" x2="146" y2="41" stroke="#93C5FD" strokeWidth="2" />
        <g className="animate-packet">
          <rect x="92" y="32" width="18" height="18" rx="4" fill="#1A73E8" />
          <text x="101" y="44" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#FFFFFF">#1</text>
        </g>

        <rect x="150" y="10" width="84" height="62" rx="12" fill="#FFFBEB" stroke="#D97706" strokeWidth="2" />
        <text x="192" y="30" textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#92400E">ECDSA VOUCHER</text>
        <text x="192" y="47" textAnchor="middle" fontSize="11" fontWeight="bold" fill="#0F172A">₹120 • #1</text>
        <text x="192" y="61" textAnchor="middle" fontSize="7.5" fontFamily="monospace" fill="#B45309">SHA256: 8f3a...</text>
      </svg>
    );
  }
  if (scene === 'VERIFY') {
    return (
      <svg viewBox="0 0 240 82" className="h-20 w-full">
        <rect x="8" y="14" width="66" height="54" rx="10" fill="#F0FDFA" stroke="#0D9488" strokeWidth="2" />
        <text x="41" y="36" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0F766E">QR / NFC</text>
        <text x="41" y="52" textAnchor="middle" fontSize="8.5" fill="#115E59">No Internet</text>

        <line x1="78" y1="41" x2="138" y2="41" stroke="#99F6E4" strokeWidth="2" strokeDasharray="3 3" />
        <g className="animate-packet">
          <circle cx="88" cy="41" r="8" fill="#0D9488" />
          <text x="88" y="44" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#FFFFFF">✓</text>
        </g>

        <rect x="142" y="10" width="92" height="62" rx="12" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
        <text x="188" y="30" textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#0F172A">KIRANA PHONE</text>
        <text x="188" y="47" textAnchor="middle" fontSize="10.5" fontWeight="bold" fill="#059669">Public Key OK ✓</text>
        <text x="188" y="62" textAnchor="middle" fontSize="8.5" fill="#1A73E8">🔔 Chime Played!</text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 240 82" className="h-20 w-full">
      <rect x="6" y="14" width="62" height="54" rx="10" fill="#F5F3FF" stroke="#7C3AED" strokeWidth="2" />
      <text x="37" y="36" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#5B21B6">4G BACK</text>
      <text x="37" y="52" textAnchor="middle" fontSize="8.5" fill="#6D28D9">Auto-Sync</text>

      <line x1="72" y1="41" x2="148" y2="41" stroke="#DDD6FE" strokeWidth="2" />
      <g className="animate-packet">
        <circle cx="86" cy="41" r="8" fill="#7C3AED" />
        <text x="86" y="44" textAnchor="middle" fontSize="8" fontWeight="bold" fill="#FFFFFF">↑</text>
      </g>

      <rect x="152" y="10" width="82" height="62" rx="12" fill="#1E1B4B" />
      <text x="193" y="30" textAnchor="middle" fontSize="8.5" fill="#C4B5FD">NPCI → BANK</text>
      <text x="193" y="47" textAnchor="middle" fontSize="11" fontWeight="bold" fill="#34D399">+₹120 Settled</text>
      <text x="193" y="61" textAnchor="middle" fontSize="7.5" fill="#A5B4FC">Replay Blocked ✓</text>
    </svg>
  );
};

export const OfflineCartoonGuide: React.FC = () => {
  const [idx, setIdx] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [voiceActive, setVoiceActive] = useState(false);

  const step = STEPS[idx];

  useEffect(() => {
    if (!autoPlay) return;
    const timer = setInterval(() => {
      setIdx((i) => (i + 1) % STEPS.length);
    }, 6500);
    return () => clearInterval(timer);
  }, [autoPlay]);

  const speakCurrentStep = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (voiceActive) {
      window.speechSynthesis.cancel();
      setVoiceActive(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(`${step.title}. ${step.speech}`);
    utter.lang = 'en-IN';
    utter.rate = 0.98;
    utter.onend = () => setVoiceActive(false);
    utter.onerror = () => setVoiceActive(false);
    setVoiceActive(true);
    window.speechSynthesis.speak(utter);
  };

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  return (
    <div id="cartoon-tech-guide" className="rounded-3xl border border-teal-200 bg-white p-4 shadow-sm">
      {/* Header Controls */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-[10px] font-extrabold text-teal-800">
          <ShieldCheck className="h-3 w-3 text-teal-600" /> {step.badge}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={speakCurrentStep}
            title="Hear Aarav explain"
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold ${
              voiceActive
                ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {voiceActive ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
            {voiceActive ? 'Mute' : 'Speak'}
          </button>
          <button
            type="button"
            onClick={() => setAutoPlay((p) => !p)}
            title={autoPlay ? 'Pause auto-play' : 'Play animation'}
            className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
          >
            {autoPlay ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoPlay(false);
              setIdx((i) => (i === 0 ? STEPS.length - 1 : i - 1));
            }}
            className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="font-mono text-[10px] font-bold text-slate-500">
            {idx + 1}/{STEPS.length}
          </span>
          <button
            type="button"
            onClick={() => {
              setAutoPlay(false);
              setIdx((i) => (i + 1) % STEPS.length);
            }}
            className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Animated Character + Speech Bubble */}
      <div className="flex items-center gap-2.5 rounded-2xl border border-slate-100 bg-gradient-to-br from-slate-50 to-emerald-50/40 p-2.5">
        <AnimatedCharacter isTalking={voiceActive || autoPlay} scene={step.scene} />
        <div className="relative flex-1 rounded-2xl border border-slate-200 bg-white p-2.5 text-[11px] leading-snug text-slate-700 shadow-2xs">
          <div className="mb-0.5 text-[10px] font-extrabold text-teal-700">Aarav • RBI Tech Guide</div>
          &ldquo;{step.speech}&rdquo;
        </div>
      </div>

      {/* Animated Tech Flow Diagram */}
      <div className="mt-2.5 rounded-2xl border border-slate-100 bg-slate-50/80 px-2 py-1.5">
        <SceneDiagram scene={step.scene} />
      </div>

      <h4 className="mt-2.5 text-xs font-extrabold text-slate-900">{step.title}</h4>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">{step.summary}</p>
      <div className="mt-2 rounded-xl bg-emerald-50 px-2.5 py-1.5 text-[10px] font-semibold text-emerald-800">
        {step.realTech}
      </div>

      {/* Step Indicator Dots */}
      <div className="mt-2.5 flex justify-center gap-1.5">
        {STEPS.map((_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => {
              setAutoPlay(false);
              setIdx(i);
            }}
            className={`h-1.5 rounded-full transition-all ${i === idx ? 'w-6 bg-teal-600' : 'w-1.5 bg-slate-300'}`}
          />
        ))}
      </div>
    </div>
  );
};
