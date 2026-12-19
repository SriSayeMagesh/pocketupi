/** IndexedDB local persistence (singleton connection) for keys, offline vouchers, and full offline cache. */

import type {
  DemoUserSummary,
  OfflineVoucherRecord,
  TransactionRecord,
  UserProfile,
  WalletSummary,
} from '../types';
import { generateDeviceKeyPair } from './crypto';

const DB_NAME = 'PocketUpiOfflineDB';
const DB_VERSION = 1;

export interface StoredDeviceKeyState {
  mobile: string;
  deviceFingerprint: string;
  privateKey: CryptoKey;
  publicKeySpki: string;
  counter: number;
  lastLedgerHash: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('device_keys')) {
        db.createObjectStore('device_keys', { keyPath: 'mobile' });
      }
      if (!db.objectStoreNames.contains('offline_vouchers')) {
        db.createObjectStore('offline_vouchers', { keyPath: 'tx_ref' });
      }
      if (!db.objectStoreNames.contains('merchant_receipts')) {
        db.createObjectStore('merchant_receipts', { keyPath: 'tx_ref' });
      }
      if (!db.objectStoreNames.contains('kv_cache')) {
        db.createObjectStore('kv_cache', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

async function idbGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export async function getOrCreateDeviceKeyState(mobile: string): Promise<StoredDeviceKeyState> {
  const existing = await idbGet<StoredDeviceKeyState>('device_keys', mobile);
  if (existing) return existing;

  const { privateKey, publicKeySpki } = await generateDeviceKeyPair();
  const state: StoredDeviceKeyState = {
    mobile,
    deviceFingerprint: `WEB-PWA-${mobile.slice(-4)}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    privateKey,
    publicKeySpki,
    counter: 0,
    lastLedgerHash: 'GENESIS',
  };
  await idbPut('device_keys', state);
  return state;
}

export async function saveDeviceKeyState(state: StoredDeviceKeyState): Promise<void> {
  await idbPut('device_keys', state);
}

export async function saveOfflineVoucher(voucher: OfflineVoucherRecord): Promise<void> {
  await idbPut('offline_vouchers', voucher);
}

export async function getOfflineVouchers(userId?: number): Promise<OfflineVoucherRecord[]> {
  const all = await idbGetAll<OfflineVoucherRecord>('offline_vouchers');
  return all
    .filter((v) => (userId ? v.user_id === userId : true))
    .sort((a, b) => b.created_offline_at.localeCompare(a.created_offline_at));
}

export async function saveMerchantOfflineReceipt(receipt: OfflineVoucherRecord): Promise<void> {
  await idbPut('merchant_receipts', receipt);
}

export async function getMerchantOfflineReceipts(receiverVpa?: string): Promise<OfflineVoucherRecord[]> {
  const all = await idbGetAll<OfflineVoucherRecord>('merchant_receipts');
  return all
    .filter((r) => (receiverVpa ? r.payee_vpa === receiverVpa || r.payee_vpa === 'ANY_BEARER' : true))
    .sort((a, b) => b.created_offline_at.localeCompare(a.created_offline_at));
}

export async function cacheUserProfile(user: UserProfile): Promise<void> {
  await idbPut('kv_cache', { key: `user_mobile_${user.mobile}`, value: user });
  await idbPut('kv_cache', { key: 'last_active_mobile', value: user.mobile });
}

export async function getCachedUserProfile(mobile: string): Promise<UserProfile | null> {
  const row = await idbGet<{ key: string; value: UserProfile }>('kv_cache', `user_mobile_${mobile}`);
  return row?.value ?? null;
}

export async function getLastActiveMobile(): Promise<string | null> {
  const row = await idbGet<{ key: string; value: string }>('kv_cache', 'last_active_mobile');
  return row?.value ?? null;
}

export async function cacheWalletSnapshot(userId: number, wallet: WalletSummary): Promise<void> {
  await idbPut('kv_cache', { key: `wallet_${userId}`, value: wallet });
}

export async function getCachedWalletSnapshot(userId: number): Promise<WalletSummary | null> {
  const row = await idbGet<{ key: string; value: WalletSummary }>('kv_cache', `wallet_${userId}`);
  return row?.value ?? null;
}

export async function cacheHistorySnapshot(userId: number, history: TransactionRecord[]): Promise<void> {
  await idbPut('kv_cache', { key: `history_${userId}`, value: history });
}

export async function getCachedHistorySnapshot(userId: number): Promise<TransactionRecord[]> {
  const row = await idbGet<{ key: string; value: TransactionRecord[] }>('kv_cache', `history_${userId}`);
  return row?.value ?? [];
}

export async function cacheDemoUsers(users: DemoUserSummary[]): Promise<void> {
  await idbPut('kv_cache', { key: 'demo_users', value: users });
}

export async function getCachedDemoUsers(): Promise<DemoUserSummary[]> {
  const row = await idbGet<{ key: string; value: DemoUserSummary[] }>('kv_cache', 'demo_users');
  return row?.value ?? [];
}

export async function getMerchantReceipts(): Promise<OfflineVoucherRecord[]> {
  return idbGetAll<OfflineVoucherRecord>('merchant_receipts');
}

export async function clearSimulationHistory(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['offline_vouchers', 'merchant_receipts', 'kv_cache'], 'readwrite');
    tx.objectStore('offline_vouchers').clear();
    tx.objectStore('merchant_receipts').clear();
    tx.objectStore('kv_cache').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
