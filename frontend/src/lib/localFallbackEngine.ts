import { canonicalOfflineMessage, verifyOfflineSignature } from './crypto';
/**
 * Built-in browser simulation fallback used ONLY when the FastAPI backend is not reachable
 * (e.g., if deployed as a standalone static web link on Vercel/Netlify).
 */

const STORAGE_KEY = 'pocketupi_static_sim_v2';

interface SimState {
  users: any[];
  savings: Record<number, number>;
  vaults: Record<number, number>;
  agentFloat: Record<number, number>;
  txns: any[];
  otps: Record<string, string>;
  alerts: any[];
  disputes: any[];
}

function initialState(): SimState {
  const now = new Date().toISOString();
  return {
    users: [
      {
        id: 1,
        mobile: '9876543210',
        email: 'chintu.no.wifi@gmail.com',
        full_name: 'Chaiwala Chintu',
        role: 'consumer',
        vpa: 'chintu@pocketbank',
        sponsor_bank: 'HDFC',
        kyc_status: 'EKYC_VERIFIED',
        aadhaar_last4: '4821',
        tier: 'STANDARD',
        limits: { per_txn_limit: 500, vault_cap: 2000, max_unsynced_txns: 10 },
        is_frozen: false,
        consent_artefact: { status: 'ACTIVE', ekyc_verified: true },
        devices: [
          {
            id: 1,
            device_fingerprint: 'DEV-CHINTU-POCOM6',
            device_name: "Chintu's Poco M6",
            is_rooted: false,
            integrity_status: 'TRUSTED',
            last_counter: 0,
            last_ledger_hash: 'GENESIS',
            is_active: true,
          },
        ],
      },
      {
        id: 2,
        mobile: '9876500001',
        email: 'babu.udhaar.band@gmail.com',
        full_name: 'Babu Bhaiya Mart',
        role: 'agent',
        vpa: 'babu.mart@pocketupi',
        sponsor_bank: 'SBI',
        kyc_status: 'EKYC_VERIFIED',
        aadhaar_last4: '9012',
        tier: 'ENHANCED',
        limits: { per_txn_limit: 1000, vault_cap: 5000, max_unsynced_txns: 15 },
        is_frozen: false,
        consent_artefact: { status: 'ACTIVE', ekyc_verified: true },
        devices: [
          {
            id: 2,
            device_fingerprint: 'DEV-BABU-SOUNDBOX',
            device_name: 'Babu Bhaiya Soundbox',
            is_rooted: false,
            integrity_status: 'TRUSTED',
            last_counter: 0,
            last_ledger_hash: 'GENESIS',
            is_active: true,
          },
        ],
      },
      {
        id: 3,
        mobile: '9876500002',
        email: 'samosa.chillar.king@outlook.com',
        full_name: 'Samosa Singh',
        role: 'consumer',
        vpa: 'samosa@okicici',
        sponsor_bank: 'ICICI',
        kyc_status: 'EKYC_VERIFIED',
        aadhaar_last4: '3319',
        tier: 'STANDARD',
        limits: { per_txn_limit: 500, vault_cap: 2000, max_unsynced_txns: 10 },
        is_frozen: false,
        consent_artefact: { status: 'ACTIVE', ekyc_verified: true },
        devices: [
          {
            id: 3,
            device_fingerprint: 'DEV-SAMOSA-NARZO',
            device_name: 'Samosa Narzo 60',
            is_rooted: false,
            integrity_status: 'TRUSTED',
            last_counter: 0,
            last_ledger_hash: 'GENESIS',
            is_active: true,
          },
        ],
      },
    ],
    savings: { 1: 15000, 2: 25000, 3: 8500 },
    vaults: { 1: 1200, 2: 500, 3: 500 },
    agentFloat: { 2: 5000 },
    txns: [
      {
        id: 1,
        tx_ref: 'PKTSEED1001',
        idempotency_key: 'SEED-1',
        payer_id: 1,
        payee_id: 2,
        payer_vpa: 'chintu@pocketbank',
        payee_vpa: 'babu.mart@pocketupi',
        payee_name: 'Babu Bhaiya Mart',
        amount: 180,
        fee_mdr: 0,
        mode: 'ONLINE_UPI',
        status: 'Successful',
        npci_response_code: '00',
        note: 'Morning milk & groceries',
        created_at: now,
      },
    ],
    otps: {},
    alerts: [],
    disputes: [],
  };
}

function loadState(): SimState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore storage errors
  }
  const init = initialState();
  saveState(init);
  return init;
}

function saveState(s: SimState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Ignore
  }
}

// Bank-side check: pay each signed voucher once, only from locked pocket money.
async function settleVoucher(s: SimState, uid: number, v: any) {
  const fail = (sync_note: string) => ({ tx_ref: v.tx_ref, status: 'Failed', sync_note });
  if (s.txns.some((t) => t.tx_ref === v.tx_ref)) return { tx_ref: v.tx_ref, status: 'Successful', sync_note: 'Already paid once. Not charged again.' };
  const amt = Number(v.amount);
  const payer = s.users.find((u) => u.id === uid);
  const payee = s.users.find((u) => u.vpa.toLowerCase() === String(v.payee_vpa).toLowerCase());
  const message = canonicalOfflineMessage(v.prev_hash, v.payer_vpa, v.payee_vpa, amt, v.offline_counter, v.nonce, v.created_offline_at);
  if (!payer || payer.vpa !== v.payer_vpa || !(amt > 0) || !(await verifyOfflineSignature(v.public_key_spki, message, v.signature_b64))) return fail('Signature check failed.');
  if (!payee) return fail('Payee not found.');
  if ((s.vaults[uid] ?? 0) < amt) return fail('Not enough locked pocket money.');
  s.vaults[uid] -= amt;
  s.savings[payee.id] = (s.savings[payee.id] ?? 0) + amt;
  s.txns.unshift({ ...v, payer_id: uid, payee_id: payee.id, status: 'Successful', npci_response_code: '00', fee_mdr: 0, created_at: v.created_offline_at });
  return { tx_ref: v.tx_ref, status: 'Successful', sync_note: 'Signature verified. Payee credited.' };
}

export async function handleLocalFallback(url: string, options?: RequestInit): Promise<any> {
  const s = loadState();
  const method = (options?.method || 'GET').toUpperCase();
  const body = options?.body ? JSON.parse(String(options.body)) : {};

  if (url === '/api/health') {
    return { status: 'ONLINE', service: 'PocketUPI Static Cloud Sim', mode: 'SIMULATION' };
  }
  if (url === '/api/auth/users') {
    return s.users;
  }
  if (url.startsWith('/api/auth/user/')) {
    const id = Number(url.split('/').pop());
    return s.users.find((u) => u.id === id) || s.users[0];
  }
  if (url === '/api/auth/otp') {
    const target = (body.email || body.mobile || '').toLowerCase();
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    s.otps[target] = otp;
    saveState(s);
    return {
      status: 'OTP_SENT',
      target,
      delivery_mode: 'SIMULATED_INBOX',
      expires_in_seconds: 180,
      pid_block_session: 'PID-CLOUD-01',
      inbox_preview: {
        from: 'PocketUPI Security <security@pocketupi.in>',
        to: target,
        subject: `PocketUPI Verification Code: ${otp}`,
        otp,
      },
    };
  }
  if (url === '/api/auth/otp/verify-login') {
    const email = String(body.email || '').toLowerCase();
    const u = s.users.find((x) => x.email.toLowerCase() === email);
    if (!u) throw new Error('Account not found.');
    if (s.otps[email] !== body.otp) throw new Error('Incorrect OTP.');
    return { status: 'AUTHENTICATED', user: u };
  }
  if (url === '/api/auth/login') {
    const u = s.users.find((x) => x.mobile === body.mobile);
    if (!u) throw new Error('Account not found.');
    if (body.pin !== '1112' && body.pin !== '1234') throw new Error('Invalid PIN (use 1112).');
    return { status: 'AUTHENTICATED', user: u };
  }
  if (url === '/api/auth/register') {
    const id = s.users.length + 1;
    const handle = String(body.sponsor_bank || 'HDFC').toLowerCase();
    const newUser = {
      id,
      mobile: body.mobile,
      email: body.email,
      full_name: body.full_name,
      role: body.role || 'consumer',
      vpa: `${body.full_name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10)}.${body.mobile.slice(-4)}@${handle}`,
      sponsor_bank: body.sponsor_bank || 'HDFC',
      kyc_status: 'EKYC_VERIFIED',
      aadhaar_last4: body.aadhaar_last4 || '4821',
      tier: 'STANDARD',
      limits: { per_txn_limit: 500, vault_cap: 2000, max_unsynced_txns: 10 },
      is_frozen: false,
      consent_artefact: { status: 'ACTIVE', ekyc_verified: true },
      devices: [
        {
          id,
          device_fingerprint: body.device_fingerprint,
          device_name: 'PocketUPI Mobile',
          is_rooted: Boolean(body.is_rooted),
          integrity_status: body.is_rooted ? 'FLAGGED' : 'TRUSTED',
          last_counter: 0,
          last_ledger_hash: 'GENESIS',
          is_active: true,
        },
      ],
    };
    s.users.push(newUser);
    s.savings[id] = 10000;
    s.vaults[id] = 0;
    saveState(s);
    return { status: 'REGISTERED', user: newUser };
  }
  if (url === '/api/auth/bank-link') {
    const u = s.users.find((x) => x.id === body.user_id);
    if (!u) throw new Error('User not found.');
    u.sponsor_bank = body.sponsor_bank;
    if (body.vpa) u.vpa = body.vpa;
    saveState(s);
    return { status: 'BANK_LINKED', user: u };
  }
  if (url.startsWith('/api/wallet/') && method === 'GET') {
    const uid = Number(url.split('/')[3]);
    const u = s.users.find((x) => x.id === uid) || s.users[0];
    const sav = s.savings[uid] ?? 10000;
    const vlt = s.vaults[uid] ?? 0;
    return {
      user_id: uid,
      vpa: u.vpa,
      sponsor_bank: u.sponsor_bank,
      tier: u.tier,
      limits: u.limits,
      balances: {
        total_account_balance: sav + vlt,
        savings_balance: sav,
        offline_vault_balance: vlt,
        pending_reserved: 0,
        spendable_online: sav,
        agent_float_balance: s.agentFloat[uid] ?? 0,
      },
    };
  }
  if (url === '/api/wallet/provision-offline') {
    const uid = body.user_id;
    const amt = Number(body.amount);
    if ((s.savings[uid] ?? 0) < amt) throw new Error('Insufficient bank balance.');
    s.savings[uid] -= amt;
    s.vaults[uid] = (s.vaults[uid] ?? 0) + amt;
    const tx_ref = `VLT${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    s.txns.unshift({
      tx_ref,
      payer_id: uid,
      payee_id: uid,
      payer_vpa: s.users.find((u) => u.id === uid)?.vpa || '',
      payee_vpa: 'pocket:vault',
      payee_name: 'Offline Pocket Load',
      amount: amt,
      fee_mdr: 0,
      mode: 'VAULT_LOAD',
      status: 'Successful',
      npci_response_code: '00',
      created_at: new Date().toISOString(),
    });
    saveState(s);
    return { status: 'PROVISIONED', tx_ref, new_savings_balance: s.savings[uid], new_offline_vault_balance: s.vaults[uid] };
  }
  if (url === '/api/wallet/agent-cashin') {
    const agent = s.users.find((u) => u.mobile === body.agent_mobile);
    const cust = s.users.find((u) => u.mobile === body.customer_mobile);
    const amt = Number(body.amount);
    if (!agent || !cust) throw new Error('Customer not found.');
    if ((s.agentFloat[agent.id] ?? 0) < amt) throw new Error('Insufficient agent float.');
    s.agentFloat[agent.id] -= amt;
    s.savings[cust.id] = (s.savings[cust.id] ?? 0) + amt;
    s.txns.unshift({ tx_ref: `CSH${Date.now()}`, payer_id: agent.id, payee_id: cust.id, payer_vpa: agent.vpa, payee_vpa: cust.vpa, payee_name: cust.full_name, amount: amt, fee_mdr: 0, mode: 'AGENT_CASHIN', status: 'Successful', npci_response_code: '00', created_at: new Date().toISOString() });
    saveState(s);
    return { status: 'SUCCESS', credited_amount: amt, customer_vpa: cust.vpa, agent_commission: Math.round(amt * 0.5) / 100 };
  }
  if (url.startsWith('/api/payments/resolve')) {
    const q = decodeURIComponent(url.split('identifier=')[1] || '').toLowerCase();
    const u = s.users.find((x) => x.vpa === q || x.mobile === q);
    if (u) return { found: true, verified: true, full_name: u.full_name, vpa: u.vpa, sponsor_bank: u.sponsor_bank };
    return { found: false, verified: true, full_name: q.split('@')[0].toUpperCase(), vpa: q, sponsor_bank: 'EXTERNAL' };
  }
  if (url === '/api/payments/online') {
    const payer = s.users.find((x) => x.id === body.payer_id);
    const payee = s.users.find((x) => x.vpa === body.payee_identifier || x.mobile === body.payee_identifier);
    const amt = Number(body.amount);
    if ((s.savings[payer.id] ?? 0) < amt) throw new Error('Insufficient bank balance.');
    s.savings[payer.id] -= amt;
    if (payee) s.savings[payee.id] = (s.savings[payee.id] ?? 0) + amt;
    const tx_ref = `PKT${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    const rrn = `6${String(Math.floor(10000000000 + Math.random() * 89999999999))}`;
    const tx = {
      tx_ref,
      idempotency_key: body.idempotency_key || tx_ref,
      payer_id: payer.id,
      payee_id: payee?.id || null,
      payer_vpa: payer.vpa,
      payee_vpa: payee?.vpa || body.payee_identifier,
      payee_name: payee?.full_name || body.payee_identifier,
      amount: amt,
      fee_mdr: 0,
      mode: body.mode || 'ONLINE_UPI',
      status: 'Successful',
      npci_response_code: '00',
      note: body.note || '',
      created_at: new Date().toISOString(),
    };
    s.txns.unshift(tx);
    saveState(s);
    return {
      status: 'SUCCESS',
      rrn,
      transaction: tx,
      six_player_flow: [
        { step: 1, player: `Payer (${payer.full_name})`, message: 'ReqValAdd + PIN', action: `Entered ₹${amt} & PIN in NPCI CL` },
        { step: 2, player: `PocketUPI (TPAP) → ${payer.sponsor_bank}`, message: `ReqPay (${rrn})`, action: 'Routed via Sponsor PSP Bank' },
        { step: 3, player: 'NPCI UPI Switch', message: 'VPA Lookup', action: `Resolved ${tx.payee_vpa}` },
        { step: 4, player: `${payer.sponsor_bank} (Remitter CBS)`, message: 'Debit OK (00)', action: `Debited ₹${amt}` },
        { step: 5, player: `${payee?.sponsor_bank || 'EXT'} (Beneficiary CBS)`, message: 'Credit OK (00)', action: `Credited ₹${amt}` },
        { step: 6, player: tx.payee_name, message: 'Confirmation', action: 'Instant payment chime played' },
      ],
    };
  }
  if (url === '/api/payments/sync') {
    const uid = body.user_id;
    const results: any[] = [];
    for (const v of body.vouchers || []) {
      if (v.mode === 'OFFLINE_QR') {
        results.push(await settleVoucher(s, uid, v));
        continue;
      }
      s.savings[uid] = Math.max(0, (s.savings[uid] ?? 0) - Number(v.amount));
      s.txns.unshift({ ...v, payer_id: uid, status: 'Successful', npci_response_code: '00', fee_mdr: 0, created_at: v.created_offline_at });
      results.push({ tx_ref: v.tx_ref, status: 'Successful', sync_note: 'Settled' });
    }
    saveState(s);
    return { synced_count: results.length, results };
  }
  if (url === '/api/payments/claim-received') {
    const receiver = s.users.find((u) => u.id === body.receiver_id);
    if (!receiver) throw new Error('Receiver account not found.');
    const claimed: any[] = [];
    for (const r of body.receipts || []) {
      const existing = s.txns.find((t) => t.tx_ref === r.tx_ref);
      if (existing) {
        if (existing.payee_id !== receiver.id && existing.payee_vpa === 'ANY_BEARER') {
          existing.payee_id = receiver.id;
          existing.payee_vpa = receiver.vpa;
          existing.payee_name = receiver.full_name;
          s.savings[receiver.id] = (s.savings[receiver.id] ?? 0) + Number(r.amount);
        }
        claimed.push({ tx_ref: r.tx_ref, status: 'Credited', amount: r.amount });
        continue;
      }
      const payer = s.users.find((u) => u.vpa === r.payer_vpa);
      if (payer) {
        s.vaults[payer.id] = Math.max(0, (s.vaults[payer.id] ?? 0) - Number(r.amount));
      }
      s.savings[receiver.id] = (s.savings[receiver.id] ?? 0) + Number(r.amount);
      s.txns.unshift({
        tx_ref: r.tx_ref,
        idempotency_key: `CLAIM-${r.tx_ref}`,
        payer_id: payer?.id || null,
        payee_id: receiver.id,
        payer_vpa: r.payer_vpa,
        payee_vpa: receiver.vpa,
        payee_name: receiver.full_name,
        amount: Number(r.amount),
        fee_mdr: 0,
        mode: 'OFFLINE_QR',
        status: 'Successful',
        npci_response_code: '00',
        note: r.note || 'Offline Bearer QR Claimed',
        created_at: r.created_offline_at || new Date().toISOString(),
      });
      claimed.push({ tx_ref: r.tx_ref, status: 'Credited', amount: r.amount });
    }
    saveState(s);
    return { credited_count: claimed.length, claimed };
  }
  if (url.startsWith('/api/payments/history/')) {
    const uid = Number(url.split('/').pop()?.split('?')[0]);
    return s.txns.filter((t) => t.payer_id === uid || t.payee_id === uid);
  }
  if (url === '/api/compliance/dashboard') {
    const totalVault = Object.values(s.vaults).reduce((a, b) => a + b, 0);
    return {
      metrics: {
        escrow_pool_balance: totalVault,
        total_offline_vault_liability: totalVault,
        escrow_coverage_pct: 100,
        total_settled_volume: s.txns.reduce((a, t) => a + Number(t.amount || 0), 0),
        total_transactions: s.txns.length,
        offline_share_pct: 25,
        average_ticket_size: 200,
        open_fraud_alerts: s.alerts.length,
        open_disputes: s.disputes.length,
      },
      interbank_net_positions: { HDFC: -180, SBI: 180, ICICI: 0, AXIS: 0, POCKETBANK: 0 },
      aging_buckets: { '0_24h': 0, '1_3d': 0, '3_7d': 0, '7d_plus': 0 },
      fraud_alerts: s.alerts,
      disputes: s.disputes,
      settlement_batches: [],
      recent_transactions: s.txns.slice(0, 15),
      audit_logs: [],
    };
  }
  return {};
}
