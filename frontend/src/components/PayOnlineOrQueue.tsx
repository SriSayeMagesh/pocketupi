import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, Globe, Info, Landmark, Send, ShieldCheck, WifiOff } from 'lucide-react';
import { api, type IfscDetails } from '../lib/api';
import { playGpaySuccessSound } from '../lib/crypto';
import { saveOfflineVoucher } from '../lib/indexedDb';
import type { DemoUserSummary, NetworkMode, OfflineVoucherRecord, UserProfile } from '../types';

interface Props {
  user: UserProfile;
  demoUsers: DemoUserSummary[];
  networkMode: NetworkMode;
  initialIdentifier?: string;
  initialNote?: string;
  initialMode?: 'UPI' | 'BANK';
  onBack: () => void;
  onComplete: () => Promise<void>;
}

export const PayOnlineOrQueue: React.FC<Props> = ({
  user,
  demoUsers,
  networkMode,
  initialIdentifier,
  initialNote,
  initialMode = 'UPI',
  onBack,
  onComplete,
}) => {
  const [payTab, setPayTab] = useState<'UPI' | 'BANK'>(initialMode);
  const [identifier, setIdentifier] = useState(initialIdentifier || 'babu.mart@pocketupi');
  const [bankAcct, setBankAcct] = useState('30991234567');
  const [bankIfsc, setBankIfsc] = useState('SBIN0001234');
  const [ifscInfo, setIfscInfo] = useState<IfscDetails | null>(null);
  const [resolved, setResolved] = useState<any>(null);
  const [amount, setAmount] = useState('250');
  const [note, setNote] = useState(initialNote || '');
  const [pin, setPin] = useState('1112');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);

  const contacts = demoUsers.filter((u) => u.id !== user.id);

  const handleResolve = async () => {
    setError('');
    setResolved(null);
    if (networkMode !== 'ONLINE') {
      setResolved({
        verified: false,
        full_name: 'Unverified (Offline Mode)',
        vpa: identifier,
        sponsor_bank: 'PENDING_SWITCH',
      });
      return;
    }
    try {
      const data = await api.resolveBeneficiary(identifier);
      setResolved(data);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCheckIfsc = async () => {
    setError('');
    try {
      const data = await api.lookupIfsc(bankIfsc);
      setIfscInfo(data);
    } catch (err: any) {
      setIfscInfo(null);
      setError(err.message);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }

    const targetId =
      payTab === 'BANK'
        ? `${bankAcct.trim()}@${bankIfsc.trim().toLowerCase()}.ifsc.npci`
        : identifier.trim();

    if (networkMode === 'ONLINE') {
      setBusy(true);
      try {
        const res = await api.payOnline({
          payer_id: user.id,
          payee_identifier: targetId,
          amount: amt,
          pin,
          note: note || (payTab === 'BANK' ? `Bank Transfer (${bankIfsc})` : ''),
          mode: 'ONLINE_UPI',
          idempotency_key: `ONL-${crypto.randomUUID()}`,
        });
        setResult({ kind: 'ONLINE', data: res });
        playGpaySuccessSound();
        await onComplete();
      } catch (err: any) {
        setError(err.message);
      } finally {
        setBusy(false);
      }
    } else {
      const voucher: OfflineVoucherRecord = {
        tx_ref: `QUE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        idempotency_key: `IDEM-QUE-${crypto.randomUUID()}`,
        user_id: user.id,
        payer_vpa: user.vpa,
        payee_vpa: targetId,
        payee_name: resolved?.full_name || targetId,
        amount: amt,
        mode: 'QUEUED_UPI',
        status: 'Pending Synchronisation',
        device_fingerprint: user.devices[0]?.device_fingerprint || 'WEB-PWA',
        offline_counter: null,
        nonce: crypto.randomUUID(),
        payload_hash: null,
        prev_hash: null,
        signature_b64: null,
        note: note || 'Queued while disconnected',
        created_offline_at: new Date().toISOString(),
        synced: false,
      };
      await saveOfflineVoucher(voucher);
      setResult({ kind: 'QUEUED', voucher });
      await onComplete();
    }
  };

  if (result?.kind === 'ONLINE') {
    const tx = result.data.transaction;
    return (
      <div className="space-y-4 pb-6">
        <div className="rounded-3xl border border-emerald-200 bg-gradient-to-b from-emerald-50 to-white p-5 text-center shadow-sm">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#1A73E8] text-white shadow-md">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">UPI Payment Successful</div>
          <div className="tabular-nums mt-1 text-3xl font-extrabold text-slate-900">
            ₹{tx.amount.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-xs font-medium text-slate-600">
            Paid to <strong className="text-slate-900">{tx.payee_name}</strong> ({tx.payee_vpa})
          </div>
          <div className="mt-2 inline-flex flex-wrap justify-center gap-1.5 font-mono text-[10px] text-slate-500">
            <span className="rounded-md bg-slate-100 px-2 py-0.5">RRN: {result.data.rrn}</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5">Code: {tx.npci_response_code}</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5">MDR: ₹{tx.fee_mdr}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">6-Player UPI Execution Trace</span>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">NPCI Switch</span>
          </div>
          <div className="space-y-3 border-l-2 border-emerald-200 pl-3.5">
            {result.data.six_player_flow.map((hop: any) => (
              <div key={hop.step} className="relative text-xs">
                <span className="absolute -left-[23px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white shadow-xs">
                  {hop.step}
                </span>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold text-slate-900">{hop.player}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-600">
                    {hop.message}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-slate-600">{hop.action}</div>
              </div>
            ))}
          </div>
        </div>

        <button onClick={onBack} className="w-full rounded-2xl bg-slate-900 py-3 text-xs font-bold text-white shadow-sm">
          Done • Back to Home
        </button>
      </div>
    );
  }

  if (result?.kind === 'QUEUED') {
    return (
      <div className="space-y-4 pb-6">
        <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-center shadow-sm">
          <Clock className="mx-auto mb-2 h-10 w-10 text-amber-600" />
          <div className="text-xs font-bold uppercase tracking-wider text-amber-800">Pending Synchronisation (NOT Executed)</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-slate-900">
            ₹{result.voucher.amount.toLocaleString('en-IN')}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-amber-900/80">
            Saved in local queue for <strong>{result.voucher.payee_vpa}</strong>. Will be sent when internet returns.
          </p>
        </div>
        <button onClick={onBack} className="w-full rounded-2xl bg-slate-900 py-3 text-xs font-bold text-white">
          Back to Home
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center gap-2.5">
        <button onClick={onBack} className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 shadow-xs">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div>
          <h2 className="text-base font-extrabold text-slate-900">
            {networkMode === 'ONLINE' ? 'Send Money (GPay Rail)' : 'Queue Remote UPI Instruction'}
          </h2>
          <p className="text-[11px] text-slate-500">
            {networkMode === 'ONLINE' ? 'UPI ID, Mobile, or Bank Account + IFSC' : 'Queued until connectivity returns'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 bg-slate-100 p-1 text-xs">
        <button
          type="button"
          onClick={() => setPayTab('UPI')}
          className={`rounded-xl py-1.5 font-bold ${payTab === 'UPI' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'}`}
        >
          UPI ID / Mobile
        </button>
        <button
          type="button"
          onClick={() => setPayTab('BANK')}
          className={`inline-flex items-center justify-center gap-1 rounded-xl py-1.5 font-bold ${
            payTab === 'BANK' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'
          }`}
        >
          <Landmark className="h-3.5 w-3.5" /> Bank + IFSC
        </button>
      </div>

      {networkMode !== 'ONLINE' && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>Internet unavailable. Remote payments will queue as Pending Synchronisation.</span>
        </div>
      )}

      {payTab === 'UPI' && (
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {contacts.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setIdentifier(c.vpa);
                setResolved({ verified: networkMode === 'ONLINE', full_name: c.full_name, vpa: c.vpa, sponsor_bank: c.sponsor_bank });
              }}
              className={`shrink-0 rounded-2xl border px-3 py-2 text-left text-xs ${
                identifier === c.vpa ? 'border-[#1A73E8] bg-blue-50 text-slate-900' : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <div className="font-bold">{c.full_name}</div>
              <div className="font-mono text-[10px] text-slate-500">{c.vpa}</div>
            </button>
          ))}
        </div>
      )}

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        {payTab === 'UPI' ? (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Recipient UPI ID or Mobile</label>
            <div className="flex gap-2">
              <input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900"
                required
              />
              <button
                type="button"
                onClick={handleResolve}
                className="rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-[#1A73E8]"
              >
                Verify
              </button>
            </div>
            {resolved && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" /> {resolved.full_name} ({resolved.sponsor_bank})
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Beneficiary Account Number</label>
              <input
                value={bankAcct}
                onChange={(e) => setBankAcct(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
                required
              />
            </div>
            <div>
              <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>IFSC Code</span>
                <span className="inline-flex items-center gap-1 text-[10px] text-[#1A73E8]">
                  <Globe className="h-3 w-3" /> Live Razorpay API
                </span>
              </label>
              <div className="flex gap-2">
                <input
                  value={bankIfsc}
                  onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
                  required
                />
                <button
                  type="button"
                  onClick={handleCheckIfsc}
                  className="rounded-xl border border-blue-200 bg-blue-50 px-3 text-[11px] font-bold text-[#1A73E8]"
                >
                  Verify IFSC
                </button>
              </div>
              {ifscInfo && (
                <div className="mt-1 rounded-xl bg-emerald-50 p-2 text-[11px] text-emerald-900">
                  <strong>{ifscInfo.BANK}</strong> — {ifscInfo.BRANCH}, {ifscInfo.CITY}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Amount (₹)</label>
            <input
              type="number"
              min="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="tabular-nums w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-base font-extrabold text-slate-900"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">UPI PIN (1112)</label>
            <input
              type="password"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-base tracking-widest text-slate-900"
              required
            />
          </div>
        </div>

        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (Optional)"
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900"
        />

        <div className="flex items-start gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px] text-slate-600">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
          <span>Zero MDR for P2P & small merchants (≤ ₹2,000).</span>
        </div>

        <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
          ⚠ Once paid, the money cannot be taken back. Check the receiver and the amount twice before you pay.
        </p>

        <button
          type="submit"
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1A73E8] py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700"
        >
          <Send className="h-4 w-4" />
          {busy ? 'Routing via NPCI Switch...' : networkMode === 'ONLINE' ? `Pay ₹${amount || 0} Now` : `Queue ₹${amount || 0}`}
        </button>
      </form>
    </div>
  );
};
