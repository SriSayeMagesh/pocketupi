import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Lock,
  QrCode,
  ShieldCheck,
  Volume2,
  WifiOff,
} from 'lucide-react';
import {
  canonicalOfflineMessage,
  playGpaySuccessSound,
  sha256Hex,
  signCanonicalMessage,
  speakSoundbox,
  verifyOfflineSignature,
} from '../lib/crypto';
import {
  getOrCreateDeviceKeyState,
  saveDeviceKeyState,
  saveMerchantOfflineReceipt,
  saveOfflineVoucher,
} from '../lib/indexedDb';
import type { OfflineVoucherRecord, UserProfile, WalletSummary } from '../types';

interface Props {
  user: UserProfile;
  wallet: WalletSummary;
  pendingVouchers: OfflineVoucherRecord[];
  onBack: () => void;
  onComplete: () => Promise<void>;
}

export const OfflineQrHandshake: React.FC<Props> = ({
  user,
  wallet,
  pendingVouchers,
  onBack,
  onComplete,
}) => {
  const [tab, setTab] = useState<'PAY' | 'COLLECT'>(user.role === 'consumer' ? 'PAY' : 'COLLECT');
  const [showTechPayload, setShowTechPayload] = useState(false);

  const [reqAmount, setReqAmount] = useState('120');
  const [reqPayloadJson, setReqPayloadJson] = useState<string>('');
  const [receiptVerifyInput, setReceiptVerifyInput] = useState('');
  const [merchantResult, setMerchantResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const [scannedRequestInput, setScannedRequestInput] = useState('');
  const [parsedReq, setParsedReq] = useState<any>(null);
  const [payPin, setPayPin] = useState('1112');
  const [generatedReceiptQr, setGeneratedReceiptQr] = useState('');
  const [payError, setPayError] = useState('');
  const [scanningCamera, setScanningCamera] = useState(false);

  const localSpent = pendingVouchers
    .filter((v) => v.mode === 'OFFLINE_QR' && !v.synced)
    .reduce((a, b) => a + b.amount, 0);
  const availableOffline = Math.max(0, wallet.balances.offline_vault_balance - localSpent);

  const generateMerchantRequest = () => {
    const payload = {
      type: 'POCKETUPI_OFFLINE_REQ',
      payee_vpa: user.vpa,
      payee_name: user.full_name,
      amount: Number(reqAmount) || 100,
      req_nonce: crypto.randomUUID().slice(0, 8),
      ts: new Date().toISOString(),
    };
    setReqPayloadJson(JSON.stringify(payload));
  };

  const loadSampleMerchantQr = () => {
    const sample = {
      type: 'POCKETUPI_OFFLINE_REQ',
      payee_vpa: user.vpa === 'babu.mart@pocketupi' ? 'samosa@okicici' : 'babu.mart@pocketupi',
      payee_name: user.vpa === 'babu.mart@pocketupi' ? 'Samosa Singh' : 'Babu Bhaiya Mart',
      amount: 120,
      req_nonce: crypto.randomUUID().slice(0, 8),
      ts: new Date().toISOString(),
    };
    const str = JSON.stringify(sample);
    setScannedRequestInput(str);
    setParsedReq(sample);
    setPayError('');
  };

  const parseRequestStr = (raw: string) => {
    setScannedRequestInput(raw);
    try {
      const obj = JSON.parse(raw);
      if (obj.type !== 'POCKETUPI_OFFLINE_REQ') throw new Error('Not a PocketUPI Request QR');
      setParsedReq(obj);
      setPayError('');
    } catch (e: any) {
      setParsedReq(null);
      setPayError(e.message || 'Invalid QR');
    }
  };

  const startCameraScan = async (target: 'PAY' | 'COLLECT') => {
    setScanningCamera(true);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const qr = new Html5Qrcode('qr-reader-box');
      await qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: 200 },
        (decoded) => {
          qr.stop().catch(() => {});
          setScanningCamera(false);
          if (target === 'PAY') parseRequestStr(decoded);
          else setReceiptVerifyInput(decoded);
        },
        () => {}
      );
    } catch {
      setScanningCamera(false);
      setPayError('Camera not available here — tap "Demo ₹120 Shop QR" instead.');
    }
  };

  const executeOfflineSignAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');
    if (!parsedReq) {
      setPayError('Scan or tap Demo ₹120 Shop QR first.');
      return;
    }
    if (payPin !== '1112') {
      setPayError('Incorrect PIN (use 1112).');
      return;
    }
    const amt = Number(parsedReq.amount);
    if (amt > wallet.limits.per_txn_limit) {
      setPayError(`Blocked by RBI limit: Max ₹${wallet.limits.per_txn_limit} per transaction.`);
      return;
    }
    if (amt > availableOffline) {
      setPayError(`Insufficient Pocket balance (Available: ₹${availableOffline.toFixed(2)}).`);
      return;
    }

    const devState = await getOrCreateDeviceKeyState(user.mobile);
    const nextCounter = devState.counter + 1;
    const prevHash = devState.lastLedgerHash || 'GENESIS';
    const nonce = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const txRef = `OFF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const canonicalMsg = canonicalOfflineMessage(
      prevHash,
      user.vpa,
      parsedReq.payee_vpa,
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
      payee_vpa: parsedReq.payee_vpa,
      payee_name: parsedReq.payee_name,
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
      note: '2-Way Proximity Offline QR',
      created_offline_at: createdAt,
      synced: false,
    };

    devState.counter = nextCounter;
    devState.lastLedgerHash = payloadHash;
    await saveDeviceKeyState(devState);
    await saveOfflineVoucher(voucher);

    const receiptQrPayload = JSON.stringify({
      type: 'POCKETUPI_OFFLINE_RECEIPT',
      ...voucher,
    });
    setGeneratedReceiptQr(receiptQrPayload);
    setReceiptVerifyInput(receiptQrPayload);
    playGpaySuccessSound();
    await onComplete();
  };

  const verifyMerchantReceiptOffline = async () => {
    setMerchantResult(null);
    try {
      const obj = JSON.parse(receiptVerifyInput);
      if (obj.type !== 'POCKETUPI_OFFLINE_RECEIPT') {
        throw new Error('Scan a valid PocketUPI Payment Receipt QR');
      }
      const canonical = canonicalOfflineMessage(
        obj.prev_hash,
        obj.payer_vpa,
        obj.payee_vpa,
        Number(obj.amount),
        Number(obj.offline_counter),
        obj.nonce,
        obj.created_offline_at
      );
      const recomputedHash = await sha256Hex(canonical);
      if (recomputedHash !== obj.payload_hash) {
        throw new Error('Receipt tampered — verification failed!');
      }
      const sigOk = await verifyOfflineSignature(obj.public_key_spki, canonical, obj.signature_b64);
      if (!sigOk) {
        throw new Error('Digital seal invalid!');
      }
      await saveMerchantOfflineReceipt(obj);
      playGpaySuccessSound();
      setMerchantResult({
        ok: true,
        msg: `Payment Verified Offline! ₹${obj.amount} received from ${obj.payer_vpa} (Receipt #${obj.offline_counter})`,
      });
      setTimeout(() => {
        speakSoundbox(`Rupees ${obj.amount} received via PocketUPI`);
      }, 300);
    } catch (e: any) {
      setMerchantResult({ ok: false, msg: e.message || 'Verification failed' });
    }
  };

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button onClick={onBack} className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 shadow-xs">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">2-Way QR Pay & Collect</h2>
            <p className="text-[11px] font-medium text-teal-700">Works without internet • Instant voice alert</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
          <Lock className="h-3 w-3" /> ₹{availableOffline.toFixed(0)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-slate-100 p-1 text-xs">
        <button
          onClick={() => setTab('PAY')}
          className={`rounded-xl py-2 font-bold transition ${tab === 'PAY' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'}`}
        >
          1. Pay Shopkeeper
        </button>
        <button
          onClick={() => setTab('COLLECT')}
          className={`rounded-xl py-2 font-bold transition ${
            tab === 'COLLECT' ? 'bg-white text-teal-700 shadow-xs' : 'text-slate-600'
          }`}
        >
          2. Merchant Soundbox
        </button>
      </div>

      <div id="qr-reader-box" className={scanningCamera ? 'overflow-hidden rounded-2xl border border-emerald-500' : 'hidden'} />

      {tab === 'PAY' ? (
        <div className="space-y-3">
          {!generatedReceiptQr ? (
            <>
              <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="text-xs font-bold text-slate-800">Step 1: Scan Shopkeeper QR</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => startCameraScan('PAY')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <Camera className="h-4 w-4 text-[#1A73E8]" /> Open Camera
                  </button>
                  <button
                    type="button"
                    onClick={loadSampleMerchantQr}
                    className="rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
                  >
                    Demo ₹120 Shop QR
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowTechPayload(!showTechPayload)}
                  className="flex w-full items-center justify-between pt-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600"
                >
                  <span>Technical QR Payload (Optional)</span>
                  {showTechPayload ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
                {showTechPayload && (
                  <textarea
                    rows={2}
                    value={scannedRequestInput}
                    onChange={(e) => parseRequestStr(e.target.value)}
                    placeholder="Paste Merchant Request QR JSON..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2 font-mono text-[10px] text-slate-700"
                  />
                )}
              </div>

              {payError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{payError}</div>
              )}

              {parsedReq && (
                <form onSubmit={executeOfflineSignAndPay} className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500">Paying To</div>
                      <div className="text-sm font-extrabold text-slate-900">{parsedReq.payee_name}</div>
                      <div className="font-mono text-[11px] text-emerald-700">{parsedReq.payee_vpa}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">Amount</div>
                      <div className="tabular-nums text-2xl font-extrabold text-slate-900">₹{parsedReq.amount}</div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Enter PIN (1112)</label>
                    <input
                      type="password"
                      value={payPin}
                      onChange={(e) => setPayPin(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm tracking-widest text-slate-900"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1A73E8] py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700"
                  >
                    <ShieldCheck className="h-4 w-4" /> Pay ₹{parsedReq.amount} Offline
                  </button>
                </form>
              )}
            </>
          ) : (
            <div className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-5 text-center shadow-sm">
              <CheckCircle2 className="mx-auto h-9 w-9 text-[#1A73E8]" />
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Paid! Show This Receipt QR to Merchant
              </div>
              <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                <QRCodeSVG value={generatedReceiptQr} size={170} />
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">
                Switch to <strong>2. Merchant Soundbox</strong> and tap Verify to hear the shopkeeper confirmation!
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => navigator.clipboard?.writeText(generatedReceiptQr)}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy
                </button>
                <button
                  onClick={() => {
                    setGeneratedReceiptQr('');
                    setParsedReq(null);
                    setScannedRequestInput('');
                  }}
                  className="flex-1 rounded-xl bg-[#1A73E8] py-2 text-xs font-bold text-white"
                >
                  New Payment
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="text-xs font-bold text-slate-800">Generate Shop Payment QR</div>
            <div className="flex gap-2">
              <input
                type="number"
                value={reqAmount}
                onChange={(e) => setReqAmount(e.target.value)}
                className="tabular-nums w-28 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold text-slate-900"
              />
              <button
                onClick={generateMerchantRequest}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white"
              >
                <QrCode className="h-3.5 w-3.5" /> Create Shop QR
              </button>
            </div>
            {reqPayloadJson && (
              <div className="pt-2 text-center">
                <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-3">
                  <QRCodeSVG value={reqPayloadJson} size={140} />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-3xl border border-sky-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-sky-800">
                <WifiOff className="h-3.5 w-3.5" /> Verify Customer Receipt & Play Soundbox
              </span>
              <button
                onClick={() => startCameraScan('COLLECT')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700"
              >
                <Camera className="h-3 w-3" /> Scan
              </button>
            </div>

            <button
              onClick={verifyMerchantReceiptOffline}
              disabled={!receiptVerifyInput}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-sky-700 disabled:opacity-45"
            >
              <Volume2 className="h-4 w-4" />
              {receiptVerifyInput ? 'Confirm Receipt & Play Soundbox' : 'Pay in Tab 1 first to verify receipt'}
            </button>

            {merchantResult && (
              <div
                className={`rounded-xl border p-2.5 text-xs font-medium ${
                  merchantResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {merchantResult.msg}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
