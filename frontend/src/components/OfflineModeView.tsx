import React, { useEffect, useRef, useState } from 'react';
import { addBlock } from '../lib/chain';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, Lock, QrCode, Send, ShieldCheck, Store, Volume2, WifiOff } from 'lucide-react';
import {
  canonicalOfflineMessage,
  playGpaySuccessSound,
  sha256Hex,
  signCanonicalMessage,
  speakSoundbox,
} from '../lib/crypto';
import { getOrCreateDeviceKeyState, saveDeviceKeyState, saveOfflineVoucher } from '../lib/indexedDb';
import { COPY, type Lang } from '../lib/i18n';
import type { DemoUserSummary, OfflineVoucherRecord, UserProfile, WalletSummary } from '../types';
import { MerchantSoundbox } from './Upgrades';
import { OfflineCartoonGuide } from './OfflineCartoonGuide';

interface Props {
  user: UserProfile;
  wallet: WalletSummary;
  demoUsers: DemoUserSummary[];
  lang: Lang;
  pendingVouchers: OfflineVoucherRecord[];
  onComplete: () => Promise<void>;
  onOpenQrHandshake: () => void;
  bluetoothOn: boolean;
  askBluetooth: () => void;
}

export const OfflineModeView: React.FC<Props> = ({
  user,
  wallet,
  demoUsers,
  lang,
  pendingVouchers,
  onComplete,
  onOpenQrHandshake,
  bluetoothOn,
  askBluetooth,
}) => {
  const formRef = useRef<HTMLFormElement>(null);
  const wantsPay = useRef(false);
  const confirmed = useRef(false);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (bluetoothOn && wantsPay.current) {
      wantsPay.current = false;
      formRef.current?.requestSubmit();
    }
  }, [bluetoothOn]);
  const t = COPY[lang];
  const [payeeUpi, setPayeeUpi] = useState('babu.mart@pocketupi');
  const [amount, setAmount] = useState('120');
  const [password, setPassword] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [paidReceipt, setPaidReceipt] = useState<{ voucher: OfflineVoucherRecord; qrJson: string } | null>(null);

  const localOfflineSpent = pendingVouchers
    .filter((v) => v.mode === 'OFFLINE_QR' && !v.synced)
    .reduce((acc, v) => acc + v.amount, 0);
  const pocketRemaining = Math.max(0, wallet.balances.offline_vault_balance - localOfflineSpent);

  const nearbyContacts = demoUsers.filter((u) => u.id !== user.id);

  const handleOfflinePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmed.current) {
      setError('');
      if (!(Number(amount) > 0)) return setError('Enter an amount above zero.');
      setConfirming(true);
      return;
    }
    if (!bluetoothOn) {
      wantsPay.current = true;
      askBluetooth();
      return;
    }
    confirmed.current = false;
    setConfirming(false);
    setError('');
    const amt = Number(amount);
    const rawTarget = payeeUpi.trim();
    const matchedByMobile = demoUsers.find((u) => u.mobile === rawTarget);
    const resolvedVpa = matchedByMobile
      ? matchedByMobile.vpa
      : /^\d{10}$/.test(rawTarget)
        ? `${rawTarget}@pocketupi`
        : rawTarget.toLowerCase();

    if (!resolvedVpa.includes('@')) {
      setError('Enter a valid UPI ID (e.g. babu.mart@pocketupi) or 10-digit mobile number.');
      return;
    }
    if (!amt || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    if (password.trim() !== '1112') {
      setError('Incorrect Offline PIN/Password. Use 1112.');
      return;
    }
    if (amt > wallet.limits.per_txn_limit) {
      setError(`Exceeds RBI offline per-txn limit of ₹${wallet.limits.per_txn_limit}.`);
      return;
    }
    if (amt > pocketRemaining) {
      setError(`Insufficient Pocket balance (Available: ₹${pocketRemaining.toFixed(2)}).`);
      return;
    }

    const devState = await getOrCreateDeviceKeyState(user.mobile);
    const nextCounter = devState.counter + 1;
    const prevHash = devState.lastLedgerHash || 'GENESIS';
    const nonce = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const txRef = `PKT-OFF-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const matched = demoUsers.find(
      (u) => u.vpa.toLowerCase() === resolvedVpa || u.mobile === rawTarget
    );
    const payeeName = matched?.full_name || resolvedVpa.split('@')[0];

    const canonicalMsg = canonicalOfflineMessage(
      prevHash,
      user.vpa,
      resolvedVpa,
      amt,
      nextCounter,
      nonce,
      createdAt
    );
    const payloadHash = await sha256Hex(canonicalMsg);
    const signatureB64 = await signCanonicalMessage(devState.privateKey, canonicalMsg);

    const voucher: OfflineVoucherRecord = {
      tx_ref: txRef,
      idempotency_key: `IDEM-${txRef}-${nonce.slice(0, 6)}`,
      user_id: user.id,
      payer_vpa: user.vpa,
      payee_vpa: resolvedVpa,
      payee_name: payeeName,
      amount: amt,
      mode: 'OFFLINE_QR',
      status: 'Recorded Offline',
      device_fingerprint: devState.deviceFingerprint,
      offline_counter: nextCounter,
      nonce,
      payload_hash: payloadHash,
      prev_hash: prevHash,
      signature_b64: signatureB64,
      public_key_spki: devState.publicKeySpki,
      note: note || 'Offline Pocket UPI Pay',
      created_offline_at: createdAt,
      synced: false,
    };

    devState.counter = nextCounter;
    devState.lastLedgerHash = payloadHash;
    await saveDeviceKeyState(devState);
    await saveOfflineVoucher(voucher);
    await addBlock('ISSUED', { tx_ref: voucher.tx_ref, payer_vpa: voucher.payer_vpa, payee_vpa: voucher.payee_vpa, amount: voucher.amount });

    playGpaySuccessSound();
    setTimeout(() => {
      speakSoundbox(`Paid rupees ${amt} to ${payeeName}`);
    }, 350);

    setPaidReceipt({
      voucher,
      qrJson: JSON.stringify({ type: 'POCKETUPI_OFFLINE_RECEIPT', ...voucher }),
    });
    setPassword('');
    await onComplete();
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Offline Pocket-Only Hero Card (Savings Bank intentionally hidden offline) */}
      <div className="rounded-[26px] bg-gradient-to-br from-[#0F766E] via-[#065F46] to-[#064E3B] p-5 text-white shadow-lg">
        <div className="flex items-center justify-between text-[11px] text-emerald-100">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <WifiOff className="h-3.5 w-3.5 text-amber-300" /> {t.offlineTitle}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold">
            <Lock className="h-3 w-3" /> RBI ESCROW LOCKED
          </span>
        </div>

        <div className="mt-3">
          <div className="text-[11px] text-emerald-100/80">{t.availablePocket}</div>
          <div className="tabular-nums mt-0.5 text-3xl font-extrabold tracking-tight">
            ₹{pocketRemaining.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-emerald-100/80">
            <span>Per-txn RBI Cap: ₹{wallet.limits.per_txn_limit}</span>
            <a href="#cartoon-tech-guide" className="font-bold text-amber-200 underline">
              How Offline Tech Works ↓
            </a>
          </div>
        </div>
      </div>

      {/* Paid Confirmation Screen (GPay Style + Chime) */}
      {paidReceipt ? (
        <div className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-5 text-center shadow-sm">
          <button type="button" onClick={() => setPaidReceipt(null)} className="block rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
            ← Back
          </button>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#1A73E8] text-white shadow-md">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div className="tabular-nums text-3xl font-extrabold text-slate-900">
            ₹{paidReceipt.voucher.amount.toLocaleString('en-IN')}
          </div>
          <div className="text-xs font-semibold text-slate-700">
            Paid to <strong>{paidReceipt.voucher.payee_name}</strong>
          </div>
          <div className="font-mono text-[11px] text-slate-500">{paidReceipt.voucher.payee_vpa}</div>

          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700">
            <Volume2 className="h-3.5 w-3.5" /> GPay Chime Played • Recorded Offline (#{paidReceipt.voucher.offline_counter})
          </div>

          <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-2.5">
            <QRCodeSVG value={paidReceipt.qrJson} size={250} />
          </div>
          <div className="text-[10px] text-slate-500">
            Ref: <span className="font-mono">{paidReceipt.voucher.tx_ref}</span> • Auto-settles when internet returns.
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => playGpaySuccessSound()}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <Volume2 className="h-3.5 w-3.5" /> Replay Sound
            </button>
            <button
              type="button"
              onClick={() => setPaidReceipt(null)}
              className="flex-1 rounded-xl bg-[#1A73E8] py-2 text-xs font-bold text-white"
            >
              Pay Again Offline
            </button>
          </div>

          {/* Two-Sided Live Merchant Soundbox Reaction */}
          <div className="mt-2 rounded-2xl border border-emerald-300 bg-gradient-to-r from-emerald-50 to-teal-50 p-3 text-left shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-600 text-white">
                  <Store className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[11px] font-extrabold text-emerald-950">
                    {paidReceipt.voucher.payee_name} Soundbox
                  </div>
                  <div className="text-[10px] text-emerald-700">ECDSA Signature Verified Offline ✓</div>
                </div>
              </div>
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                +₹{paidReceipt.voucher.amount}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between rounded-xl bg-white/80 px-2.5 py-1.5 text-[10px] text-slate-700">
              <span>🔊 &ldquo;Paid ₹{paidReceipt.voucher.amount} to {paidReceipt.voucher.payee_name}&rdquo;</span>
              <button
                type="button"
                onClick={() => speakSoundbox(`Rupees ${paidReceipt.voucher.amount} received by ${paidReceipt.voucher.payee_name}`)}
                className="font-bold text-emerald-700 underline"
              >
                Speak
              </button>
            </div>
          </div>
        </div>
      ) : (
        <form ref={formRef} onSubmit={handleOfflinePay} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900">{t.payViaUpiOffline}</h3>
            <button
              type="button"
              onClick={onOpenQrHandshake}
              className="inline-flex items-center gap-1 rounded-xl bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-800 hover:bg-teal-100"
            >
              <QrCode className="h-3.5 w-3.5" /> 2-Way QR
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</div>
          )}

          {/* Quick Nearby Contacts */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {nearbyContacts.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setPayeeUpi(c.vpa)}
                className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold ${
                  payeeUpi === c.vpa
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                {c.full_name.split(' ')[0]} ({c.vpa})
              </button>
            ))}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Recipient UPI ID or 10-Digit Mobile</label>
            <input
              value={payeeUpi}
              onChange={(e) => setPayeeUpi(e.target.value)}
              placeholder="e.g. babu.mart@pocketupi or 9876500001"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-emerald-600 focus:bg-white"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Amount (₹)</label>
              <input
                type="number"
                min="1"
                max={wallet.limits.per_txn_limit}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="tabular-nums w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-base font-extrabold text-slate-900 outline-none focus:border-emerald-600 focus:bg-white"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Password / PIN (1112)</label>
              <input
                type="password"
                maxLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="1112"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-base tracking-widest text-slate-900 outline-none focus:border-emerald-600 focus:bg-white"
                required
              />
            </div>
          </div>

          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note (optional)"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900"
          />

          {confirming ? (
            <div role="alertdialog" className="space-y-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-xs text-amber-950">
              <div className="text-sm font-extrabold">Check before you pay</div>
              <div>To: <b>{demoUsers.find((u) => u.vpa.toLowerCase() === payeeUpi.trim().toLowerCase())?.full_name || 'Unknown receiver'}</b> ({payeeUpi})</div>
              <div>Amount: <b>₹{amount}</b></div>
              <div className="font-semibold">Once paid, this cannot be taken back.</div>
              <div className="flex gap-2">
                <button type="button" onClick={() => { setConfirming(false); confirmed.current = false; }} className="flex-1 rounded-xl border border-amber-400 bg-white py-2 font-bold">Go back</button>
                <button type="button" onClick={() => { confirmed.current = true; formRef.current?.requestSubmit(); }} className="flex-1 rounded-xl bg-[#1A73E8] py-2 font-bold text-white">Yes, pay ₹{amount}</button>
              </div>
            </div>
          ) : (
            <>
              <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
                ⚠ Once paid, the money cannot be taken back. Check the receiver and the amount twice before you pay.
              </p>
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1A73E8] py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700"
          >
            <Send className="h-4 w-4" /> Pay ₹{amount || 0} Offline
          </button>
            </>
          )}

          <div className="flex items-center justify-center gap-1.5 text-[10px] font-medium text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Signed by device ECDSA key • Zero internet used
          </div>
        </form>
      )}

      {paidReceipt && (
        <MerchantSoundbox
          voucher={paidReceipt.voucher}
          vouchers={pendingVouchers}
          merchant={demoUsers.some((u) => u.role !== 'consumer' && u.vpa === paidReceipt.voucher.payee_vpa)}
        />
      )}

      {/* Cartoonic Real-Tech Guide right below the Pay Tab */}
      <div>
        <div className="mb-2 px-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
          {t.howWorksHeading}
        </div>
        <OfflineCartoonGuide />
      </div>
    </div>
  );
};
