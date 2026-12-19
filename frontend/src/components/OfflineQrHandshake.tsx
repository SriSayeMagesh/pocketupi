import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  Bluetooth,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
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
  decompressSpki,
  encodeCompactBearerQr,
  playGpaySuccessSound,
  sha256Hex,
  signCanonicalMessage,
  speakSoundbox,
  verifyOfflineSignature,
} from '../lib/crypto';
import {
  getMerchantOfflineReceipts,
  getOrCreateDeviceKeyState,
  saveDeviceKeyState,
  saveMerchantOfflineReceipt,
  saveOfflineVoucher,
} from '../lib/indexedDb';
import { addBlock } from '../lib/chain';
import type { DemoUserSummary, OfflineVoucherRecord, UserProfile, WalletSummary } from '../types';
import { OfflineChain } from './Upgrades';

interface Props {
  user: UserProfile;
  wallet: WalletSummary;
  demoUsers?: DemoUserSummary[];
  pendingVouchers: OfflineVoucherRecord[];
  bluetoothOn?: boolean;
  peerBluetoothOn?: boolean;
  askBluetooth?: () => void;
  onToggleBluetooth?: () => void;
  onNotify?: (msg: string) => void;
  initialTab?: 'PAY' | 'COLLECT';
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
  demoUsers = [],
  pendingVouchers,
  bluetoothOn = false,
  peerBluetoothOn = false,
  askBluetooth,
  onToggleBluetooth,
  onNotify,
  initialTab,
  onBack,
  onComplete,
}) => {
  const bothBtOn = bluetoothOn && peerBluetoothOn;
  const [tab, setTab] = useState<'PAY' | 'COLLECT'>(initialTab || (user.role === 'consumer' ? 'PAY' : 'COLLECT'));
  const peerUser = demoUsers.find((u) => u.id !== user.id);
  const peerVpa = peerUser?.vpa || (user.vpa === 'chintu@pocketbank' ? 'babu.mart@pocketupi' : 'chintu@pocketbank');
  const peerName = peerUser?.full_name || (user.vpa === 'chintu@pocketbank' ? 'Babu Bhaiya Mart' : 'Chaiwala Chintu');
  const [showTechPayload, setShowTechPayload] = useState(false);

  // Receiver / Shopkeeper Dynamic Multi-Part QR & Claimed Receipts
  const [reqAmount, setReqAmount] = useState('120');
  const [reqPortion, setReqPortion] = useState('Kirana Groceries');
  const [reqPayloadStr, setReqPayloadStr] = useState<string>('');
  const [receiptVerifyInput, setReceiptVerifyInput] = useState('');
  const [merchantResult, setMerchantResult] = useState<{
    ok: boolean;
    msg: string;
    amount?: number;
    payer?: string;
  } | null>(null);
  const [claimedList, setClaimedList] = useState<OfflineVoucherRecord[]>([]);

  // Payer Scanner / Bearer QR state
  const [scannedRequestInput, setScannedRequestInput] = useState('');
  const [parsedReq, setParsedReq] = useState<ParsedRequest | null>(null);
  const [bearerAmt, setBearerAmt] = useState('120');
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

  const refreshClaimed = async () => {
    const list = await getMerchantOfflineReceipts(user.vpa);
    setClaimedList(list);
  };

  useEffect(() => {
    refreshClaimed();
  }, [user.vpa]);

  const stopCamera = async () => {
    const inst = qrInstanceRef.current;
    qrInstanceRef.current = null;
    if (inst) {
      try {
        await inst.stop();
      } catch {
        // Ignore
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
          // Fallback
        }

        await qr.start(
          cameraConfig,
          { fps: 12, qrbox: { width: 230, height: 230 } },
          async (decodedText) => {
            if (cancelled) return;
            await stopCamera();
            if (scanTarget === 'PAY') {
              // If user scanned a P2 payment QR while on Pay tab, switch or handle
              if (decodedText.startsWith('P2|')) {
                setTab('COLLECT');
                setReceiptVerifyInput(decodedText);
                await verifyMerchantReceiptOffline(decodedText);
              } else {
                parseRequestStr(decodedText);
              }
            } else {
              setReceiptVerifyInput(decodedText);
              await verifyMerchantReceiptOffline(decodedText);
            }
          },
          () => {}
        );
      } catch (err: any) {
        if (!cancelled) {
          setCameraError(
            err?.message?.includes('Permission')
              ? 'Camera permission denied. Allow camera access in browser settings and retry.'
              : 'Camera unavailable on this device/HTTP context — use HTTPS on phone or Paste QR Payload.'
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
    // Ultra-compact pipe format for Request QR too: R2|vpa|name|bank|amt|portion|id|ts
    const compactReq = [
      'R2',
      user.vpa,
      user.full_name,
      user.sponsor_bank,
      finalAmt.toFixed(2),
      finalPortion,
      crypto.randomUUID().slice(0, 8),
      new Date().toISOString(),
    ].join('|');
    setReqPayloadStr(compactReq);
  };

  useEffect(() => {
    if (tab === 'COLLECT' && !reqPayloadStr) {
      generateMerchantRequest();
    }
  }, [tab]);

  const loadSampleMerchantQr = () => {
    const targetVpa = user.vpa === 'babu.mart@pocketupi' ? 'samosa@okicici' : 'babu.mart@pocketupi';
    const targetName = user.vpa === 'babu.mart@pocketupi' ? 'Samosa Singh' : 'Babu Bhaiya Mart';
    const targetBank = user.vpa === 'babu.mart@pocketupi' ? 'ICICI' : 'SBI';
    const sample = ['R2', targetVpa, targetName, targetBank, '120.00', 'Chai & Kirana', 'DEMO1234', new Date().toISOString()].join('|');
    setScannedRequestInput(sample);
    parseRequestStr(sample);
  };

  const parseRequestStr = (raw: string) => {
    const trimmed = raw.trim();
    setScannedRequestInput(trimmed);
    try {
      if (trimmed.startsWith('R2|')) {
        const parts = trimmed.split('|');
        setParsedReq({
          payee_vpa: parts[1],
          payee_name: parts[2],
          bank: parts[3] || 'UPI',
          amount: Number(parts[4]),
          portion: parts[5] || 'Offline Payment',
          req_nonce: parts[6],
          ts: parts[7],
        });
        setPayError('');
        return;
      }
      const obj = JSON.parse(trimmed);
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
      throw new Error('Not a PocketUPI Request QR');
    } catch (e: any) {
      setParsedReq(null);
      setPayError(e.message || 'Invalid QR format');
    }
  };

  const signAndGeneratePayQr = async (targetVpa: string, targetName: string, amt: number, portion: string) => {
    setPayError('');
    if (!bluetoothOn) {
      setPayError(`Turn ON Bluetooth first to connect with ${peerVpa} and pay offline.`);
      askBluetooth?.();
      return;
    }
    if (payPin !== '1112') {
      setPayError('Incorrect PIN (use 1112).');
      return;
    }
    if (!amt || amt <= 0) {
      setPayError('Enter a valid amount.');
      return;
    }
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
    const nonce = crypto.randomUUID().slice(0, 12);
    const createdAt = new Date().toISOString();
    const txRef = `PKT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const canonicalMsg = canonicalOfflineMessage(prevHash, user.vpa, targetVpa, amt, nextCounter, nonce, createdAt);
    const payloadHash = await sha256Hex(canonicalMsg);
    const signatureB64 = await signCanonicalMessage(devState.privateKey, canonicalMsg);

    const voucher: OfflineVoucherRecord = {
      tx_ref: txRef,
      idempotency_key: `IDEM-${txRef}-${nonce.slice(0, 6)}`,
      user_id: user.id,
      payer_vpa: user.vpa,
      payee_vpa: targetVpa,
      payee_name: targetName,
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
      note: portion,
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
      payee_vpa: targetVpa,
      amount: amt,
      counter: nextCounter,
      nonce,
      created_offline_at: createdAt,
      prev_hash: prevHash,
      signature_b64: signatureB64,
      public_key_spki: devState.publicKeySpki,
    });

    setGeneratedReceiptQr(compactQr);
    setReceiptVerifyInput(compactQr);
    playGpaySuccessSound();
    await onComplete();
  };

  const verifyMerchantReceiptOffline = async (overrideRaw?: string) => {
    setMerchantResult(null);
    const raw = (overrideRaw ?? receiptVerifyInput).trim();
    if (!raw) return;
    try {
      let voucherData: OfflineVoucherRecord;

      if (raw.startsWith('P2|')) {
        // Ultra-compact format: P2|tx|payer_vpa|payee_vpa|amt|ctr|nonce|ts|prev_hash|sig|pk_short
        const parts = raw.split('|');
        if (parts.length < 11) throw new Error('Incomplete PocketUPI QR code.');
        const [, tx_ref, payer_vpa, qr_payee_vpa, amtStr, ctrStr, nonce, created_offline_at, prev_hash, signature_b64, pkShort] = parts;
        const fullSpki = decompressSpki(pkShort);
        const amt = Number(amtStr);
        const ctr = Number(ctrStr);

        const canonical = canonicalOfflineMessage(prev_hash, payer_vpa, qr_payee_vpa, amt, ctr, nonce, created_offline_at);
        const sigOk = await verifyOfflineSignature(fullSpki, canonical, signature_b64);
        if (!sigOk) throw new Error('Invalid digital signature — QR tampered!');
        const recomputedHash = await sha256Hex(canonical);

        // If QR was generated without a UPI ID (ANY_BEARER), bind it to THIS receiver's account!
        const claimedPayeeVpa = qr_payee_vpa === 'ANY_BEARER' ? user.vpa : qr_payee_vpa;

        voucherData = {
          tx_ref,
          idempotency_key: `CLAIM-${tx_ref}`,
          user_id: user.id,
          payer_vpa,
          payee_vpa: claimedPayeeVpa,
          payee_name: user.full_name,
          amount: amt,
          mode: 'OFFLINE_QR',
          status: 'Recorded Offline',
          device_fingerprint: 'PEER-DEVICE',
          offline_counter: ctr,
          nonce,
          payload_hash: recomputedHash,
          prev_hash,
          signature_b64,
          public_key_spki: fullSpki,
          note: qr_payee_vpa === 'ANY_BEARER' ? 'Open Bearer QR Claimed' : '2-Way Offline QR',
          created_offline_at,
          synced: false,
        };
      } else {
        const obj = JSON.parse(raw);
        if (obj.k === 'PKT1_RCPT') {
          voucherData = {
            tx_ref: obj.tx,
            idempotency_key: `CLAIM-${obj.tx}`,
            user_id: user.id,
            payer_vpa: obj.fr,
            payee_vpa: obj.to === 'ANY_BEARER' ? user.vpa : obj.to,
            payee_name: user.full_name,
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
          const canonical = canonicalOfflineMessage(
            voucherData.prev_hash || '',
            voucherData.payer_vpa,
            obj.to,
            Number(voucherData.amount),
            Number(voucherData.offline_counter),
            voucherData.nonce,
            voucherData.created_offline_at
          );
          const sigOk = await verifyOfflineSignature(voucherData.public_key_spki || '', canonical, voucherData.signature_b64 || '');
          if (!sigOk) throw new Error('Digital seal invalid!');
        } else {
          throw new Error('Scan a valid PocketUPI Payment QR');
        }
      }

      await saveMerchantOfflineReceipt(voucherData);
      await addBlock('RECEIVED', {
        tx_ref: voucherData.tx_ref,
        payer_vpa: voucherData.payer_vpa,
        payee_vpa: voucherData.payee_vpa,
        amount: voucherData.amount,
      });
      await refreshClaimed();
      playGpaySuccessSound();
      const queueMsg = `₹${voucherData.amount} received in queue from ${voucherData.payer_vpa} (Payment Initiated — awaiting online sync)`;
      onNotify?.(queueMsg);
      setMerchantResult({
        ok: true,
        amount: voucherData.amount,
        payer: voucherData.payer_vpa,
        msg: queueMsg,
      });
      setTimeout(() => {
        speakSoundbox(`Rupees ${voucherData.amount} received. Waiting for network to credit your account.`);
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
            <p className="text-[11px] font-medium text-teal-700">Works with any account • Zero internet</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
          <Lock className="h-3 w-3" /> ₹{availableOffline.toFixed(0)}
        </span>
      </div>

      {/* Bluetooth Connection Banner in QR Scanner Mode */}
      <div
        className={`flex items-center justify-between gap-2 rounded-2xl border p-2.5 shadow-xs ${
          bothBtOn
            ? 'border-blue-200 bg-blue-50/80 text-blue-950'
            : bluetoothOn
              ? 'border-sky-200 bg-sky-50/80 text-sky-950'
              : 'border-amber-200 bg-amber-50/80 text-amber-950'
        }`}
      >
        <div className="flex items-center gap-2">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              bothBtOn
                ? 'bg-[#1A73E8] text-white'
                : bluetoothOn
                  ? 'bg-sky-600 text-white'
                  : 'bg-amber-200 text-amber-900'
            }`}
          >
            <Bluetooth className="h-4 w-4" />
          </span>
          <div>
            {bothBtOn ? (
              <>
                <div className="text-[11px] font-extrabold text-blue-950">Connected with {peerVpa}</div>
                <div className="text-[10px] font-medium text-blue-800">
                  Bluetooth Mesh ({peerName}) • Standby until internet returns
                </div>
              </>
            ) : bluetoothOn ? (
              <>
                <div className="text-[11px] font-extrabold text-sky-950">Bluetooth ON — Waiting for {peerName}</div>
                <div className="text-[10px] font-medium text-sky-800">
                  Turn on {peerName}&apos;s Bluetooth ({peerVpa}) to pair
                </div>
              </>
            ) : (
              <>
                <div className="text-[11px] font-extrabold text-amber-950">Bluetooth is OFF</div>
                <div className="text-[10px] font-medium text-amber-800">
                  Turn ON Bluetooth to connect with {peerVpa}
                </div>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => (onToggleBluetooth ? onToggleBluetooth() : askBluetooth?.())}
          className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-extrabold shadow-xs ${
            bothBtOn
              ? 'border border-blue-300 bg-white text-blue-800'
              : bluetoothOn
                ? 'border border-sky-300 bg-white text-sky-800'
                : 'bg-[#1A73E8] text-white'
          }`}
        >
          {bluetoothOn ? 'BT ON ✓' : 'Turn ON'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-slate-100 p-1 text-xs">
        <button
          onClick={() => {
            stopCamera();
            setTab('PAY');
          }}
          className={`rounded-xl py-2 font-bold transition ${tab === 'PAY' ? 'bg-white text-[#1A73E8] shadow-xs' : 'text-slate-600'}`}
        >
          1. Pay / Generate QR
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
          2. Receive &amp; Scan
        </button>
      </div>

      {scanTarget && (
        <div className="space-y-2 rounded-3xl border-2 border-[#1A73E8] bg-slate-950 p-3 text-center">
          <div className="flex items-center justify-between text-xs text-white">
            <span className="font-bold">
              {scanTarget === 'PAY' ? 'Scan Receiver QR' : 'Scan Sender Payment QR'}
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
              {/* Direct No-UPI-ID Bearer QR Generator */}
              <div className="space-y-2.5 rounded-3xl border border-emerald-200 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-900">Option A: Generate Pay QR (No UPI ID Needed)</span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Any Receiver</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="1"
                    max={wallet.limits.per_txn_limit}
                    value={bearerAmt}
                    onChange={(e) => setBearerAmt(e.target.value)}
                    placeholder="Amount ₹"
                    className="tabular-nums rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-extrabold text-slate-900"
                  />
                  <input
                    type="password"
                    maxLength={6}
                    value={payPin}
                    onChange={(e) => setPayPin(e.target.value)}
                    placeholder="PIN (1112)"
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm tracking-widest text-slate-900"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => signAndGeneratePayQr('ANY_BEARER', 'Any Receiver', Number(bearerAmt), 'Open Bearer QR')}
                  className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
                >
                  <QrCode className="h-4 w-4" /> Generate ₹{bearerAmt || 0} QR for Receiver to Scan
                </button>
              </div>

              {/* Or Scan Receiver Request QR */}
              <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="text-xs font-bold text-slate-800">Option B: Scan Receiver&apos;s Request QR</div>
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
                    className="rounded-xl border border-blue-200 bg-blue-50 py-2.5 text-xs font-bold text-[#1A73E8]"
                  >
                    Demo ₹120 Shop QR
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowTechPayload(!showTechPayload)}
                  className="flex w-full items-center justify-between pt-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600"
                >
                  <span>Paste QR Payload Manually</span>
                  {showTechPayload ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
                {showTechPayload && (
                  <textarea
                    rows={2}
                    value={scannedRequestInput}
                    onChange={(e) => parseRequestStr(e.target.value)}
                    placeholder="Paste Receiver QR..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2 font-mono text-[10px] text-slate-700"
                  />
                )}
              </div>

              {payError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{payError}</div>
              )}

              {parsedReq && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    signAndGeneratePayQr(parsedReq.payee_vpa, parsedReq.payee_name, parsedReq.amount, parsedReq.portion);
                  }}
                  className="space-y-3 rounded-3xl border border-emerald-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Receiver ({parsedReq.bank})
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
                  <button
                    type="submit"
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1A73E8] py-3 text-sm font-bold text-white shadow-sm"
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
                Payment QR Ready! Ask Receiver to Scan
              </div>
              <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                <QRCodeSVG value={generatedReceiptQr} size={220} level="L" />
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">
                Works on <strong>any receiver account</strong> (Babu, Samosa, etc.). Waiting for network on both phones to settle!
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
          {/* Receiver Scans Payer's Payment QR */}
          <div className="space-y-2.5 rounded-3xl border border-sky-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-sky-900">
                <WifiOff className="h-3.5 w-3.5 text-sky-600" /> Scan Sender&apos;s Payment QR
              </span>
              <Store className="h-4 w-4 text-sky-600" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScanTarget('COLLECT')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-sky-700"
              >
                <Camera className="h-4 w-4" /> Scan with Camera
              </button>
              <button
                type="button"
                onClick={() => verifyMerchantReceiptOffline()}
                disabled={!receiptVerifyInput}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-200 bg-sky-50 py-2.5 text-xs font-bold text-sky-800 disabled:opacity-45"
              >
                <Volume2 className="h-3.5 w-3.5" /> Verify Pasted
              </button>
            </div>

            {merchantResult && (
              <div
                className={`space-y-2 rounded-2xl border p-3.5 text-xs ${
                  merchantResult.ok
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                <div className="flex items-center justify-between font-extrabold">
                  <span>{merchantResult.msg}</span>
                  {merchantResult.ok && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                </div>
                {merchantResult.ok && (
                  <>
                    <div className="rounded-xl bg-white/90 px-3 py-2 text-[11px] font-bold text-emerald-800">
                      Be worry free — the sender can&apos;t cancel the payment at any cost, so your money is safe.
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>Waiting for network from both sender &amp; receiver. Amount credits automatically when Online!</span>
                    </div>
                  </>
                )}
              </div>
            )}

            {claimedList.filter((c) => !c.synced).length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] font-bold uppercase text-slate-400">
                  Received Offline (Waiting for Network Settlement)
                </div>
                {claimedList
                  .filter((c) => !c.synced)
                  .map((c) => (
                    <div key={c.tx_ref} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-[11px]">
                      <div>
                        <div className="font-bold text-slate-800">From {c.payer_vpa}</div>
                        <div className="text-[10px] text-amber-700">Waiting for Online sync</div>
                      </div>
                      <span className="font-extrabold text-emerald-700">+₹{c.amount}</span>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* Receiver's Own Request QR (Multi-Part Standard + Dynamic) */}
          <div className="space-y-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">Or Show Your Dynamic Request QR</span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Offline</span>
            </div>

            <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]">
              <div className="text-[10px] font-bold uppercase text-slate-400">Standard Portion</div>
              <div className="font-bold text-slate-800">
                {user.full_name} • <span className="font-mono text-emerald-700">{user.vpa}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                value={reqAmount}
                onChange={(e) => {
                  setReqAmount(e.target.value);
                  generateMerchantRequest(e.target.value, reqPortion);
                }}
                className="tabular-nums rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-extrabold text-slate-900"
              />
              <input
                value={reqPortion}
                onChange={(e) => {
                  setReqPortion(e.target.value);
                  generateMerchantRequest(reqAmount, e.target.value);
                }}
                className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
              />
            </div>

            {reqPayloadStr && (
              <div className="pt-1 text-center">
                <div className="mx-auto inline-block rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                  <QRCodeSVG value={reqPayloadStr} size={185} level="L" />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <OfflineChain user={user} />
    </div>
  );
};
