import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Bluetooth, CheckCircle2, Lock, QrCode, Send, ShieldCheck, Store, Volume2, WifiOff } from 'lucide-react';
import {
  canonicalOfflineMessage,
  encodeCompactBearerQr,
  playGpaySuccessSound,
  sha256Hex,
  signCanonicalMessage,
  speakSoundbox,
} from '../lib/crypto';
import { getOrCreateDeviceKeyState, saveDeviceKeyState, saveOfflineVoucher } from '../lib/indexedDb';
import { COPY, type Lang } from '../lib/i18n';
import type { DemoUserSummary, OfflineVoucherRecord, UserProfile, WalletSummary } from '../types';
import { OfflineCartoonGuide } from './OfflineCartoonGuide';
import { OfflineChain } from './Upgrades';

interface Props {
  user: UserProfile;
  wallet: WalletSummary;
  demoUsers: DemoUserSummary[];
  lang: Lang;
  pendingVouchers: OfflineVoucherRecord[];
  bluetoothOn?: boolean;
  peerBluetoothOn?: boolean;
  askBluetooth?: () => void;
  onToggleBluetooth?: () => void;
  onComplete: () => Promise<void>;
  onOpenQrHandshake: (initialTab?: 'PAY' | 'COLLECT') => void;
}

export const OfflineModeView: React.FC<Props> = ({
  user,
  wallet,
  demoUsers,
  lang,
  pendingVouchers,
  bluetoothOn = false,
  peerBluetoothOn = false,
  askBluetooth,
  onToggleBluetooth,
  onComplete,
  onOpenQrHandshake,
}) => {
  const bothBtOn = bluetoothOn && peerBluetoothOn;
  const t = COPY[lang];
  const [offlineTab, setOfflineTab] = useState<'PAY' | 'RECEIVE'>('PAY');
  const [payMethod, setPayMethod] = useState<'UPI_OR_PHONE' | 'QR_NO_ID'>('UPI_OR_PHONE');
  const [payeeUpi, setPayeeUpi] = useState(
    user.vpa === 'chintu@pocketbank' ? 'babu.mart@pocketupi' : 'chintu@pocketbank'
  );
  const [amount, setAmount] = useState('120');
  const [password, setPassword] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [paidReceipt, setPaidReceipt] = useState<{ voucher: OfflineVoucherRecord; qrStr: string } | null>(null);

  const localOfflineSpent = pendingVouchers
    .filter((v) => v.mode === 'OFFLINE_QR' && !v.synced)
    .reduce((acc, v) => acc + v.amount, 0);
  const pocketRemaining = Math.max(0, wallet.balances.offline_vault_balance - localOfflineSpent);

  const nearbyContacts = demoUsers.filter((u) => u.id !== user.id);
  const peerUser = nearbyContacts[0];
  const peerVpa = peerUser?.vpa || (user.vpa === 'chintu@pocketbank' ? 'babu.mart@pocketupi' : 'chintu@pocketbank');
  const peerName = peerUser?.full_name || (user.vpa === 'chintu@pocketbank' ? 'Babu Bhaiya Mart' : 'Chaiwala Chintu');

  const handleOfflinePay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!bluetoothOn) {
      setError('Turn ON Bluetooth first — Bluetooth is the local network used for offline payments.');
      askBluetooth?.();
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }

    let resolvedVpa = 'ANY_BEARER';
    let payeeName = 'Any Receiver (Scan to Claim)';

    if (payMethod === 'UPI_OR_PHONE') {
      const rawTarget = payeeUpi.trim();
      const matchedByMobile = demoUsers.find((u) => u.mobile === rawTarget);
      resolvedVpa = matchedByMobile
        ? matchedByMobile.vpa
        : /^\d{10}$/.test(rawTarget)
          ? `${rawTarget}@pocketupi`
          : rawTarget.toLowerCase();

      if (!resolvedVpa.includes('@')) {
        setError('Enter a valid UPI ID (e.g. babu.mart@pocketupi) or 10-digit mobile number.');
        return;
      }
      const matched = demoUsers.find((u) => u.vpa.toLowerCase() === resolvedVpa || u.mobile === rawTarget);
      payeeName = matched?.full_name || resolvedVpa.split('@')[0];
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
    const nonce = crypto.randomUUID().slice(0, 12);
    const createdAt = new Date().toISOString();
    const txRef = `PKT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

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
      note: note || (payMethod === 'QR_NO_ID' ? 'Open Bearer Offline QR' : 'Offline Pocket Pay'),
      created_offline_at: createdAt,
      synced: false,
    };

    devState.counter = nextCounter;
    devState.lastLedgerHash = payloadHash;
    await saveDeviceKeyState(devState);
    await saveOfflineVoucher(voucher);

    const compactQr = encodeCompactBearerQr({
      tx_ref: txRef,
      payer_vpa: user.vpa,
      payee_vpa: resolvedVpa,
      amount: amt,
      counter: nextCounter,
      nonce,
      created_offline_at: createdAt,
      prev_hash: prevHash,
      signature_b64: signatureB64,
      public_key_spki: devState.publicKeySpki,
    });

    playGpaySuccessSound();
    setTimeout(() => {
      speakSoundbox(
        payMethod === 'QR_NO_ID'
          ? `Payment QR ready for rupees ${amt}. Ask receiver to scan.`
          : `Paid rupees ${amt} to ${payeeName}`
      );
    }, 350);

    setPaidReceipt({ voucher, qrStr: compactQr });
    setPassword('');
    await onComplete();
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Offline Pocket-Only Hero Card */}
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

      {/* Bluetooth Offline Network Bar */}
      <div
        className={`flex items-center justify-between gap-2 rounded-2xl border p-3 shadow-xs ${
          bothBtOn
            ? 'border-blue-200 bg-blue-50/80 text-blue-950'
            : bluetoothOn
              ? 'border-sky-200 bg-sky-50/80 text-sky-950'
              : 'border-amber-200 bg-amber-50/80 text-amber-950'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              bothBtOn
                ? 'bg-[#1A73E8] text-white'
                : bluetoothOn
                  ? 'bg-sky-600 text-white'
                  : 'bg-amber-200 text-amber-900'
            }`}
          >
            <Bluetooth className="h-4 w-4" />
          </div>
          <div>
            {bothBtOn ? (
              <>
                <div className="text-xs font-extrabold text-blue-950">Connected with {peerVpa}</div>
                <div className="text-[10px] font-medium text-blue-800">
                  Bluetooth Mesh Active ({peerName}) • Max Offline Pocket: ₹2,000
                </div>
              </>
            ) : bluetoothOn ? (
              <>
                <div className="text-xs font-extrabold text-sky-950">Bluetooth ON — Waiting for {peerName}</div>
                <div className="text-[10px] font-medium text-sky-800">
                  Turn on {peerName}&apos;s Bluetooth ({peerVpa}) to pair • Max Pocket: ₹2,000
                </div>
              </>
            ) : (
              <>
                <div className="text-xs font-extrabold text-amber-950">Bluetooth is OFF</div>
                <div className="text-[10px] font-medium text-amber-800">
                  Turn ON Bluetooth to pay or receive offline (Max Pocket: ₹2,000)
                </div>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => (onToggleBluetooth ? onToggleBluetooth() : askBluetooth?.())}
          className={`shrink-0 rounded-xl px-3 py-1.5 text-[11px] font-extrabold shadow-xs transition ${
            bothBtOn
              ? 'border border-blue-300 bg-white text-blue-800 hover:bg-blue-100'
              : bluetoothOn
                ? 'border border-sky-300 bg-white text-sky-800 hover:bg-sky-100'
                : 'bg-[#1A73E8] text-white hover:bg-blue-700'
          }`}
        >
          {bluetoothOn ? 'BT ON ✓' : 'Turn ON'}
        </button>
      </div>

      {/* Clear Pay vs Receive Tabs in Offline Mode */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs">
        <button
          type="button"
          onClick={() => {
            setOfflineTab('PAY');
            setError('');
          }}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold transition ${
            offlineTab === 'PAY' ? 'bg-[#1A73E8] text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Send className="h-3.5 w-3.5" /> Pay (Generate QR / UPI)
        </button>
        <button
          type="button"
          onClick={() => {
            setOfflineTab('RECEIVE');
            setError('');
          }}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold transition ${
            offlineTab === 'RECEIVE' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <QrCode className="h-3.5 w-3.5" /> Receive (QR Scanner)
        </button>
      </div>

      {offlineTab === 'RECEIVE' ? (
        <div className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900">Receive Offline Payment</h3>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
              {bothBtOn ? `Connected: ${peerVpa}` : bluetoothOn ? 'BT ON (Waiting for peer)' : 'BT Required'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Scan the sender&apos;s Payment QR using your camera or paste their QR payload. The payment is held in{' '}
            <strong>Standby</strong> and settles automatically to your bank when both devices go Online.
          </p>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] font-semibold text-emerald-950">
            Be worry free — the sender can&apos;t cancel the payment at any cost, so your money is safe.
            <div className="mt-1 text-[10px] font-medium text-emerald-800">
              Waiting for network from both sender &amp; receiver to credit bank account.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenQrHandshake('COLLECT')}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-800"
          >
            <QrCode className="h-4 w-4" /> Open QR Scanner to Receive
          </button>
        </div>
      ) : paidReceipt ? (
        <div className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-5 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#1A73E8] text-white shadow-md">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <div className="tabular-nums text-3xl font-extrabold text-slate-900">
            ₹{paidReceipt.voucher.amount.toLocaleString('en-IN')}
          </div>
          <div className="text-xs font-semibold text-slate-700">
            {paidReceipt.voucher.payee_vpa === 'ANY_BEARER' ? (
              <span className="text-emerald-700">
                Ask {peerName} ({peerVpa}) to scan this QR on their phone!
              </span>
            ) : (
              <>
                Paid to <strong>{paidReceipt.voucher.payee_name}</strong> ({paidReceipt.voucher.payee_vpa})
              </>
            )}
          </div>

          <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <QRCodeSVG value={paidReceipt.qrStr} size={220} level="L" />
          </div>

          <div className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
            Status: <strong>Standby (Sent via Bluetooth • Awaiting internet to settle to bank)</strong> — Deducted from local pocket!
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

          <div className="mt-2 rounded-2xl border border-emerald-300 bg-gradient-to-r from-emerald-50 to-teal-50 p-3 text-left shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-600 text-white">
                  <Store className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[11px] font-extrabold text-emerald-950">Receiver Protection Guarantee</div>
                  <div className="text-[10px] text-emerald-700">Signed #{paidReceipt.voucher.offline_counter} • Irreversible</div>
                </div>
              </div>
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                ₹{paidReceipt.voucher.amount}
              </span>
            </div>
            <div className="mt-2 rounded-xl bg-white/85 px-2.5 py-1.5 text-[10px] font-semibold text-slate-700">
              Be worry free — the sender can&apos;t cancel the payment at any cost, so your money is safe.
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={handleOfflinePay} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900">Offline Pay Options</h3>
            <button
              type="button"
              onClick={() => onOpenQrHandshake('COLLECT')}
              className="inline-flex items-center gap-1 rounded-xl bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-800 hover:bg-teal-100"
            >
              <QrCode className="h-3.5 w-3.5" /> Scanner / Receive
            </button>
          </div>

          {/* 2 Clear Options: UPI/Number OR Generate QR without UPI ID */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setPayMethod('UPI_OR_PHONE');
                setError('');
              }}
              className={`rounded-xl py-2 font-bold transition ${
                payMethod === 'UPI_OR_PHONE' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'
              }`}
            >
              1. UPI ID / Number
            </button>
            <button
              type="button"
              onClick={() => {
                setPayMethod('QR_NO_ID');
                setError('');
              }}
              className={`rounded-xl py-2 font-bold transition ${
                payMethod === 'QR_NO_ID' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              2. Generate Pay QR
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</div>
          )}

          {payMethod === 'UPI_OR_PHONE' ? (
            <>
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
            </>
          ) : (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] text-emerald-900">
              <strong>No UPI ID needed!</strong> Enter the amount &amp; PIN <code>1112</code> to generate a signed Payment QR.{' '}
              <strong>{peerName}</strong> ({peerVpa}) can scan it on their phone to claim the money!
            </div>
          )}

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

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1A73E8] py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700"
          >
            {payMethod === 'QR_NO_ID' ? (
              <>
                <QrCode className="h-4 w-4" /> Generate ₹{amount || 0} Payment QR
              </>
            ) : (
              <>
                <Send className="h-4 w-4" /> Pay ₹{amount || 0} Offline
              </>
            )}
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[10px] font-medium text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Signed by device ECDSA key • Zero internet used
          </div>
        </form>
      )}

      <OfflineChain user={user} />

      <div>
        <div className="mb-2 px-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
          {t.howWorksHeading}
        </div>
        <OfflineCartoonGuide />
      </div>
    </div>
  );
};
