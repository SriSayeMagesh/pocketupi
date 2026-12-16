export type NetworkMode = 'ONLINE' | 'CELLULAR_USSD' | 'OFFLINE';

export interface DeviceInfo {
  id: number;
  device_fingerprint: string;
  device_name: string;
  is_rooted: boolean;
  integrity_status: string;
  last_counter: number;
  last_ledger_hash: string;
  is_active: boolean;
}

export interface UserProfile {
  id: number;
  mobile: string;
  email: string;
  full_name: string;
  role: 'consumer' | 'merchant' | 'agent';
  vpa: string;
  sponsor_bank: string;
  kyc_status: string;
  aadhaar_last4: string;
  tier: 'STANDARD' | 'ENHANCED';
  limits: {
    per_txn_limit: number;
    vault_cap: number;
    max_unsynced_txns: number;
  };
  is_frozen: boolean;
  consent_artefact: Record<string, unknown>;
  devices: DeviceInfo[];
}

export interface DemoUserSummary {
  id: number;
  mobile: string;
  email: string;
  full_name: string;
  role: 'consumer' | 'merchant' | 'agent';
  vpa: string;
  sponsor_bank: string;
  tier: string;
  kyc_status: string;
}

export interface WalletSummary {
  user_id: number;
  vpa: string;
  sponsor_bank: string;
  tier: 'STANDARD' | 'ENHANCED';
  limits: {
    per_txn_limit: number;
    vault_cap: number;
    max_unsynced_txns: number;
  };
  balances: {
    total_account_balance: number;
    savings_balance: number;
    offline_vault_balance: number;
    pending_reserved: number;
    spendable_online: number;
    agent_float_balance: number;
  };
}

export interface TransactionRecord {
  id?: number;
  tx_ref: string;
  idempotency_key: string;
  payer_id?: number | null;
  payee_id?: number | null;
  payer_vpa: string;
  payee_vpa: string;
  payee_name: string;
  amount: number;
  fee_mdr: number;
  mode: string;
  status: string;
  npci_response_code: string;
  offline_counter?: number | null;
  nonce?: string | null;
  payload_hash?: string | null;
  prev_hash?: string | null;
  server_receipt_sig?: string | null;
  note: string;
  created_offline_at?: string | null;
  synced_at?: string | null;
  settled_at?: string | null;
  created_at: string;
}

export interface OfflineVoucherRecord {
  tx_ref: string;
  idempotency_key: string;
  user_id: number;
  payer_vpa: string;
  payee_vpa: string;
  payee_name: string;
  amount: number;
  mode: 'OFFLINE_QR' | 'QUEUED_UPI';
  status: 'Recorded Offline' | 'Pending Synchronisation' | 'Processing' | 'Successful' | 'Failed' | 'Reconciliation Required';
  device_fingerprint: string;
  offline_counter: number | null;
  nonce: string;
  payload_hash: string | null;
  prev_hash: string | null;
  signature_b64: string | null;
  public_key_spki?: string;
  note: string;
  created_offline_at: string;
  synced?: boolean;
  sync_note?: string;
}
