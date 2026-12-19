import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api';
import { saveOfflineVoucher } from '../lib/indexedDb';
import type { NetworkMode, OfflineVoucherRecord, TransactionRecord, UserProfile } from '../types';
import { OfflineChain } from './Upgrades';

interface Props {
  user: UserProfile;
  networkMode: NetworkMode;
  history: TransactionRecord[];
  pendingVouchers: OfflineVoucherRecord[];
  initialTab?: 'SYNC' | 'OFFLINE_HISTORY' | 'HISTORY';
  onBack: () => void;
  onSyncComplete: () => Promise<void>;
}

const statusColor = (status: string) => {
  switch (status) {
    case 'Successful':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Recorded Offline':
    case 'Pending Synchronisation':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Reconciliation Required':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'Failed':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

export const SyncAndHistoryView: React.FC<Props> = ({
  user,
  networkMode,
  history,
  pendingVouchers,
  initialTab = 'HISTORY',
  onBack,
  onSyncComplete,
}) => {
  const [tab, setTab] = useState<'SYNC' | 'OFFLINE_HISTORY' | 'HISTORY'>(initialTab);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string>('');
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);
  const [disputeTxRef, setDisputeTxRef] = useState<string | null>(null);
  const [disputeText, setDisputeText] = useState('');
  const [disputeMsg, setDisputeMsg] = useState('');

  const unsynced = pendingVouchers.filter((v) => !v.synced && !(v as any).beamed);
  const settledTxns = history.filter((t) => t.status === 'Successful');
  const totalMdrSaved = settledTxns
    .filter((t) => t.fee_mdr === 0 && t.mode !== 'VAULT_LOAD')
    .reduce((sum, t) => sum + t.amount * 0.018, 0); // vs 1.8% card MDR
  const totalMdrPaid = settledTxns.reduce((sum, t) => sum + Number(t.fee_mdr || 0), 0);
  const agentCommission = settledTxns
    .filter((t) => t.mode === 'AGENT_CASHIN')
    .reduce((sum, t) => sum + Number(t.fee_mdr || 0), 0);

  const handleSyncAll = async () => {
    if (networkMode !== 'ONLINE') {
      setSyncFeedback('Cannot sync while offline/cellular-only. Switch network bar to Online.');
      return;
    }
    if (unsynced.length === 0) {
      setSyncFeedback('All local records are already synchronized.');
      return;
    }
    setSyncing(true);
    setSyncFeedback('');
    try {
      const res = await api.syncBatch(user.id, unsynced);
      const mapResult = new Map<string, any>(res.results.map((r: any) => [r.tx_ref, r]));
      for (const v of unsynced) {
        const outcome = mapResult.get(v.tx_ref);
        if (outcome) {
          await saveOfflineVoucher({
            ...v,
            status: outcome.status,
            synced: true,
            sync_note: outcome.sync_note,
          });
        }
      }
      setSyncFeedback(`Synchronized ${res.synced_count} item(s) with NPCI/Bank ledger.`);
      await onSyncComplete();
    } catch (err: any) {
      setSyncFeedback(`Sync error: ${err.message}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleTamperDemo = async (voucher: OfflineVoucherRecord) => {
    await saveOfflineVoucher({
      ...voucher,
      amount: voucher.amount + 50,
      note: `${voucher.note} [LOCAL TAMPERED +₹50]`,
    });
    setSyncFeedback(`Simulated local tampering on ${voucher.tx_ref} (+₹50 without key). Click Sync All to test detection!`);
    await onSyncComplete();
  };

  const downloadCsv = () => {
    const rows = [
      ['Ref', 'Date', 'Mode', 'Payer', 'Payee', 'Amount', 'MDR', 'Status', 'NPCI_Code'].join(','),
      ...history.map((t) =>
        [t.tx_ref, t.created_at, t.mode, t.payer_vpa, t.payee_vpa, t.amount, t.fee_mdr, t.status, t.npci_response_code].join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pocketupi_statement_${user.vpa}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const submitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeTxRef) return;
    try {
      const res = await api.createDispute({
        user_id: user.id,
        tx_ref: disputeTxRef,
        category: 'OFFLINE_MISMATCH',
        description: disputeText,
      });
      setDisputeMsg(`SRO-FT Grievance Ticket Created: ${res.ticket_ref}`);
      setDisputeTxRef(null);
      setDisputeText('');
    } catch (err: any) {
      setDisputeMsg(`Error: ${err.message}`);
    }
  };

  const filteredHistory = history.filter((t) => (statusFilter === 'ALL' ? true : t.status === statusFilter));

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button onClick={onBack} className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 shadow-xs">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Sync Queue & Passbook</h2>
            <p className="text-[11px] text-slate-500">IndexedDB local ledger & settled history</p>
          </div>
        </div>
        <button
          onClick={downloadCsv}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-xs hover:border-emerald-300"
        >
          <Download className="h-3.5 w-3.5" /> CSV
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-200 bg-slate-100 p-1 text-[11px]">
        <button
          onClick={() => setTab('SYNC')}
          className={`rounded-xl py-2 font-bold transition ${tab === 'SYNC' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`}
        >
          Sync ({unsynced.length})
        </button>
        <button
          onClick={() => setTab('OFFLINE_HISTORY')}
          className={`rounded-xl py-2 font-bold transition ${tab === 'OFFLINE_HISTORY' ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600'}`}
        >
          Offline History
        </button>
        <button
          onClick={() => setTab('HISTORY')}
          className={`rounded-xl py-2 font-bold transition ${tab === 'HISTORY' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`}
        >
          Passbook ({history.length})
        </button>
      </div>

      {syncFeedback && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-2.5 text-xs font-medium text-sky-900">{syncFeedback}</div>
      )}
      {disputeMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-medium text-emerald-800">{disputeMsg}</div>
      )}

      {/* Live Class-Slide FinTech Unit Economics Card */}
      <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50/70 p-3.5 shadow-xs">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
            Live FinTech Unit Economics
          </span>
          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-700">
            RBI Escrow 100%
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-xl bg-white/90 p-2">
            <div className="text-slate-500">Aadhaar e-KYC Cost</div>
            <div className="font-extrabold text-emerald-700">₹12 <span className="text-[10px] font-normal text-slate-400 line-through">₹600</span></div>
          </div>
          <div className="rounded-xl bg-white/90 p-2">
            <div className="text-slate-500">Zero-MDR Savings</div>
            <div className="tabular-nums font-extrabold text-[#1A73E8]">₹{totalMdrSaved.toFixed(0)} saved</div>
          </div>
          <div className="rounded-xl bg-white/90 p-2">
            <div className="text-slate-500">Commercial MDR (&gt;₹2k)</div>
            <div className="tabular-nums font-extrabold text-slate-800">₹{totalMdrPaid.toFixed(2)} (0.4%)</div>
          </div>
          <div className="rounded-xl bg-white/90 p-2">
            <div className="text-slate-500">Kirana Agent Comm.</div>
            <div className="tabular-nums font-extrabold text-amber-700">₹{agentCommission.toFixed(2)} (0.5%)</div>
          </div>
        </div>
      </div>

      {tab === 'OFFLINE_HISTORY' ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 text-[11px] font-medium text-amber-950">
            Each offline payment creates <strong>2 blocks</strong>: <strong>Block 1 (Payment Initiated)</strong> when scanned/received offline, and <strong>Block 2 (Payment Done)</strong> once both devices turn Online.
          </div>
          <OfflineChain user={user} />
        </div>
      ) : tab === 'SYNC' ? (
        <div className="space-y-3">
          <button
            onClick={handleSyncAll}
            disabled={syncing}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Verifying Signatures & Settling...' : `Sync All Pending (${unsynced.length}) to NPCI Switch`}
          </button>

          {pendingVouchers.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              No local offline transactions recorded on this device yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {pendingVouchers.map((v) => (
                <div key={v.tx_ref} className="rounded-2xl border border-slate-200 bg-white p-3.5 text-xs shadow-xs">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-slate-900">{v.payee_name}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {v.tx_ref} • {v.mode} {v.offline_counter ? `• #${v.offline_counter}` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="tabular-nums font-extrabold text-slate-900">₹{v.amount.toFixed(2)}</div>
                      <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusColor(v.status)}`}>
                        {v.status}
                      </span>
                    </div>
                  </div>
                  {v.sync_note && <div className="mt-1.5 text-[11px] font-medium text-slate-600">Switch: {v.sync_note}</div>}
                  {!v.synced && v.mode === 'OFFLINE_QR' && (
                    <button
                      onClick={() => handleTamperDemo(v)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-[10px] font-bold text-orange-800"
                    >
                      <Wrench className="h-3 w-3" /> Tamper Test (+₹50 without key)
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar text-[11px]">
            {['ALL', 'Successful', 'Reconciliation Required', 'Failed'].map((f) => (
              <button
                key={f}
                onClick={() => setStatusFilter(f)}
                className={`shrink-0 rounded-full border px-3 py-1 font-semibold ${
                  statusFilter === f
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {filteredHistory.map((t) => {
              const isDebit = t.payer_id === user.id && t.payee_id !== user.id;
              return (
                <div key={t.tx_ref} className="rounded-2xl border border-slate-200 bg-white p-3.5 text-xs shadow-xs">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-slate-900">
                        {isDebit ? `To ${t.payee_name}` : t.mode === 'VAULT_LOAD' ? 'Offline Vault Load' : `From ${t.payer_vpa}`}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {t.tx_ref} • {t.mode} • Code {t.npci_response_code}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`tabular-nums font-extrabold ${isDebit ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {isDebit ? '-' : '+'}₹{t.amount.toFixed(2)}
                      </div>
                      <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusColor(t.status)}`}>
                        {t.status}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[10px] text-slate-500">
                    <span>{new Date(t.created_at).toLocaleString()}</span>
                    <div className="flex gap-3 font-semibold">
                      <button onClick={() => setSelectedTx(t)} className="flex items-center gap-1 text-sky-700 hover:underline">
                        <FileText className="h-3 w-3" /> Receipt
                      </button>
                      <button onClick={() => setDisputeTxRef(t.tx_ref)} className="flex items-center gap-1 text-amber-700 hover:underline">
                        <ShieldAlert className="h-3 w-3" /> Dispute
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {selectedTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm space-y-3 rounded-3xl border border-slate-200 bg-white p-5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-700">Digitally Signed Receipt</span>
              <button onClick={() => setSelectedTx(null)} className="font-semibold text-slate-500 hover:text-slate-900">
                Close
              </button>
            </div>
            <div className="space-y-1 rounded-2xl bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
              <div>Ref: {selectedTx.tx_ref}</div>
              <div>Mode: {selectedTx.mode}</div>
              <div>Payer: {selectedTx.payer_vpa}</div>
              <div>Payee: {selectedTx.payee_vpa}</div>
              <div>Amount: ₹{selectedTx.amount.toFixed(2)} (MDR: ₹{selectedTx.fee_mdr.toFixed(2)})</div>
              <div>Status: {selectedTx.status}</div>
              {selectedTx.payload_hash && <div className="truncate">Hash: {selectedTx.payload_hash}</div>}
              {selectedTx.server_receipt_sig && <div className="truncate text-emerald-700">Sig: {selectedTx.server_receipt_sig}</div>}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
              {selectedTx.status === 'Successful' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : selectedTx.status === 'Reconciliation Required' ? (
                <AlertTriangle className="h-4 w-4 text-orange-600" />
              ) : (
                <Clock className="h-4 w-4 text-amber-600" />
              )}
              <span>Offline cryptographic proof verifiable via PocketUPI server public key.</span>
            </div>
          </div>
        </div>
      )}

      {disputeTxRef && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={submitDispute} className="w-full max-w-sm space-y-3 rounded-3xl border border-slate-200 bg-white p-5 text-xs shadow-2xl">
            <div className="font-bold text-amber-800">Raise SRO-FT User Harm / Dispute ({disputeTxRef})</div>
            <textarea
              rows={3}
              required
              value={disputeText}
              onChange={(e) => setDisputeText(e.target.value)}
              placeholder="Describe discrepancy (e.g., debited offline but marked Reconciliation Required)..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900"
            />
            <div className="flex gap-2">
              <button type="button" onClick={() => setDisputeTxRef(null)} className="flex-1 rounded-xl bg-slate-100 py-2 font-semibold text-slate-700">
                Cancel
              </button>
              <button type="submit" className="flex-1 rounded-xl bg-amber-500 py-2 font-bold text-slate-950">
                Submit Ticket
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
