import React, { useState } from 'react';
import { ArrowLeft, Info, PhoneCall, Radio } from 'lucide-react';
import { api } from '../lib/api';
import type { UserProfile } from '../types';

interface Props {
  user: UserProfile;
  onBack: () => void;
  onComplete: () => Promise<void>;
}

export const UssdModeView: React.FC<Props> = ({ user, onBack, onComplete }) => {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [step, setStep] = useState<string>('IDLE');
  const [screen, setScreen] = useState<string>(
    'Dial *99# to start an NPCI NUUP session over GSM signaling (works without mobile data).'
  );
  const [inputVal, setInputVal] = useState('*99#');
  const [ended, setEnded] = useState(true);
  const [busy, setBusy] = useState(false);

  const sendUssd = async (val: string) => {
    setBusy(true);
    try {
      const res = await api.ussdAction({
        session_id: ended ? null : sessionId,
        mobile: user.mobile,
        input_value: val,
      });
      setSessionId(res.session_id);
      setScreen(res.screen);
      setStep(res.step || 'IDLE');
      setEnded(Boolean(res.ended));
      setInputVal('');
      if (res.transaction) {
        await onComplete();
      }
    } catch (err: any) {
      setScreen(`USSD Gateway Error: ${err.message}`);
      setEnded(true);
      setStep('IDLE');
    } finally {
      setBusy(false);
    }
  };

  const quickHints = () => {
    if (ended) return [{ label: 'Dial *99#', val: '*99#' }];
    if (step === 'MAIN_MENU')
      return [
        { label: '1. Send Money', val: '1' },
        { label: '2. Balance', val: '2' },
        { label: '3. Mini Stmt', val: '3' },
        { label: '0. Exit', val: '0' },
      ];
    if (step === 'SEND_METHOD')
      return [
        { label: '1. Mobile No.', val: '1' },
        { label: '2. UPI ID', val: '2' },
        { label: '3. IFSC+Acct', val: '3' },
      ];
    if (step === 'ENTER_PAYEE')
      return [
        { label: 'babu.mart@pocketupi', val: 'babu.mart@pocketupi' },
        { label: '9876500002', val: '9876500002' },
      ];
    if (step === 'ENTER_IFSC') return [{ label: 'SBIN0001234', val: 'SBIN0001234' }];
    if (step === 'ENTER_ACCT_NO') return [{ label: '30991234567', val: '30991234567' }];
    if (step === 'ENTER_AMOUNT')
      return [
        { label: '₹100', val: '100' },
        { label: '₹250', val: '250' },
      ];
    if (step === 'ENTER_PIN') return [{ label: 'PIN: 1112', val: '1112' }];
    return [];
  };

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center gap-2.5">
        <button onClick={onBack} className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 shadow-xs">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div>
          <h2 className="text-base font-extrabold text-slate-900">Mode A: *99# USSD Gateway</h2>
          <p className="text-[11px] font-medium text-sky-700">NPCI NUUP over GSM signaling (No mobile internet)</p>
        </div>
      </div>

      {/* Authentic Carrier USSD Pop-up Card */}
      <div className="rounded-3xl border border-sky-200 bg-white p-4 shadow-md">
        <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2 text-[11px]">
          <span className="flex items-center gap-1.5 font-semibold text-sky-700">
            <Radio className="h-3.5 w-3.5" /> GSM Signaling Bearer
          </span>
          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600">
            {sessionId || 'IDLE'}
          </span>
        </div>

        {/* Classic High-Contrast Carrier USSD Box */}
        <pre className="min-h-[145px] whitespace-pre-wrap rounded-2xl bg-slate-900 p-4 font-mono text-xs leading-relaxed text-emerald-300 shadow-inner">
          {screen}
        </pre>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (inputVal.trim()) sendUssd(inputVal.trim());
          }}
          className="mt-3 flex gap-2"
        >
          <input
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder={ended ? 'Type *99# to dial' : 'Enter option or value...'}
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-semibold text-slate-900 outline-none focus:border-sky-500 focus:bg-white"
          />
          <button
            type="submit"
            disabled={busy}
            className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-sky-700"
          >
            <PhoneCall className="h-3.5 w-3.5" /> {ended ? 'Dial' : 'Send'}
          </button>
        </form>

        {/* Context-Aware Quick Reply Pills */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {quickHints().map((h) => (
            <button
              key={h.label}
              type="button"
              onClick={() => sendUssd(h.val)}
              className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
            >
              {h.label}
            </button>
          ))}
        </div>
      </div>

      {/* How USSD + UPI ID Works Explanation */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 text-[11px] leading-relaxed text-slate-600 shadow-xs">
        <div className="mb-1 flex items-center gap-1.5 font-bold text-slate-800">
          <Info className="h-3.5 w-3.5 text-sky-600" /> How *99# Supports Both Mobile & UPI ID
        </div>
        <p>
          Since NPCI integrated *99# (NUUP) with the UPI Mapper, Option 1 lets users pay via{' '}
          <strong>Mobile No.</strong>, <strong>UPI ID (VPA)</strong>, or <strong>Account + IFSC</strong>. Messages travel over the
          telecom GSM signaling channel → Telecom USSD Gateway → NPCI NUUP → Remitter & Beneficiary Banks.
        </p>
      </div>
    </div>
  );
};
