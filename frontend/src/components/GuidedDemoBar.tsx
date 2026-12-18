import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react';

export interface DemoProgress {
  loadedPocket: boolean;
  paidOnline: boolean;
  paidOffline: boolean;
  syncedBack: boolean;
}

interface Props {
  progress: DemoProgress;
  onJumpStep: (step: 1 | 2 | 3 | 4) => void;
}

export const GuidedDemoBar: React.FC<Props> = ({ progress, onJumpStep }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  const steps = [
    { id: 1 as const, label: 'Load Pocket', done: progress.loadedPocket },
    { id: 2 as const, label: 'Pay Online', done: progress.paidOnline },
    { id: 3 as const, label: 'Offline Pay (1112)', done: progress.paidOffline },
    { id: 4 as const, label: 'Online Auto-Sync', done: progress.syncedBack },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const nextStep = steps.find((s) => !s.done)?.id;

  return (
    <div className="mx-3 mt-2 rounded-2xl border border-blue-200 bg-gradient-to-r from-blue-50 to-emerald-50 px-3 py-2 text-xs shadow-2xs">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center gap-1.5 font-extrabold text-slate-800"
        >
          <Sparkles className="h-3.5 w-3.5 text-[#1A73E8]" />
          <span>60-Sec Evaluator Guide ({doneCount}/4)</span>
          {collapsed ? <ChevronDown className="h-3.5 w-3.5 text-slate-500" /> : <ChevronUp className="h-3.5 w-3.5 text-slate-500" />}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          title="Hide guide"
          className="rounded-md p-0.5 text-slate-400 hover:text-slate-700"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {!collapsed && (
        <div className="mt-2 grid grid-cols-4 gap-1">
          {steps.map((s) => {
            const isNext = nextStep === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onJumpStep(s.id)}
                className={`flex flex-col items-center gap-0.5 rounded-xl border px-1 py-1.5 text-center text-[9px] font-bold leading-tight transition ${
                  s.done
                    ? 'border-emerald-300 bg-emerald-100/80 text-emerald-900'
                    : isNext
                      ? 'border-[#1A73E8] bg-white text-[#1A73E8] ring-2 ring-blue-500/20'
                      : 'border-slate-200 bg-white/70 text-slate-500'
                }`}
              >
                {s.done ? (
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                ) : (
                  <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-200 text-[8px] font-extrabold text-slate-700">
                    {s.id}
                  </span>
                )}
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
