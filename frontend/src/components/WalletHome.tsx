import React, { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  Building2,
  ChevronRight,
  History,
  Landmark,
  Lock,
  Phone,
  Plus,
  QrCode,
  Radio,
  Receipt,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Store,
  Users,
  Wallet,
} from 'lucide-react';
import { api } from '../lib/api';
import { COPY, type Lang } from '../lib/i18n';
import type { DemoUserSummary, NetworkMode, OfflineVoucherRecord, UserProfile, WalletSummary } from '../types';

interface Props {
  user: UserProfile;
  wallet: WalletSummary;
  demoUsers: DemoUserSummary[];
  networkMode: NetworkMode;
  lang: Lang;
  pendingVouchers: OfflineVoucherRecord[];
  onRefresh: () => Promise<void>;
  onNavigate: (
    tab: 'PAY' | 'OFFLINE_QR' | 'USSD' | 'HISTORY' | 'SYNC',
    prefillVpa?: string,
    prefillNote?: string,
    payMode?: 'UPI' | 'BANK'
  ) => void;
  onOpenBankLink: () => void;
}

const AVATAR_COLORS = [
  'bg-blue-600 text-white',
  'bg-emerald-600 text-white',
  'bg-violet-600 text-white',
  'bg-amber-500 text-slate-950',
];

export const WalletHome: React.FC<Props> = ({
  user,
  wallet,
  demoUsers,
  networkMode,
  lang,
  pendingVouchers,
  onRefresh,
  onNavigate,
  onOpenBankLink,
}) => {
  const t = COPY[lang];
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddPocket, setShowAddPocket] = useState(false);
  const receiver = user.role !== 'consumer';
  const account = wallet.balances.savings_balance;
  const prevAccount = useRef({ id: wallet.user_id, bal: account });
  const [credited, setCredited] = useState(0);
  useEffect(() => {
    if (wallet.user_id !== user.id) return; // wallet still belongs to the previous account
    const prev = prevAccount.current;
    prevAccount.current = { id: user.id, bal: account };
    if (receiver && prev.id === user.id && account > prev.bal) {
      setCredited(account - prev.bal);
      const t = setTimeout(() => setCredited(0), 8000);
      return () => clearTimeout(t);
    }
    setCredited(0);
  }, [account, receiver, user.id, wallet.user_id]);
  const [provAmount, setProvAmount] = useState('500');
  const [provPin, setProvPin] = useState('1112');
  const [showBalanceModal, setShowBalanceModal] = useState(false);
  const [balancePin, setBalancePin] = useState('');
  const [balanceRevealed, setBalanceRevealed] = useState(false);
  const [balanceErr, setBalanceErr] = useState('');
  const [showAgentCashIn, setShowAgentCashIn] = useState(false);
  const [custMobile, setCustMobile] = useState('9876543210');
  const [cashInAmt, setCashInAmt] = useState('300');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const localOfflineSpent = pendingVouchers
    .filter((v) => v.mode === 'OFFLINE_QR' && !v.synced)
    .reduce((acc, v) => acc + v.amount, 0);
  const effectivePocket = Math.max(0, wallet.balances.offline_vault_balance - localOfflineSpent);
  const unsyncedCount = pendingVouchers.filter((v) => !v.synced).length;
  const people = demoUsers.filter((u) => u.id !== user.id);

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.provisionOffline(user.id, Number(provAmount), provPin);
      setMsg({ type: 'ok', text: `Added ₹${provAmount} to Offline Pocket (${res.tx_ref}).` });
      setShowAddPocket(false);
      await onRefresh();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckBalancePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBalanceErr('');
    try {
      await api.login({ mobile: user.mobile, pin: balancePin });
      setBalanceRevealed(true);
    } catch {
      setBalanceErr('Incorrect UPI PIN (try 1112)');
    }
  };

  const handleAgentCashIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.agentCashIn(user.mobile, custMobile, Number(cashInAmt), '1112');
      setMsg({
        type: 'ok',
        text: `Cash-In ₹${res.credited_amount} credited to ${res.customer_vpa} • Commission: ₹${res.agent_commission}`,
      });
      setShowAgentCashIn(false);
      await onRefresh();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* GPay Top Search Bar + Profile Avatar */}
      <div className="flex items-center gap-2 pt-1">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onNavigate('PAY', searchQuery.trim() || undefined);
          }}
          className="flex flex-1 items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-2 shadow-xs"
        >
          <Search className="h-4 w-4 text-slate-400" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.payAnyone}
            className="w-full bg-transparent text-xs font-medium text-slate-800 outline-none placeholder:text-slate-400"
          />
        </form>
        <button
          type="button"
          onClick={onOpenBankLink}
          title="Linked Bank & Profile"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1A73E8] text-xs font-extrabold text-white shadow-xs"
        >
          {user.full_name[0]}
        </button>
      </div>

      {networkMode === 'CELLULAR_USSD' && (
        <div className="flex items-center justify-between rounded-2xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <span className="flex items-center gap-1.5 font-semibold">
            <Radio className="h-4 w-4 text-sky-600" /> Cellular *99# Active
          </span>
          <button onClick={() => onNavigate('USSD')} className="rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white">
            Open *99#
          </button>
        </div>
      )}

      {msg && (
        <div
          className={`rounded-2xl border px-3 py-2 text-xs font-medium ${
            msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* GPay-Inspired Hero Banner: Linked Bank + Offline Pocket */}
      <div className="rounded-[24px] bg-gradient-to-br from-[#1A73E8] via-[#175CD3] to-[#0F766E] p-4 text-white shadow-md">
        <div className="flex items-center justify-between text-[11px] text-blue-100">
          <button onClick={onOpenBankLink} className="inline-flex items-center gap-1 font-semibold hover:underline">
            <Building2 className="h-3.5 w-3.5" /> {user.sponsor_bank} • {user.vpa}
          </button>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold">
            <ShieldCheck className="h-3 w-3" /> UPI Active
          </span>
        </div>

        <div className="mt-3 flex items-end justify-between">
          <div>
            <div className="text-[11px] text-blue-100/85">{receiver ? `Account balance • ${user.sponsor_bank}` : t.pocketBalance}</div>
            <div className="tabular-nums text-2xl font-extrabold">
              ₹{(receiver ? account : effectivePocket).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
            {receiver && credited > 0 && <div role="status" className="text-[11px] font-bold text-emerald-200">+₹{credited.toLocaleString('en-IN')} received</div>}
            {receiver && <div className="text-[10px] text-blue-100/80">Offline pocket ₹{effectivePocket.toLocaleString('en-IN')}</div>}
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setShowAddPocket(!showAddPocket)}
              className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-[#1A73E8] shadow-xs hover:bg-blue-50"
            >
              <Plus className="h-3.5 w-3.5" /> {t.addToPocket}
            </button>
            {user.role === 'agent' && (
              <button
                type="button"
                onClick={() => setShowAgentCashIn(!showAgentCashIn)}
                className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1.5 text-[11px] font-bold text-slate-950"
              >
                <Store className="h-3 w-3" /> Cash-In
              </button>
            )}
          </div>
        </div>
      </div>

      {showAddPocket && (
        <form onSubmit={handleProvision} className="space-y-2 rounded-2xl border border-blue-200 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-800">
            <span>Add Money to Offline Pocket</span>
            <span className="text-[10px] text-emerald-700">Cap ₹{wallet.limits.vault_cap}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min="10"
              max={wallet.limits.vault_cap}
              value={provAmount}
              onChange={(e) => setProvAmount(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-900"
              required
            />
            <input
              type="password"
              value={provPin}
              onChange={(e) => setProvPin(e.target.value)}
              placeholder="PIN (1112)"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900"
              required
            />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#1A73E8] py-2 text-xs font-bold text-white">
            {busy ? 'Loading Pocket...' : `Load ₹${provAmount} from ${user.sponsor_bank}`}
          </button>
        </form>
      )}

      {showAgentCashIn && user.role === 'agent' && (
        <form onSubmit={handleAgentCashIn} className="space-y-2 rounded-2xl border border-amber-200 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-amber-900">
            <span>Kirana Agent Cash-In</span>
            <span className="font-mono text-[11px]">Float: ₹{wallet.balances.agent_float_balance.toFixed(0)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              value={custMobile}
              onChange={(e) => setCustMobile(e.target.value)}
              placeholder="Customer Mobile"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
            />
            <input
              type="number"
              value={cashInAmt}
              onChange={(e) => setCashInAmt(e.target.value)}
              placeholder="Amount"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
            />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-amber-500 py-2 text-xs font-bold text-slate-950">
            Accept Cash & Credit Wallet
          </button>
        </form>
      )}

      {/* GPay 4x2 Quick Action Grid */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
        <div className="grid grid-cols-4 gap-y-3 text-center">
          {[
            { label: 'Scan any QR', icon: QrCode, color: 'text-[#1A73E8] bg-blue-50', onClick: () => onNavigate('PAY') },
            { label: 'Pay contacts', icon: Users, color: 'text-[#1A73E8] bg-blue-50', onClick: () => onNavigate('PAY') },
            { label: 'Pay phone', icon: Phone, color: 'text-[#1A73E8] bg-blue-50', onClick: () => onNavigate('PAY') },
            {
              label: 'Bank transfer',
              icon: Landmark,
              color: 'text-[#1A73E8] bg-blue-50',
              onClick: () => onNavigate('PAY', undefined, undefined, 'BANK'),
            },
            { label: 'Pay UPI ID', icon: AtSign, color: 'text-emerald-700 bg-emerald-50', onClick: () => onNavigate('PAY') },
            { label: 'Self / Pocket', icon: Wallet, color: 'text-emerald-700 bg-emerald-50', onClick: () => setShowAddPocket(true) },
            {
              label: 'Pay bills',
              icon: Receipt,
              color: 'text-amber-700 bg-amber-50',
              onClick: () => onNavigate('PAY', 'babu.mart@pocketupi', 'Electricity / Mobile Bill'),
            },
            {
              label: 'Check balance',
              icon: Lock,
              color: 'text-violet-700 bg-violet-50',
              onClick: () => {
                setBalanceRevealed(false);
                setBalancePin('');
                setBalanceErr('');
                setShowBalanceModal(true);
              },
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="flex flex-col items-center gap-1.5 rounded-xl p-1 hover:bg-slate-50"
              >
                <div className={`flex h-10 w-10 items-center justify-center rounded-2xl ${item.color}`}>
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <span className="text-[10px] font-semibold leading-tight text-slate-700">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* GPay People Row */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
        <div className="mb-2.5 text-xs font-bold text-slate-800">People</div>
        <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
          {people.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onNavigate('PAY', p.vpa)}
              className="flex shrink-0 flex-col items-center gap-1 text-center"
            >
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-full text-sm font-extrabold shadow-xs ${
                  AVATAR_COLORS[i % AVATAR_COLORS.length]
                }`}
              >
                {p.full_name[0]}
              </div>
              <span className="w-14 truncate text-[10px] font-semibold text-slate-700">{p.full_name.split(' ')[0]}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => onNavigate('PAY')}
            className="flex shrink-0 flex-col items-center gap-1 text-center"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full border border-dashed border-slate-300 bg-slate-50 text-slate-500">
              <Send className="h-4 w-4" />
            </div>
            <span className="w-14 text-[10px] font-semibold text-slate-500">More</span>
          </button>
        </div>
      </div>

      {/* GPay Businesses & Bills Row */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
        <div className="mb-2.5 text-xs font-bold text-slate-800">Businesses & Recharge</div>
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            { name: 'Babu Mart', vpa: 'babu.mart@pocketupi', note: 'Groceries' },
            { name: 'Jio Recharge', vpa: 'jio.prepaid@okicici', note: '₹299 Mobile Plan' },
            { name: 'BESCOM Bill', vpa: 'bescom@sbi', note: 'Electricity Bill' },
            { name: 'Metro Card', vpa: 'nammametro@axis', note: 'Metro Top-Up' },
          ].map((biz, idx) => (
            <button
              key={biz.name}
              type="button"
              onClick={() => onNavigate('PAY', biz.vpa, biz.note)}
              className="flex flex-col items-center gap-1"
            >
              <div
                className={`flex h-10 w-10 items-center justify-center rounded-full text-xs font-extrabold ${
                  AVATAR_COLORS[(idx + 1) % AVATAR_COLORS.length]
                }`}
              >
                {biz.name[0]}
              </div>
              <span className="w-full truncate text-[10px] font-semibold text-slate-700">{biz.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* GPay "Manage your money" Rows: Passbook + Check Bank Balance + Sync */}
      <div className="divide-y divide-slate-100 rounded-3xl border border-slate-200/80 bg-white shadow-xs">
        <button
          type="button"
          onClick={() => onNavigate('HISTORY')}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50"
        >
          <div className="flex items-center gap-3">
            <History className="h-4.5 w-4.5 text-[#1A73E8]" />
            <div>
              <div className="text-xs font-bold text-slate-900">Show transaction history (Passbook)</div>
              <div className="text-[10px] text-slate-500">All online, USSD & offline receipts + CSV</div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => {
            setBalanceRevealed(false);
            setBalancePin('');
            setBalanceErr('');
            setShowBalanceModal(true);
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50"
        >
          <div className="flex items-center gap-3">
            <Landmark className="h-4.5 w-4.5 text-[#1A73E8]" />
            <div>
              <div className="text-xs font-bold text-slate-900">Check bank balance</div>
              <div className="text-[10px] text-slate-500">{user.sponsor_bank} Savings & Pocket balance</div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('SYNC')}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50"
        >
          <div className="flex items-center gap-3">
            <RefreshCw className={`h-4.5 w-4.5 ${unsyncedCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
            <div>
              <div className="text-xs font-bold text-slate-900">
                {unsyncedCount > 0 ? `Sync ${unsyncedCount} Offline Record(s)` : 'Offline Sync Status'}
              </div>
              <div className="text-[10px] text-slate-500">Verify & settle local vouchers</div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>
      </div>

      {/* GPay-Style PIN Check Bank Balance Modal */}
      {showBalanceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xs space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#1A73E8]">{user.sponsor_bank} Bank Balance</span>
              <button onClick={() => setShowBalanceModal(false)} className="text-xs font-semibold text-slate-400">
                Close
              </button>
            </div>
            {!balanceRevealed ? (
              <form onSubmit={handleCheckBalancePin} className="space-y-2.5">
                {balanceErr && <div className="text-[11px] font-semibold text-rose-600">{balanceErr}</div>}
                <label className="block text-xs font-semibold text-slate-700">Enter UPI PIN (1112)</label>
                <input
                  type="password"
                  maxLength={6}
                  value={balancePin}
                  onChange={(e) => setBalancePin(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-base tracking-widest"
                  autoFocus
                  required
                />
                <button type="submit" className="w-full rounded-xl bg-[#1A73E8] py-2 text-xs font-bold text-white">
                  Fetch Balance
                </button>
              </form>
            ) : (
              <div className="space-y-2 rounded-2xl bg-blue-50/70 p-3.5 text-center">
                <div className="text-[11px] text-slate-600">Savings Account ({user.sponsor_bank})</div>
                <div className="tabular-nums text-2xl font-extrabold text-slate-900">
                  ₹{wallet.balances.savings_balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </div>
                <div className="border-t border-blue-200/60 pt-2 text-xs text-emerald-700">
                  Offline Pocket: <strong>₹{effectivePocket.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
