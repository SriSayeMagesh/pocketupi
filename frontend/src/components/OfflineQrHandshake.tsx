import React, { useEffect, useRef, useState } from 'react';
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
  Store,
  VideoOff,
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

interface ParsedRequest {
  payee_vpa: string;
  payee_name: string;
  bank: string;
  amount: number;
  portion: string;
  req_nonce: string;
  ts: string;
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

  // Receiver / Merchant Dynamic Multi-Part QR state (generated 100% offline)
  const [reqAmount, setReqAmount] = useState('120');
  const [reqPortion, setReqPortion] = useState('Kirana Groceries');
  const [reqPayloadStr, setReqPayloadStr] = useState<string>('');
  const [receiptVerifyInput, setReceiptVerifyInput] = useState('');
  const [merchantResult, setMerchantResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Payer Scanner & Receipt QR state
  const [scannedRequestInput, setScannedRequestInput] = useState('');
  const [parsedReq, setParsedReq] = useState<ParsedRequest | null>(null);
  const [payPin, setPayPin] = useState('1112');
  const [generatedReceiptQr, setGeneratedReceiptQr] = useState('');
  const [payError, setPayError] = useState('');

  // Real Camera Scanner Lifecycle
  const [scanTarget, setScanTarget] = useState<'PAY' | 'COLLECT' | null>(null);
  const [cameraError, setCameraError] = useState('');
  const qrInstanceRef = useRef<any>(null);

  const localSpent = pendingVouchers
    .filter((v) => v.mode === 'OFFLINE_QR' && !v.synced)
    .reduce((a, b) => a + b.amount, 0);
  const availableOffline = Math.max(0, wallet.balances.offline_vault_balance - localSpent);

  const stopCamera = async () => {
    const inst = qrInstanceRef.current;
    qrInstanceRef.current = null;
    if (inst) {
      try {
        await inst.stop();
      } catch {
        // Ignore if already stopped
      }
      try {
        inst.clear();
      } catch {
        // Ignore
      }
    }
    setScanTarget(null);
  };

  useEffect(() => {
    if (!scanTarget) return;
    let cancelled = false;

    const startScanner = async () => {
      setCameraError('');
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled) return;

        // Wait one animation frame so #qr-reader-box has real dimensions
        await new Promise((r) => requestAnimationFrame(r));
        const el = document.getElementById('qr-reader-box');
        if (!el || cancelled) return;

        const qr = new Html5Qrcode('qr-reader-box', { verbose: false });
        qrInstanceRef.current = qr;

        let cameraConfig: string | { facingMode: string } = { facingMode: 'environment' };
        try {
          const cameras = await Html5Qrcode.getCameras();
          if (cameras && cameras.length > 0) {
            const backCam = cameras.find((c) => /back|rear|environment/i.test(c.label));
            cameraConfig = (backCam || cameras[0]).id;
          }
        } catch {
          // Fallback to facingMode: environment
        }

        await qr.start(
          cameraConfig,
          { fps: 12, qrbox: { width: 220, height: 220 }, aspectRatio: 1.0 },
          async (decodedText) => {
            if (cancelled) return;
            await stopCamera();
            if (scanTarget === 'PAY') {
              parseRequestStr(decodedText);
            } else {
              setReceiptVerifyInput(decodedText);
              verifyMerchantReceiptOffline(decodedText);
            }
          },
          () => {}
        );
      } catch (err: any) {
        if (!cancelled) {
          setCameraError(
            err?.message?.includes('Permission')
              ? 'Camera permission denied. Allow camera access in browser settings and retry.'
              : 'Camera unavailable on this device/HTTP context — use HTTPS on phone or tap "Demo ₹120 Shop QR".'
          );
          setScanTarget(null);
        }
      }
    };

    startScanner();
    return () => {
      cancelled = true;
      if (qrInstanceRef.current) {
        qrInstanceRef.current.stop().catch(() => {});
        qrInstanceRef.current = null;
      }
    };
  }, [scanTarget]);

  const generateMerchantRequest = (amtOverride?: string, portionOverride?: string) => {
    const finalAmt = Number(amtOverride ?? reqAmount) || 100;
    const finalPortion = (portionOverride ?? reqPortion).trim() || 'Shop Purchase';
    // Compact multi-part QR: Standard user portion (u, n, b) + Dynamic payment portion (a, p, id, t)
    const compactPayload = {
      k: 'PKT1_REQ',
      u: user.vpa,
      n: user.full_name,
      b: user.sponsor_bank,
      a: finalAmt,
      p: finalPortion,
      id: crypto.randomUUID().slice(0, 8),
      t: new Date().toISOString(),
    };
    setReqPayloadStr(JSON.stringify(compactPayload));
  };

  // Auto-generate initial Dynamic QR on Collect tab so it's immediately scannable offline
  useEffect(() => {
    if (tab === 'COLLECT' && !reqPayloadStr) {
      generateMerchantRequest();
    }
  }, [tab]);

  const loadSampleMerchantQr = () => {
    const sample = {
      k: 'PKT1_REQ',
      u: user.vpa === 'babu.mart@pocketupi' ? 'samosa@okicici' : 'babu.mart@pocketupi',
      n: user.vpa === 'babu.mart@pocketupi' ? 'Samosa Singh' : 'Babu Bhaiya Mart',
      b: user.vpa === 'babu.mart@pocketupi' ? 'ICICI' : 'SBI',
      a: 120,
      p: 'Chai & Kirana Ration',
      id: crypto.randomUUID().slice(0, 8),
      t: new Date().toISOString(),
    };
    const str = JSON.stringify(sample);
    setScannedRequestInput(str);
    parseRequestStr(str);
  };

  const parseRequestStr = (raw: string) => {
    setScannedRequestInput(raw);
    try {
      const obj = JSON.parse(raw);
      if (obj.k === 'PKT1_REQ') {
        setParsedReq({
          payee_vpa: obj.u,
          payee_name: obj.n,
          bank: obj.b || 'UPI',
          amount: Number(obj.a),
          portion: obj.p || 'Offline Payment',
          req_nonce: obj.id,
          ts: obj.t,
        });
        setPayError('');
        return;
      }
      if (obj.type === 'POCKETUPI_OFFLINE_REQ') {
        setParsedReq({
          payee_vpa: obj.payee_vpa,
          payee_name: obj.payee_name,
          bank: 'UPI',
          amount: Number(obj.amount),
          portion: obj.portion || 'Offline Payment',
          req_nonce: obj.req_nonce,
          ts: obj.ts,
        });
        setPayError('');
        return;
      }
      throw new Error('Not a PocketUPI Request QR');
    } catch (e: any) {
      setParsedReq(null);
      setPayError(e.message || 'Invalid QR format');
    }
  };

  const executeOfflineSignAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');
    if (!parsedReq) {
      setPayError('Scan a Receiver QR or tap Demo ₹120 Shop QR first.');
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
      note: parsedReq.portion || '2-Way Offline QR',
      created_offline_at: createdAt,
      synced: false,
    };

    devState.counter = nextCounter;
    devState.lastLedgerHash = payloadHash;
    await saveDeviceKeyState(devState);
    await saveOfflineVoucher(voucher);

    // Compact Receipt QR for fast 2nd-phone camera scanning
    const compactReceipt = {
      k: 'PKT1_RCPT',
      tx: txRef,
      fr: user.vpa,
      to: parsedReq.payee_vpa,
      tn: parsedReq.payee_name,
      a: amt,
      p: parsedReq.portion,
      c: nextCounter,
      n: nonce,
      t: createdAt,
      ph: payloadHash,
      pv: prevHash,
      s: signatureB64,
      pk: devState.publicKeySpki,
    };
    const receiptQrPayload = JSON.stringify(compactReceipt);
    setGeneratedReceiptQr(receiptQrPayload);
    setReceiptVerifyInput(receiptQrPayload);
    playGpaySuccessSound();
    await onComplete();
  };

  const verifyMerchantReceiptOffline = async (overrideRaw?: string) => {
    setMerchantResult(null);
    const raw = (overrideRaw ?? receiptVerifyInput).trim();
    if (!raw) return;
    try {
      const obj = JSON.parse(raw);
      let voucherData: OfflineVoucherRecord;

      if (obj.k === 'PKT1_RCPT') {
        voucherData = {
          tx_ref: obj.tx,
          idempotency_key: `IDEM-${obj.tx}`,
          user_id: user.id,
          payer_vpa: obj.fr,
          payee_vpa: obj.to,
          payee_name: obj.tn || user.full_name,
          amount: Number(obj.a),
          mode: 'OFFLINE_QR',
          status: 'Recorded Offline',
          device_fingerprint: 'PEER-DEVICE',
          offline_counter: Number(obj.c),
          nonce: obj.n,
          payload_hash: obj.ph,
          prev_hash: obj.pv,
          signature_b64: obj.s,
          public_key_spki: obj.pk,
          note: obj.p || '2-Way Offline QR',
          created_offline_at: obj.t,
          synced: false,
        };
      } else if (obj.type === 'POCKETUPI_OFFLINE_RECEIPT') {
        voucherData = obj as OfflineVoucherRecord;
      } else {
        throw new Error('Scan a valid PocketUPI Payment Receipt QR');
      }

      const canonical = canonicalOfflineMessage(
        voucherData.prev_hash || '',
        voucherData.payer_vpa,
        voucherData.payee_vpa,
        Number(voucherData.amount),
        Number(voucherData.offline_counter),
        voucherData.nonce,
        voucherData.created_offline_at
      );
      const recomputedHash = await sha256Hex(canonical);
      if (recomputedHash !== voucherData.payload_hash) {
        throw new Error('Receipt tampered — verification failed!');
      }
      const sigOk = await verifyOfflineSignature(
        voucherData.public_key_spki || '',
        canonical,
        voucherData.signature_b64 || ''
      );
      if (!sigOk) {
        throw new Error('Digital seal invalid!');
      }
      await saveMerchantOfflineReceipt(voucherData);
      playGpaySuccessSound();
      setMerchantResult({
        ok: true,
        msg: `Verified Offline! ₹${voucherData.amount} (${voucherData.note}) from ${voucherData.payer_vpa} • Counter #${voucherData.offline_counter}`,
      });
      setTimeout(() => {
        speakSoundbox(`Rupees ${voucherData.amount} received via PocketUPI`);
      }, 300);
    } catch (e: any) {
      setMerchantResult({ ok: false, msg: e.message || 'Verification failed' });
    }
  };

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => {
              stopCamera();
              onBack();
            }}
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 shadow-xs"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">2-Device Offline QR</h2>
            <p className="text-[11px] font-medium text-teal-700">Dynamic multi-part QR • Real camera scanner</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
          <Lock className="h-3 w-3" /> ₹{availableOffline.toFixed(0)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-slate-100 p-1 text-xs">
        <button
          onClick={() => {
            stopCamera();
            setTab('PAY');
          }}
          className={`rounded-xl py-2 font-bold transition ${tab === 'PAY' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'}`}
        >
          1. Scan & Pay (Payer)
        </button>
        <button
          onClick={() => {
            stopCamera();
            setTab('COLLECT');
          }}
          className={`rounded-xl py-2 font-bold transition ${
            tab === 'COLLECT' ? 'bg-white text-teal-700 shadow-xs' : 'text-slate-600'
          }`}
        >
          2. Receive QR (Shop)
        </button>
      </div>

      {/* Live Camera Viewport (Mounted & Visible Whenever Active) */}
      {scanTarget && (
        <div className="space-y-2 rounded-3xl border-2 border-[#1A73E8] bg-slate-950 p-3 text-center">
          <div className="flex items-center justify-between text-xs text-white">
            <span className="font-bold">
              {scanTarget === 'PAY' ? 'Point Camera at Receiver QR' : 'Point Camera at Payer Receipt QR'}
            </span>
            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white"
            >
              <VideoOff className="h-3.5 w-3.5" /> Stop
            </button>
          </div>
          <div id="qr-reader-box" className="mx-auto w-full max-w-[290px] overflow-hidden rounded-2xl bg-black" />
        </div>
      )}

      {cameraError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs font-medium text-amber-900">
          {cameraError}
        </div>
      )}

      {tab === 'PAY' ? (
        <div className="space-y-3">
          {!generatedReceiptQr ? (
            <>
              <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="text-xs font-bold text-slate-800">Step 1: Scan Receiver&apos;s Dynamic QR</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setScanTarget('PAY')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1A73E8] py-2.5 text-xs font-bold text-white shadow-xs hover:bg-blue-700"
                  >
                    <Camera className="h-4 w-4" /> Scan with Camera
                  </button>
                  <button
                    type="button"
                    onClick={loadSampleMerchantQr}
                    className="rounded-xl border border-emerald-200 bg-emerald-50 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    Demo ₹120 Shop QR
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowTechPayload(!showTechPayload)}
                  className="flex w-full items-center justify-between pt-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600"
                >
                  <span>Paste QR Payload Manually (Optional)</span>
                  {showTechPayload ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
                {showTechPayload && (
                  <textarea
                    rows={2}
                    value={scannedRequestInput}
                    onChange={(e) => parseRequestStr(e.target.value)}
                    placeholder="Paste Receiver QR JSON..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2 font-mono text-[10px] text-slate-700"
                  />
                )}
              </div>

              {payError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{payError}</div>
              )}

              {parsedReq && (
                <form onSubmit={executeOfflineSignAndPay} className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Standard User Info ({parsedReq.bank})
                      </div>
                      <div className="text-sm font-extrabold text-slate-900">{parsedReq.payee_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{parsedReq.payee_vpa}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#1A73E8]">Dynamic Portion</div>
                      <div className="tabular-nums text-2xl font-extrabold text-slate-900">₹{parsedReq.amount}</div>
                      <div className="text-[11px] font-semibold text-slate-600">{parsedReq.portion}</div>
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
                Paid! Let Receiver Scan This Signed Receipt QR
              </div>
              <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                <QRCodeSVG value={generatedReceiptQr} size={190} level="M" />
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">
                Receiver scans this QR with Phone 2 (even offline) to verify your digital signature & play Soundbox!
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
          {/* Dynamic Multi-Part Offline QR Generator */}
          <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">Dynamic Multi-Part Offline QR</span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                Generated Offline
              </span>
            </div>

            {/* Standard Fixed User Portion */}
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]">
              <div className="text-[10px] font-bold uppercase text-slate-400">Standard Portion (Fixed User Info)</div>
              <div className="font-bold text-slate-800">
                {user.full_name} • <span className="font-mono text-emerald-700">{user.vpa}</span> ({user.sponsor_bank})
              </div>
            </div>

            {/* Dynamic Amount & Portion */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[10px] font-bold text-slate-500">Amount (₹)</label>
                <input
                  type="number"
                  value={reqAmount}
                  onChange={(e) => {
                    setReqAmount(e.target.value);
                    generateMerchantRequest(e.target.value, reqPortion);
                  }}
                  className="tabular-nums w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-extrabold text-slate-900"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-[10px] font-bold text-slate-500">Dynamic Portion / Item</label>
                <input
                  value={reqPortion}
                  onChange={(e) => {
                    setReqPortion(e.target.value);
                    generateMerchantRequest(reqAmount, e.target.value);
                  }}
                  placeholder="e.g. Milk & Bread"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                />
              </div>
            </div>

            {/* Quick Portion Presets */}
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { a: '50', p: 'Chai & Samosa' },
                { a: '120', p: 'Kirana Groceries' },
                { a: '250', p: 'Monthly Ration' },
              ].map((preset) => (
                <button
                  key={preset.p}
                  type="button"
                  onClick={() => {
                    setReqAmount(preset.a);
                    setReqPortion(preset.p);
                    generateMerchantRequest(preset.a, preset.p);
                  }}
                  className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:border-emerald-400"
                >
                  ₹{preset.a} • {preset.p}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => generateMerchantRequest()}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white"
            >
              <QrCode className="h-3.5 w-3.5" /> Refresh Dynamic QR (₹{reqAmount || 0})
            </button>

            {reqPayloadStr && (
              <div className="pt-1 text-center">
                <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                  <QRCodeSVG value={reqPayloadStr} size={175} level="M" />
                </div>
                <div className="mt-1 text-[10px] font-semibold text-slate-500">
                  Contains: {user.vpa} + ₹{reqAmount} ({reqPortion})
                </div>
              </div>
            )}
          </div>

          {/* Receiver Camera Verification of Payer's Receipt QR */}
          <div className="space-y-2.5 rounded-3xl border border-sky-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-sky-800">
                <WifiOff className="h-3.5 w-3.5" /> Scan Customer&apos;s Receipt QR
              </span>
              <Store className="h-4 w-4 text-sky-600" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScanTarget('COLLECT')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-sky-700"
              >
                <Camera className="h-4 w-4" /> Scan Receipt QR
              </button>
              <button
                type="button"
                onClick={() => verifyMerchantReceiptOffline()}
                disabled={!receiptVerifyInput}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-200 bg-sky-50 py-2.5 text-xs font-bold text-sky-800 disabled:opacity-45"
              >
                <Volume2 className="h-3.5 w-3.5" /> Verify Last
              </button>
            </div>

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
