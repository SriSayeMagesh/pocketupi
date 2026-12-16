import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Download,
  Landmark,
  RefreshCw,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import { api } from '../lib/api';
import type { NetworkMode, UserProfile } from '../types';

interface Props {
  activeUser: UserProfile | null;
  networkMode: NetworkMode;
  onRefreshAll: () => Promise<void>;
  onBack?: () => void;
}

export const ComplianceMonitor: React.FC<Props> = ({ activeUser, networkMode, onRefreshAll, onBack }) => {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState('');

  const load = async () => {
    if (networkMode === 'OFFLINE') {
      setBanner('Monitor requires online connection to inspect central Bank Switch & RBI ledger.');
      return;
    }
    try {
      const res = await api.getComplianceDashboard();
      setData(res);
      setBanner('');
    } catch (e: any) {
      setBanner(`Unable to reach switch monitor: ${e.message}`);
    }
  };

  useEffect(() => {
    load();
  }, [networkMode]);

  const triggerRbiBatch = async () => {
    setBusy(true);
    try {
      const res = await api.settleBatch();
      setBanner(`NPCI Interbank Net Clearing executed at RBI (${res.batch_ref}).`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const resolveTicket = async (ticketRef: string) => {
    await api.resolveDispute(ticketRef, 'Reconciled against Escrow Ledger & Customer Compensated.');
    setBanner(`Dispute ${ticketRef} resolved via SRO-FT Grievance Desk.`);
    await load();
  };

  const toggleRootedDemo = async () => {
    const dev = activeUser?.devices?.[0];
    if (!dev) return;
    const res = await api.toggleDeviceRooted(dev.id);
    setBanner(`Device ${dev.device_fingerprint} integrity toggled to ${res.integrity_status}.`);
    await onRefreshAll();
    await load();
  };

  const downloadRegulatoryReport = async () => {
    const report = await api.getRegulatoryReport();
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rbi_sro_ft_return_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!data) {
    return (
      <div className="mx-auto max-w-md p-8 text-center text-sm text-slate-600">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="font-bold text-slate-900">
            {banner || 'Loading Bank Switch & RBI SRO-FT Monitor...'}
          </div>
          <button
            onClick={load}
            className="mt-3 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const m = data.metrics;

  return (
    <div className="space-y-4 pb-6">
      <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-slate-700 hover:bg-slate-100"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                NPCI Switch • RBI SRO-FT
              </div>
              <h1 className="text-sm font-extrabold text-slate-900">Bank & Risk Surveillance</h1>
            </div>
          </div>
          <button onClick={load} className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {activeUser?.devices?.[0] && (
            <button
              onClick={toggleRootedDemo}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100"
            >
              <Smartphone className="h-3 w-3" />
              Rooted Check ({activeUser.devices[0].integrity_status})
            </button>
          )}
          <button
            onClick={triggerRbiBatch}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-[10px] font-bold text-white shadow-xs hover:bg-emerald-700"
          >
            <Landmark className="h-3 w-3" /> Settle RBI Batch
          </button>
          <button
            onClick={downloadRegulatoryReport}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3 w-3" /> RBI JSON
          </button>
        </div>
      </div>

      {banner && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          {banner}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Escrow Coverage Ratio</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-emerald-600">{m.escrow_coverage_pct}%</div>
          <div className="mt-1 text-[11px] text-slate-500">
            Pool ₹{m.escrow_pool_balance.toLocaleString('en-IN')} / Vaults ₹{m.total_offline_vault_liability.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Total Settled Volume</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-slate-900">
            ₹{m.total_settled_volume.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {m.total_transactions} txns • Avg Ticket ₹{m.average_ticket_size}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Offline Payment Share</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-sky-600">{m.offline_share_pct}%</div>
          <div className="mt-1 text-[11px] text-slate-500">Tier-III / Proximity inclusion</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Early Warning / Disputes</div>
          <div className="tabular-nums mt-1 text-2xl font-extrabold text-amber-600">
            {m.open_fraud_alerts} / {m.open_disputes}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">SRO-FT Alerts / Open Grievances</div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <Building2 className="h-4 w-4 text-emerald-600" /> Deferred Interbank Net Positions (at RBI)
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
            {Object.entries(data.interbank_net_positions).map(([bank, pos]: [string, any]) => (
              <div key={bank} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-[11px] font-medium text-slate-500">{bank}</div>
                <div className={`tabular-nums mt-0.5 font-mono text-sm font-bold ${pos >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {pos >= 0 ? '+' : ''}₹{Number(pos).toLocaleString('en-IN')}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <Activity className="h-4 w-4 text-amber-600" /> Unsynced / Exception Aging Buckets
          </div>
          <div className="grid grid-cols-4 gap-2 text-center text-xs">
            {[
              ['0–24h', data.aging_buckets['0_24h'], 'text-emerald-700'],
              ['1–3d', data.aging_buckets['1_3d'], 'text-amber-700'],
              ['3–7d', data.aging_buckets['3_7d'], 'text-orange-700'],
              ['7d+ Stale', data.aging_buckets['7d_plus'], 'text-rose-700'],
            ].map(([label, count, color]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-medium text-slate-500">{label}</div>
                <div className={`tabular-nums mt-1 text-xl font-extrabold ${color}`}>{count}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <AlertOctagon className="h-4 w-4 text-rose-600" /> SRO-FT Early Warning & Fraud Signals
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto text-xs">
            {data.fraud_alerts.length === 0 ? (
              <div className="text-slate-500">No anomaly alerts detected.</div>
            ) : (
              data.fraud_alerts.map((a: any) => (
                <div key={a.id} className="rounded-xl border border-rose-200 bg-rose-50 p-2.5">
                  <div className="flex items-center justify-between font-bold text-rose-800">
                    <span>{a.rule_code}</span>
                    <span className="rounded bg-rose-200/70 px-1.5 py-0.5 text-[10px]">{a.severity}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-rose-900">{a.description}</div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldAlert className="h-4 w-4 text-amber-600" /> User Harm & Grievance Redressal Desk
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto text-xs">
            {data.disputes.length === 0 ? (
              <div className="text-slate-500">No open customer disputes.</div>
            ) : (
              data.disputes.map((d: any) => (
                <div key={d.ticket_ref} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-amber-800">
                      {d.ticket_ref} • {d.tx_ref}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">{d.status}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-700">{d.description}</p>
                  {d.status !== 'RESOLVED' ? (
                    <button
                      onClick={() => resolveTicket(d.ticket_ref)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white"
                    >
                      <CheckCircle2 className="h-3 w-3" /> Resolve & Compensate
                    </button>
                  ) : (
                    <div className="mt-1 text-[10px] font-semibold text-emerald-700">{d.resolution_note}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-2 text-sm font-bold text-slate-900">Immutable Regulatory Audit Trail</div>
        <div className="max-h-48 space-y-1.5 overflow-y-auto font-mono text-[11px]">
          {data.audit_logs.map((l: any) => (
            <div key={l.id} className="flex flex-wrap justify-between gap-2 rounded-xl bg-slate-50 px-3 py-1.5 text-slate-700">
              <span>
                <strong className="text-emerald-700">{l.action}</strong> • {l.actor} → {l.entity_type}:{l.entity_id}
              </span>
              <span className="text-slate-400">{new Date(l.created_at).toLocaleTimeString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
