import { PincodeLookup } from './Upgrades';
import React, { useState } from 'react';
import { ArrowRight, Building2, CheckCircle2, Globe, Lock, PlusCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { api, type IfscDetails } from '../lib/api';
import type { UserProfile, WalletSummary } from '../types';

interface Props {
  user: UserProfile;
  wallet: WalletSummary;
  onUpdated: (user: UserProfile) => Promise<void>;
  onContinueToHome: () => void;
}

export const BankLinkStepScreen: React.FC<Props> = ({ user, wallet, onUpdated, onContinueToHome }) => {
  const [step, setStep] = useState<'BANK' | 'POCKET'>('BANK');
  const [bank, setBank] = useState(user.sponsor_bank || 'HDFC');
  const [accountNumber, setAccountNumber] = useState(`50100987${user.mobile.slice(-4)}`);
  const [ifsc, setIfsc] = useState(
    user.sponsor_bank === 'SBI'
      ? 'SBIN0001234'
      : user.sponsor_bank === 'ICICI'
        ? 'ICIC0000104'
        : user.sponsor_bank === 'AXIS'
          ? 'UTIB0000042'
          : 'HDFC0000240'
  );
  const [ifscInfo, setIfscInfo] = useState<IfscDetails | null>(null);
  const [ifscBusy, setIfscBusy] = useState(false);
  const [vpa, setVpa] = useState(user.vpa);
  const [upiPin, setUpiPin] = useState('1112');
  const [pocketAddAmt, setPocketAddAmt] = useState('500');
  const [creditMode, setCreditMode] = useState<'BANK' | 'MICRO_LOAN'>('BANK');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const handleLookupIfsc = async () => {
    setError('');
    setIfscBusy(true);
    try {
      const data = await api.lookupIfsc(ifsc);
      setIfscInfo(data);
    } catch (err: any) {
      setIfscInfo(null);
      setError(err.message || 'Could not fetch live IFSC details.');
    } finally {
      setIfscBusy(false);
    }
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.linkBank({
        user_id: user.id,
        sponsor_bank: bank,
        account_number: accountNumber.trim(),
        ifsc_code: ifsc.trim().toUpperCase(),
        vpa: vpa.trim().toLowerCase(),
        upi_pin: upiPin.trim(),
      });
      await onUpdated(res.user);
      setMsg(`Linked ${bank} Account (••••${accountNumber.slice(-4)}) with UPI ID ${res.user.vpa}`);
      setStep('POCKET');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddPocket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.provisionOffline(user.id, Number(pocketAddAmt), upiPin);
      await onUpdated(user);
      onContinueToHome();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-6 pt-1">
      <div className="rounded-3xl bg-gradient-to-br from-[#064E3B] to-[#0F766E] p-4 text-white shadow-md">
        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-emerald-200">
          <span>{step === 'BANK' ? 'Link Bank & Live IFSC API' : 'Load Offline Pocket'}</span>
          <ShieldCheck className="h-4 w-4 text-emerald-300" />
        </div>
        <h2 className="mt-1.5 text-lg font-extrabold">
          {step === 'BANK' ? 'Bank Account & UPI Setup' : 'Add Money to Offline Pocket'}
        </h2>
        <p className="mt-0.5 text-[11px] text-emerald-100">
          {step === 'BANK'
            ? 'Verify any real IFSC via Razorpay Open API and link your UPI handle.'
            : 'Pre-load digital cash from your bank or 0% instant Pocket Credit Line.'}
        </p>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> {msg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</div>
      )}

      {step === 'BANK' ? (
        <form onSubmit={handleSaveBank} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
          <div>
            <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700">
              <Building2 className="h-3.5 w-3.5 text-emerald-600" /> Sponsor Bank
            </label>
            <select
              value={bank}
              onChange={(e) => {
                const b = e.target.value;
                setBank(b);
                setIfscInfo(null);
                if (b === 'HDFC') setIfsc('HDFC0000240');
                else if (b === 'SBI') setIfsc('SBIN0001234');
                else if (b === 'ICICI') setIfsc('ICIC0000104');
                else setIfsc('UTIB0000042');
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900"
            >
              <option value="HDFC">HDFC Bank</option>
              <option value="SBI">State Bank of India (SBI)</option>
              <option value="ICICI">ICICI Bank</option>
              <option value="AXIS">Axis Bank</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Bank Account Number</label>
            <input
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
              required
            />
          </div>

          <PincodeLookup />

          <div>
            <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>IFSC Code</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#1A73E8]">
                <Globe className="h-3 w-3" /> Live Open API
              </span>
            </label>
            <div className="flex gap-2">
              <input
                value={ifsc}
                onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
                required
              />
              <button
                type="button"
                onClick={handleLookupIfsc}
                disabled={ifscBusy}
                className="rounded-xl border border-blue-200 bg-blue-50 px-3 text-[11px] font-bold text-[#1A73E8] hover:bg-blue-100"
              >
                {ifscBusy ? 'Checking...' : 'Verify IFSC'}
              </button>
            </div>
            {ifscInfo && (
              <div className="mt-1.5 rounded-xl border border-emerald-200 bg-emerald-50 p-2 text-[11px] text-emerald-900">
                <div className="font-bold">
                  {ifscInfo.BANK} • {ifscInfo.BRANCH}
                </div>
                <div className="text-[10px] text-emerald-700">
                  {ifscInfo.CITY}, {ifscInfo.STATE} {ifscInfo.UPI ? '• UPI Enabled ✓' : ''}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">UPI ID (VPA)</label>
              <input
                value={vpa}
                onChange={(e) => setVpa(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-semibold text-slate-900"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">UPI PIN (1112)</label>
              <input
                type="password"
                maxLength={6}
                value={upiPin}
                onChange={(e) => setUpiPin(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm tracking-widest text-slate-900"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
          >
            {busy ? 'Linking with NPCI...' : 'Save Bank & UPI Link'} <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onContinueToHome}
            className="w-full py-1 text-center text-[11px] font-semibold text-slate-500 hover:text-slate-800"
          >
            Skip to GPay Home →
          </button>
        </form>
      ) : (
        <form onSubmit={handleAddPocket} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="grid grid-cols-2 gap-2.5 rounded-2xl bg-slate-50 p-3 text-xs">
            <div>
              <div className="text-[10px] text-slate-500">Linked Bank ({bank})</div>
              <div className="tabular-nums font-extrabold text-slate-900">
                ₹{wallet.balances.savings_balance.toLocaleString('en-IN')}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1 text-[10px] text-emerald-700">
                <Lock className="h-3 w-3" /> Current Pocket
              </div>
              <div className="tabular-nums font-extrabold text-emerald-700">
                ₹{wallet.balances.offline_vault_balance.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {/* Choice: Bank Load vs 0% Micro-Credit Offer */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 text-[11px]">
            <button
              type="button"
              onClick={() => setCreditMode('BANK')}
              className={`rounded-lg py-1.5 font-bold ${
                creditMode === 'BANK' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              From Bank Savings
            </button>
            <button
              type="button"
              onClick={() => setCreditMode('MICRO_LOAN')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 font-bold ${
                creditMode === 'MICRO_LOAN' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'
              }`}
            >
              <Sparkles className="h-3 w-3" /> 0% Pocket Credit
            </button>
          </div>

          {creditMode === 'MICRO_LOAN' && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-2.5 text-[11px] text-blue-900">
              <strong>Pre-Approved Micro-Credit Line:</strong> Get up to ₹1,000 instant Pocket credit at 0% interest for 7 days (repaid
              automatically on next salary/UPI credit).
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Add Amount (Max RBI Cap ₹{wallet.limits.vault_cap})
            </label>
            <div className="flex gap-2">
              {['200', '500', '800'].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setPocketAddAmt(amt)}
                  className={`flex-1 rounded-xl border py-1.5 text-xs font-bold ${
                    pocketAddAmt === amt ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'
                  }`}
                >
                  +₹{amt}
                </button>
              ))}
            </div>
            <input
              type="number"
              min="10"
              max={wallet.limits.vault_cap}
              value={pocketAddAmt}
              onChange={(e) => setPocketAddAmt(e.target.value)}
              className="tabular-nums mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-900"
              required
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
          >
            <PlusCircle className="h-4 w-4" />
            {busy ? 'Loading Pocket...' : `Add ₹${pocketAddAmt} to Pocket & Enter App`}
          </button>

          <button
            type="button"
            onClick={onContinueToHome}
            className="w-full rounded-xl py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
          >
            Skip for now (Keep ₹{wallet.balances.offline_vault_balance} in Pocket)
          </button>
        </form>
      )}
    </div>
  );
};
