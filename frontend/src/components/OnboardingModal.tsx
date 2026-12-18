import { PincodeLookup } from './Upgrades';
import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Fingerprint,
  KeyRound,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { getOrCreateDeviceKeyState } from '../lib/indexedDb';
import type { UserProfile } from '../types';

interface Props {
  onClose: () => void;
  onSuccess: (user: UserProfile) => void;
}

export const OnboardingModal: React.FC<Props> = ({ onClose, onSuccess }) => {
  const [step, setStep] = useState<'EMAIL_MOBILE' | 'EKYC' | 'CONSENT'>('EMAIL_MOBILE');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [inboxPreview, setInboxPreview] = useState<any>(null);
  const [deliveryMode, setDeliveryMode] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [pidSession, setPidSession] = useState('');
  const [fullName, setFullName] = useState('');
  const [aadhaarLast4, setAadhaarLast4] = useState('7742');
  const [pincode, setPincode] = useState('603110');
  const [pincodeInfo, setPincodeInfo] = useState<string>('');
  const [sponsorBank, setSponsorBank] = useState('HDFC');
  const [role, setRole] = useState<'consumer' | 'merchant'>('consumer');
  const [pin, setPin] = useState('1112');
  const [isRooted, setIsRooted] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [countdown]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.includes('@')) {
      setError('Enter a valid Email ID.');
      return;
    }
    if (mobile.trim().length < 10) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.requestOtp({
        email: email.trim().toLowerCase(),
        mobile: mobile.trim(),
        purpose: 'REGISTER',
      });
      setPidSession(res.pid_block_session);
      setDeliveryMode(res.delivery_mode);
      setInboxPreview(res.inbox_preview || null);
      setCountdown(res.expires_in_seconds || 180);
      setOtp('');
      setStep('EKYC');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!consentAccepted) {
      setError('RBI regulations require explicit Consent Artefact approval.');
      return;
    }
    setLoading(true);
    try {
      const devState = await getOrCreateDeviceKeyState(mobile.trim());
      const res = await api.register({
        mobile: mobile.trim(),
        email: email.trim().toLowerCase(),
        otp: otp.trim(),
        full_name: fullName.trim(),
        pin: pin.trim(),
        sponsor_bank: sponsorBank,
        role,
        aadhaar_last4: aadhaarLast4,
        tier: 'STANDARD',
        device_fingerprint: devState.deviceFingerprint,
        device_name: 'PocketUPI Mobile PWA',
        public_key_spki: devState.publicKeySpki,
        is_rooted: isRooted,
        consent_accepted: consentAccepted,
      });
      onSuccess(res.user);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              India Stack e-KYC Onboarding
            </span>
            <h2 className="text-lg font-extrabold text-slate-900">Create PocketUPI Identity</h2>
          </div>
          <button onClick={onClose} className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 flex items-center gap-2 text-xs">
          {['EMAIL_MOBILE', 'EKYC', 'CONSENT'].map((s, idx) => (
            <div
              key={s}
              className={`flex-1 rounded-full py-1.5 text-center font-semibold ${
                step === s ? 'bg-emerald-600 text-white shadow-xs' : 'bg-slate-100 text-slate-500'
              }`}
            >
              {idx + 1}. {s === 'EMAIL_MOBILE' ? 'Email & Mobile' : s === 'EKYC' ? 'OTP & e-KYC' : 'Consent'}
            </div>
          ))}
        </div>

        {error && (
          <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {step === 'EMAIL_MOBILE' && (
          <form onSubmit={handleRequestOtp} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Real Email ID</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. kavita.rao@gmail.com"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Mobile Number</label>
              <input
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="e.g. 9811223344"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
                required
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Generates a randomized 6-digit OTP (delivered via SMTP if configured, or Mail Inbox Preview).
            </p>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {loading ? 'Dispatching 6-Digit Email OTP...' : 'Send Verification OTP'}
            </button>
          </form>
        )}

        {step === 'EKYC' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
              <span>
                PID Session: <strong className="font-mono">{pidSession}</strong>
              </span>
              <span className="inline-flex items-center gap-1 font-mono font-bold">
                <Clock className="h-3 w-3" /> {fmt(countdown)}
              </span>
            </div>

            {deliveryMode === 'SIMULATED_INBOX' && inboxPreview && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 font-bold">
                    <Mail className="h-3.5 w-3.5" /> Inbox ({inboxPreview.to})
                  </span>
                  <button
                    type="button"
                    onClick={() => setOtp(inboxPreview.otp)}
                    className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white"
                  >
                    Fill {inboxPreview.otp}
                  </button>
                </div>
                <div className="mt-0.5 text-emerald-800">{inboxPreview.subject}</div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">6-Digit Email OTP</label>
                <input
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="6 digits"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-bold tracking-widest text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Aadhaar Last 4</label>
                <input
                  maxLength={4}
                  value={aadhaarLast4}
                  onChange={(e) => setAadhaarLast4(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Full Legal Name (e-KYC)</label>
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Kavita Rao"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>Village / Area PIN Code</span>
                <span className="text-[10px] font-bold text-[#1A73E8]">Live India Post API</span>
              </label>
              <div className="flex gap-2">
                <input
                  maxLength={6}
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit PIN"
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
                />
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      const info = await api.lookupPincode(pincode);
                      setPincodeInfo(`${info.PostOfficeName}, ${info.District}, ${info.State}`);
                    } catch (err: any) {
                      setPincodeInfo('');
                      setError(err.message);
                    }
                  }}
                  className="rounded-xl border border-blue-200 bg-blue-50 px-3 text-[11px] font-bold text-[#1A73E8]"
                >
                  Auto-Fill
                </button>
              </div>
              {pincodeInfo && (
                <div className="mt-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                  📍 {pincodeInfo}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Sponsor PSP Bank</label>
                <select
                  value={sponsorBank}
                  onChange={(e) => setSponsorBank(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
                >
                  <option value="HDFC">HDFC Bank</option>
                  <option value="SBI">SBI</option>
                  <option value="ICICI">ICICI Bank</option>
                  <option value="AXIS">Axis Bank</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Account Type</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'consumer' | 'merchant')}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
                >
                  <option value="consumer">Consumer</option>
                  <option value="merchant">Small Merchant</option>
                </select>
              </div>
            </div>
          <PincodeLookup />

            <button
              onClick={() => {
                if (otp.length !== 6) {
                  setError('Enter the 6-digit OTP sent to your email.');
                  return;
                }
                if (!fullName.trim()) {
                  setError('Enter your full name.');
                  return;
                }
                setError('');
                setStep('CONSENT');
              }}
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
            >
              Verify OTP & Proceed
            </button>
          </div>
        )}

        {step === 'CONSENT' && (
          <form onSubmit={handleRegister} className="space-y-3">
            <div>
              <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <KeyRound className="h-3.5 w-3.5 text-emerald-600" /> Set 4-Digit PocketUPI PIN
              </label>
              <input
                type="password"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm tracking-widest text-slate-900"
                required
              />
            </div>

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
              <div className="mb-1.5 flex items-center gap-1.5 font-bold text-emerald-800">
                <Fingerprint className="h-4 w-4" /> Account Aggregator / RBI Consent Artefact
              </div>
              <p className="text-[11px] leading-relaxed text-slate-700">
                I authorize <strong>PocketUPI (TPAP)</strong> and <strong>{sponsorBank} (PSP Bank)</strong> to bind my ECDSA device key,
                provision an offline stored-value vault (RBI cap ₹500/txn, ₹2,000 total), and maintain a hash-chained sync ledger.
              </p>
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-900">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="rounded accent-emerald-600"
                />
                Sign Consent Artefact via Email OTP ({otp})
              </label>
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="flex items-center gap-2 font-medium text-slate-700">
                {isRooted ? <ShieldAlert className="h-4 w-4 text-rose-500" /> : <ShieldCheck className="h-4 w-4 text-emerald-600" />}
                Simulate Rooted / Compromised Device
              </span>
              <input type="checkbox" checked={isRooted} onChange={(e) => setIsRooted(e.target.checked)} className="accent-rose-600" />
            </label>

            <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-[11px] text-slate-600">
              <Smartphone className="h-4 w-4 shrink-0 text-emerald-600" />
              Non-extractable ECDSA P-256 keypair will be stored in local secure storage.
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {loading ? 'Provisioning Mock Bank & Vault...' : 'Complete e-KYC & Create Wallet'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
