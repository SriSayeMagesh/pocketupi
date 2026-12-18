/** API client wrapping PocketUPI FastAPI endpoints + live Razorpay Open IFSC API + static cloud fallback. */

import { handleLocalFallback } from './localFallbackEngine';

const API_BASE = (import.meta as any).env?.VITE_API_BASE_URL || '';

async function apiFetch<T>(url: string, options?: RequestInit, timeoutMs = 4000): Promise<T> {
  // Fast 0ms path when hosted statically on GitHub Pages without an external API backend
  if (
    !API_BASE &&
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('github.io')
  ) {
    return (await handleLocalFallback(url, options)) as T;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${url}`, {
      headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
      signal: controller.signal,
      ...options,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      // Static hosting returned HTML 404/index.html when no backend is attached -> use local engine
      return (await handleLocalFallback(url, options)) as T;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.detail || `Request failed (${res.status})`);
    }
    return body as T;
  } catch (err: any) {
    // Only fall back on transport failure/404 when running static preview without backend
    if (err?.name === 'AbortError' || err instanceof TypeError) {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        return (await handleLocalFallback(url, options)) as T;
      }
      throw new Error('Offline: backend unreachable');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface IfscDetails {
  BANK: string;
  BRANCH: string;
  CITY: string;
  STATE: string;
  ADDRESS: string;
  IFSC: string;
  UPI?: boolean;
}

export interface PincodeDetails {
  PostOfficeName: string;
  District: string;
  State: string;
  Pincode: string;
}

export const api = {
  health: () => apiFetch<{ status: string }>('/api/health', undefined, 2500),
  listUsers: () => apiFetch<any[]>('/api/auth/users'),
  getUser: (userId: number) => apiFetch<any>(`/api/auth/user/${userId}`),
  requestOtp: (payload: { email?: string; mobile?: string; purpose?: 'LOGIN' | 'REGISTER' }) =>
    apiFetch<any>('/api/auth/otp', { method: 'POST', body: JSON.stringify(payload) }),
  verifyEmailOtpLogin: (payload: {
    email: string;
    otp: string;
    device_fingerprint?: string;
    public_key_spki?: string;
    device_name?: string;
    is_rooted?: boolean;
  }) => apiFetch<any>('/api/auth/otp/verify-login', { method: 'POST', body: JSON.stringify(payload) }),
  register: (payload: any) =>
    apiFetch<any>('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  login: (payload: any) =>
    apiFetch<any>('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  linkBank: (payload: {
    user_id: number;
    sponsor_bank: string;
    account_number: string;
    ifsc_code: string;
    vpa?: string;
    upi_pin?: string;
  }) => apiFetch<any>('/api/auth/bank-link', { method: 'POST', body: JSON.stringify(payload) }),
  toggleDeviceRooted: (deviceId: number) =>
    apiFetch<any>(`/api/auth/device/${deviceId}/toggle-rooted`, { method: 'POST' }),

  /** Free / Open API: Live Razorpay IFSC directory lookup */
  lookupIfsc: async (ifsc: string): Promise<IfscDetails> => {
    const clean = ifsc.trim().toUpperCase();
    const res = await fetch(`https://ifsc.razorpay.com/${encodeURIComponent(clean)}`);
    if (!res.ok) throw new Error('Invalid IFSC code or offline.');
    return (await res.json()) as IfscDetails;
  },

  /** Free / Open API: Live India Post Pincode directory lookup */
  lookupPincode: async (pincode: string): Promise<PincodeDetails> => {
    const clean = pincode.trim();
    if (!/^\d{6}$/.test(clean)) throw new Error('Enter a valid 6-digit PIN code.');
    const res = await fetch(`https://api.postalpincode.in/pincode/${encodeURIComponent(clean)}`);
    if (!res.ok) throw new Error('Pincode service unreachable.');
    const data = await res.json();
    const entry = Array.isArray(data) ? data[0] : null;
    if (!entry || entry.Status !== 'Success' || !entry.PostOffice?.length) {
      throw new Error('PIN code not found.');
    }
    const po = entry.PostOffice[0];
    return {
      PostOfficeName: po.Name,
      District: po.District,
      State: po.State,
      Pincode: clean,
    };
  },

  getWallet: (userId: number) => apiFetch<any>(`/api/wallet/${userId}`),
  provisionOffline: (user_id: number, amount: number, pin: string) =>
    apiFetch<any>('/api/wallet/provision-offline', {
      method: 'POST',
      body: JSON.stringify({ user_id, amount, pin }),
    }),
  agentCashIn: (agent_mobile: string, customer_mobile: string, amount: number, agent_pin: string) =>
    apiFetch<any>('/api/wallet/agent-cashin', {
      method: 'POST',
      body: JSON.stringify({ agent_mobile, customer_mobile, amount, agent_pin }),
    }),
  getLedger: (userId: number) => apiFetch<any[]>(`/api/wallet/${userId}/ledger`),

  resolveBeneficiary: (identifier: string) =>
    apiFetch<any>(`/api/payments/resolve?identifier=${encodeURIComponent(identifier)}`),
  payOnline: (payload: any) =>
    apiFetch<any>('/api/payments/online', { method: 'POST', body: JSON.stringify(payload) }),
  ussdAction: (payload: { session_id?: string | null; mobile: string; input_value: string }) =>
    apiFetch<any>('/api/payments/ussd', { method: 'POST', body: JSON.stringify(payload) }),
  syncBatch: (user_id: number, vouchers: any[]) =>
    apiFetch<any>(
      '/api/payments/sync',
      {
        method: 'POST',
        body: JSON.stringify({ user_id, vouchers }),
      },
      8000
    ),
  claimReceivedOffline: (receiver_id: number, receipts: any[]) =>
    apiFetch<any>('/api/payments/claim-received', {
      method: 'POST',
      body: JSON.stringify({ receiver_id, receipts }),
    }),
  getHistory: (userId: number, status?: string, mode?: string) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (mode) params.set('mode', mode);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiFetch<any[]>(`/api/payments/history/${userId}${qs}`);
  },
  getReceipt: (txRef: string) => apiFetch<any>(`/api/payments/receipt/${txRef}`),

  getComplianceDashboard: () => apiFetch<any>('/api/compliance/dashboard'),
  settleBatch: () => apiFetch<any>('/api/compliance/settle-batch', { method: 'POST' }),
  createDispute: (payload: { user_id: number; tx_ref: string; category: string; description: string }) =>
    apiFetch<any>('/api/compliance/disputes', { method: 'POST', body: JSON.stringify(payload) }),
  resolveDispute: (ticketRef: string, resolution_note: string) =>
    apiFetch<any>(`/api/compliance/disputes/${ticketRef}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'RESOLVED', resolution_note }),
    }),
  getRegulatoryReport: () => apiFetch<any>('/api/compliance/regulatory-report'),
};
