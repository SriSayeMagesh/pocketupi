import React, { useEffect, useRef, useState } from 'react';
import { canonicalOfflineMessage, speakSoundbox, verifyOfflineSignature } from '../lib/crypto';
import { api } from '../lib/api';
import { addBlock, chainIntact, getChain, type Block } from '../lib/chain';
import { getMerchantReceipts, getOfflineVouchers, saveMerchantOfflineReceipt, saveOfflineVoucher } from '../lib/indexedDb';

const card = 'rounded-3xl border border-slate-200 bg-white p-3 text-xs text-slate-900';
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function DemoGuide({ wallet, history, vouchers, online }: any) {
  const [run, setRun] = useState(0);
  const [done, setDone] = useState([false, false, false, false]);
  const base = useRef({ at: Date.now(), vault: wallet.balances.offline_vault_balance });
  const skip = ['VAULT_LOAD', 'OFFLINE_QR', 'QUEUED_UPI', 'AGENT_CASHIN'];
  useEffect(() => {
    base.current = { at: Date.now(), vault: wallet.balances.offline_vault_balance };
    setDone([false, false, false, false]);
  }, [run]);
  useEffect(() => {
    const { at, vault } = base.current;
    const fresh = (d: string) => new Date(d).getTime() >= at;
    const offline = vouchers.filter((v: any) => v.mode === 'OFFLINE_QR' && fresh(v.created_offline_at));
    setDone((d) => {
      const next = [
        d[0] || wallet.balances.offline_vault_balance > vault,
        d[1] || history.some((t: any) => !skip.includes(t.mode) && fresh(t.created_at)),
        d[2] || offline.length > 0,
        d[3] || (d[2] && online && !vouchers.some((v: any) => !v.synced)),
      ];
      return next.every((x, i) => x === d[i]) ? d : next;
    });
  }, [wallet, history, vouchers, online, done]);
  const step = done.indexOf(false);
  useEffect(() => {
    const targets = [
      [/^Load ₹/, /Pocket$/],
      online ? [/Pay ₹|Proceed/, /^Pay$/] : [/^Online$/],
      online ? [/^Offline$/] : [/Pay ₹.*Offline/, /^Pocket$/],
      [/^Online$/],
    ][step];
    const mark = () => {
      const all = Array.from(document.querySelectorAll('button'));
      const hit = targets?.map((r) => all.find((b) => r.test((b.textContent || '').trim()))).find(Boolean);
      all.forEach((b) => b.classList.toggle('demo-glow', b === hit));
    };
    mark();
    const t = setInterval(mark, 400);
    return () => { clearInterval(t); mark(); document.querySelectorAll('.demo-glow').forEach((b) => b.classList.remove('demo-glow')); };
  }, [step, online]);
  const tips = ['Add money to your Offline Pocket.', 'Open Pay and send money online.', 'Switch Offline, then pay with PIN 1112.', 'Switch Online to auto-sync.'];
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[10px] text-slate-900">
      <div className="grid grid-cols-4 gap-1 font-bold">
        {['Load pocket', 'Pay online', 'Pay offline', 'Auto-sync'].map((n, i) => (
          <div key={n} className={`border-t-4 pt-0.5 ${done[i] ? 'border-emerald-600' : i === step ? 'border-amber-500' : 'border-slate-200 text-slate-500'}`}>
            {done[i] ? '✓' : `${i + 1}.`} {n}
          </div>
        ))}
      </div>
      <div className="mt-0.5 flex justify-between">
        <span>{tips[step] || 'All four steps done.'}</span>
        <button type="button" className="font-bold underline" onClick={() => setRun(run + 1)}>Restart</button>
      </div>
    </div>
  );
}

export function MerchantSoundbox({ voucher, vouchers, merchant }: any) {
  useEffect(() => {
    if (!merchant) return;
    const t = setTimeout(() => speakSoundbox(`${voucher.amount} rupees received`), 2600);
    return () => clearTimeout(t);
  }, [voucher.tx_ref]);
  if (!merchant) return null;
  const mine = vouchers.filter((v: any) => v.payee_vpa === voucher.payee_vpa && !v.synced);
  return (
    <div key={voucher.tx_ref} className={`demo-flash ${card}`} aria-live="polite">
      <div className="font-extrabold">🔊 {voucher.payee_name} Soundbox</div>
      <div className="text-lg font-extrabold">{inr(voucher.amount)} received</div>
      <div>Offline ledger from you: {mine.length} payment(s), {inr(mine.reduce((a: number, v: any) => a + v.amount, 0))} pending sync</div>
    </div>
  );
}

export function Economics({ wallet, history, vouchers, users }: any) {
  const shops = users.filter((u: any) => u.role !== 'consumer').map((u: any) => u.vpa);
  const pend = vouchers.filter((v: any) => !v.synced);
  const all = [...history, ...pend.filter((v: any) => !history.some((t: any) => t.tx_ref === v.tx_ref))];
  const mdr = all.filter((t: any) => shops.includes(t.payee_vpa) && t.amount > 2000).reduce((a: number, t: any) => a + t.amount * 0.004, 0);
  const cash = history.filter((t: any) => t.mode === 'AGENT_CASHIN').reduce((a: number, t: any) => a + t.amount, 0);
  const kyc = Number(localStorage.getItem('pocketupi_kyc_count') || 0);
  const rows = [
    ['e-KYC ₹12 vs ₹600 physical', `${kyc} new, saved ${inr(kyc * 588)}`],
    ['MDR: ₹0 up to ₹2,000, 0.4% above', inr(mdr)],
    ['Kirana commission: 0.5% on Cash-In', inr(cash * 0.005)],
    ['Escrow coverage of pocket float', `100% of ${inr(wallet.balances.offline_vault_balance)}`],
    ['Offline caps', `${inr(wallet.limits.per_txn_limit)}/txn, ${inr(wallet.limits.vault_cap)} pocket`],
  ];
  return (
    <div className={`mb-3 ${card}`}>
      <div className="mb-1 text-sm font-extrabold">FinTech Economics</div>
      {rows.map(([a, b]) => (
        <div key={a} className="flex justify-between gap-2 border-t border-slate-100 py-1"><span>{a}</span><strong className="text-right">{b}</strong></div>
      ))}
      <div className="text-[10px] text-slate-500">Course-slide assumptions, simulated.</div>
    </div>
  );
}

export function PincodeLookup() {
  const [pin, setPin] = useState('');
  const [out, setOut] = useState('');
  useEffect(() => {
    if (pin.length !== 6) return setOut('');
    let live = true;
    setOut('Looking up…');
    fetch(`https://api.postalpincode.in/pincode/${pin}`)
      .then((r) => r.json())
      .then((d) => { const p = d[0]?.PostOffice?.[0]; if (live) setOut(p ? `District: ${p.District} • State: ${p.State}` : 'PIN code not found.'); })
      .catch(() => live && setOut('Live lookup unavailable here.'));
    return () => { live = false; };
  }, [pin]);
  return (
    <div className="text-xs">
      <label className="mb-1 block font-semibold text-slate-700">PIN code (India Post live API)</label>
      <input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        placeholder="e.g. 601201" className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900" />
      {out && <div className="mt-1 font-bold text-emerald-800">{out}</div>}
    </div>
  );
}

export function MoreServices({ onPick, onClose }: { onPick: (t: string) => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-40 flex items-end bg-slate-900/45" onClick={onClose}>
      <div className="grid w-full grid-cols-3 gap-2 rounded-t-3xl bg-white p-4 text-xs font-bold text-slate-800">
        {[['OFFLINE_QR', '2-Way QR'], ['USSD', '*99# USSD'], ['MONITOR', 'Bank & SRO Monitor']].map(([id, n]) => (
          <button key={id} type="button" className="rounded-2xl border border-slate-200 p-3" onClick={() => onPick(id)}>{n}</button>
        ))}
      </div>
    </div>
  );
}

export function BluetoothPrompt({ kind, onOn, onClose }: { kind: string; onOn: () => void; onClose: () => void }) {
  return (
    <div role="alert" className="absolute inset-x-3 top-10 z-50 rounded-2xl bg-slate-900 p-3 text-xs text-white shadow-2xl">
      <div className="font-extrabold">Bluetooth is off</div>
      <div className="mt-0.5 text-slate-200">{kind === 'send' ? 'Turn on Bluetooth to send your payment QR to the receiver.' : 'Turn on Bluetooth to receive a payment QR from the payer.'}</div>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onOn} className="rounded-lg bg-[#1A73E8] px-3 py-1.5 font-bold">Turn on</button>
        <button type="button" onClick={onClose} className="rounded-lg border border-white/30 px-3 py-1.5 font-bold">Not now</button>
      </div>
    </div>
  );
}

export function QrBasket({ user, tick, onAdded, bluetoothOn, btOf, askBluetooth, onPay }: { user: any; tick: number; onAdded: () => void; bluetoothOn: boolean; btOf: (id: number) => boolean; askBluetooth: () => void; onPay: () => void }) {
  const [list, setList] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const [cam, setCam] = useState(false);
  const wantsReceive = useRef(false);
  const load = async () => setList((await getMerchantReceipts()).filter((v) => !v.synced && v.payee_vpa === user.vpa.toLowerCase()));
  useEffect(() => { load(); }, [user.id, tick]);

  // A scanned QR is checked and dropped straight into the basket.
  const add = async (text: string) => {
    try {
      const q = JSON.parse(text);
      if (q.type !== 'POCKETUPI_OFFLINE_RECEIPT') throw new Error();
      if (q.payee_vpa !== user.vpa.toLowerCase()) return setNote(`This QR is payable only to ${q.payee_vpa}.`);
      const msg = canonicalOfflineMessage(q.prev_hash, q.payer_vpa, q.payee_vpa, Number(q.amount), q.offline_counter, q.nonce, q.created_offline_at);
      if (!(await verifyOfflineSignature(q.public_key_spki, msg, q.signature_b64))) return setNote('Fake or altered QR.');
      if ((await getMerchantReceipts()).some((v) => v.tx_ref === q.tx_ref)) return setNote('Already in your basket.');
      await saveMerchantOfflineReceipt({ ...q, synced: false });
      await addBlock('RECEIVED', { tx_ref: q.tx_ref, payer_vpa: q.payer_vpa, payee_vpa: q.payee_vpa, amount: q.amount });
      await load();
      onAdded();
      setNote(`₹${q.amount} added to your QR basket.`);
      speakSoundbox(`${q.amount} rupees QR received`);
    } catch {
      setNote('Not a PocketUPI payment QR.');
    }
  };

  // Bluetooth receive: find the payer's QR nearby and drop it into the basket.
  const nearby = async () => {
    setNote('Scanning for nearby devices…');
    await new Promise((r) => setTimeout(r, 1400));
    const v: any = (await getOfflineVouchers()).find((x: any) => x.mode === 'OFFLINE_QR' && x.payee_vpa === user.vpa.toLowerCase() && !x.beamed && !x.synced);
    if (!v) return setNote('No payer found nearby. The payer must create a payment QR first.');
    if (!btOf(v.user_id)) return setNote('The payer’s Bluetooth is off.');
    await add(JSON.stringify({ type: 'POCKETUPI_OFFLINE_RECEIPT', ...v }));
    await saveOfflineVoucher({ ...v, beamed: true });
  };
  const receive = () => { if (bluetoothOn) nearby(); else { wantsReceive.current = true; askBluetooth(); } };
  useEffect(() => {
    if (bluetoothOn && wantsReceive.current) { wantsReceive.current = false; nearby(); }
  }, [bluetoothOn]);

  useEffect(() => {
    if (!cam) return;
    let stopped = false;
    let sc: any;
    import('html5-qrcode').then(async ({ Html5Qrcode }) => {
      if (stopped) return;
      sc = new Html5Qrcode('basket-cam');
      let got = false;
      try {
        await sc.start({ facingMode: 'environment' }, { fps: 10, qrbox: 250 }, (t: string) => {
          if (got) return;
          got = true;
          setCam(false);
          add(t);
        }, () => {});
        if (stopped) await sc.stop();
      } catch {
        setCam(false);
        setNote('Camera not available. Allow camera access and try again.');
      }
    });
    return () => { stopped = true; sc?.stop().catch(() => {}); };
  }, [cam]);

  return (
    <div className={`mb-3 space-y-2 ${card}`}>
      <div className="grid grid-cols-2 gap-2 font-extrabold">
        <button type="button" onClick={onPay} className="rounded-xl border border-slate-200 p-2">Pay</button>
        <button type="button" onClick={receive} className="rounded-xl bg-[#1A73E8] p-2 text-white">Receive</button>
      </div>
      <button type="button" onClick={() => setCam(!cam)} className="text-[11px] font-bold underline">{cam ? 'Stop camera' : 'Scan a QR with the camera instead'}</button>
      {cam && <div id="basket-cam" />}
      {note && <div role="status" className="font-bold text-emerald-800">{note}</div>}
      {list.length > 0 && <div className="text-sm font-extrabold">QR basket</div>}
      {list.map((v) => (
        <div key={v.tx_ref} className="flex justify-between gap-2 border-t border-slate-100 py-1">
          <span>{inr(v.amount)} from {v.payer_vpa}</span>
          <strong className="text-right">Waiting: both phones must be online</strong>
        </div>
      ))}
    </div>
  );
}

const label: Record<string, string> = {
  ISSUED: 'QR Created Offline',
  RECEIVED: 'Payment Initiated (Queued Offline)',
  SETTLED: 'Payment Done (Settled Online)',
};
export function OfflineChain({ user }: { user: any }) {
  const [chain, setChain] = useState<Block[]>(getChain());
  const [all, setAll] = useState(false);
  const [ok, setOk] = useState(true);
  useEffect(() => {
    const f = () => setChain(getChain());
    window.addEventListener('pocketupi-chain', f);
    return () => window.removeEventListener('pocketupi-chain', f);
  }, []);
  useEffect(() => { chainIntact(chain).then(setOk); }, [chain]);
  const mine = (b: Block) => all || b.payer === user.vpa.toLowerCase() || b.payee === user.vpa.toLowerCase() || b.payer === user.vpa || b.payee === user.vpa;
  const rows = chain.filter(mine);
  return (
    <div className={`mb-3 ${card}`}>
      <div className="flex items-center justify-between">
        <div className="text-sm font-extrabold">Offline history blocks {ok ? '✓ chain intact' : '✗ chain broken'}</div>
        <button type="button" className="font-bold underline" onClick={() => setAll(!all)}>{all ? 'My blocks' : 'Banker view'}</button>
      </div>
      {!rows.length && <div className="py-2 text-slate-500">No offline payments yet.</div>}
      {[...rows].reverse().map((b) => (
        <div key={b.n} className="mt-2 rounded-2xl border border-[#c9a24b]/60 bg-[#faf9f6] p-2">
          <div className="flex justify-between font-extrabold"><span>Block #{b.n} • {label[b.type]}</span><span>{inr(b.amount)}</span></div>
          <div>{b.payer.split('@')[0]} → {b.payee.split('@')[0]}</div>
          <div className="font-mono text-[10px] text-slate-500">hash {b.hash.slice(0, 12)}… • prev {b.prev.slice(0, 12)}…</div>
        </div>
      ))}
      <div className="mt-1 text-[10px] text-slate-500">Hash-linked blocks held by one bank in this simulation, not a public blockchain.</div>
    </div>
  );
}
