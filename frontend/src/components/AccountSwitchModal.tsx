import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Mail, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { api } from '../lib/api';
import { getOrCreateDeviceKeyState } from '../lib/indexedDb';
import type { DemoUserSummary, UserProfile } from '../types';

interface Props {
  accounts: DemoUserSummary[];
  currentUser: UserProfile | null;
  onClose: () => void;
  onAuthenticated: (user: UserProfile) => Promise<void>;
}

export const AccountSwitchModal: React.FC<Props> = ({
  accounts,
  currentUser,
  onClose,
  onAuthenticated,
}) => {
  const [step, setStep] = useState<'EMAIL' | 'OTP'>('EMAIL');
  const [email, setEmail] = useState(accounts.find((a) => a.id !== currentUser?.id)?.email || 'babu.udhaar.band@gmail.com');
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [countdown, setCountdown] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [inboxPreview, setInboxPreview] = useState<any>(null);
  const [deliveryMode, setDeliveryMode] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (countdown <= 0 && resendCooldown <= 0) return;
    const t = setInterval(() => {
      setCountdown((c) => Math.max(0, c - 1));
      setResendCooldown((r) => Math.max(0, r - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [countdown, resendCooldown]);

  const sendOtp = async (targetEmail: string) => {
    setError('');
    setBusy(true);
    try {
      const res = await api.requestOtp({ email: targetEmail.trim().toLowerCase(), purpose: 'LOGIN' });
      setDeliveryMode(res.delivery_mode);
      setInboxPreview(res.inbox_preview || null);
      setCountdown(res.expires_in_seconds || 180);
      setResendCooldown(25);
      setDigits(['', '', '', '', '', '']);
      setStep('OTP');
      setTimeout(() => inputRefs.current[0]?.focus(), 80);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDigitChange = (idx: number, val: string) => {
    const clean = val.replace(/\D/g, '');
    if (!clean) {
      const next = [...digits];
      next[idx] = '';
      setDigits(next);
      return;
    }
    if (clean.length > 1) {
      const next = [...digits];
      clean
        .slice(0, 6)
        .split('')
        .forEach((ch, i) => {
          if (idx + i < 6) next[idx + i] = ch;
        });
      setDigits(next);
      inputRefs.current[Math.min(5, idx + clean.length)]?.focus();
      return;
    }
    const next = [...digits];
    next[idx] = clean;
    setDigits(next);
    if (idx < 5) inputRefs.current[idx + 1]?.focus();
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const otp = digits.join('');
    if (otp.length !== 6) {
      setError('Enter the complete 6-digit verification code.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const matched = accounts.find((a) => a.email.toLowerCase() === email.trim().toLowerCase());
      const devState = await getOrCreateDeviceKeyState(matched?.mobile || email.trim().toLowerCase());
      const res = await api.verifyEmailOtpLogin({
        email: email.trim().toLowerCase(),
        otp,
        device_fingerprint: devState.deviceFingerprint,
        public_key_spki: devState.publicKeySpki,
        device_name: 'PocketUPI PWA',
        is_rooted: false,
      });
      await onAuthenticated(res.user);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const formatTime = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Email OTP Authentication
            </span>
            <h2 className="text-lg font-extrabold text-slate-900">Sign In / Switch Account</h2>
          </div>
          <button onClick={onClose} className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {step === 'EMAIL' ? (
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">Registered Email ID</label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@gmail.com"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm font-medium text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-slate-500">Registered Accounts</div>
              <div className="space-y-1.5">
                {accounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => setEmail(acc.email)}
                    className={`flex w-full items-center justify-between rounded-2xl border px-3 py-2 text-left text-xs transition ${
                      email.toLowerCase() === acc.email.toLowerCase()
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-bold">{acc.full_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{acc.email}</div>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                      {acc.role}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={busy || !email.includes('@')}
              onClick={() => sendOtp(email)}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? 'Dispatching OTP...' : 'Send 6-Digit Email OTP'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <form onSubmit={verifyOtp} className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  Sent to <strong className="text-slate-900">{email}</strong>
                </span>
                <span className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700">
                  <Clock className="h-3.5 w-3.5" /> {formatTime(countdown)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStep('EMAIL')}
                className="mt-1 text-[11px] font-semibold text-emerald-700 hover:underline"
              >
                Change email address
              </button>
            </div>

            {/* Simulated Mail Inbox Notification Card (only shown when SMTP isn't configured) */}
            {deliveryMode === 'SIMULATED_INBOX' && inboxPreview && (
              <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold text-sky-900">
                    <Mail className="h-3.5 w-3.5 text-sky-600" /> Mail Inbox Preview
                  </span>
                  <button
                    type="button"
                    onClick={() => setDigits(String(inboxPreview.otp).split(''))}
                    className="rounded-lg bg-sky-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-sky-700"
                  >
                    Auto-fill {inboxPreview.otp}
                  </button>
                </div>
                <div className="mt-1 text-[11px] text-sky-800">
                  <div>
                    <strong>From:</strong> {inboxPreview.from}
                  </div>
                  <div>
                    <strong>Subject:</strong> {inboxPreview.subject}
                  </div>
                </div>
              </div>
            )}

            {/* 6-Box OTP Input */}
            <div>
              <label className="mb-2 block text-center text-xs font-semibold text-slate-700">
                Enter 6-Digit Verification Code
              </label>
              <div className="flex justify-center gap-2">
                {digits.map((d, i) => (
                  <input
                    key={i}
                    ref={(el) => {
                      inputRefs.current[i] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={d}
                    onChange={(e) => handleDigitChange(i, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(i, e)}
                    className="h-12 w-10 rounded-xl border border-slate-300 bg-slate-50 text-center font-mono text-lg font-extrabold text-slate-900 outline-none focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-500/20"
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                disabled={resendCooldown > 0 || busy}
                onClick={() => sendOtp(email)}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 disabled:text-slate-400"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
              </button>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Max 3 attempts
              </span>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {busy ? 'Verifying OTP...' : 'Verify & Switch Account'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
