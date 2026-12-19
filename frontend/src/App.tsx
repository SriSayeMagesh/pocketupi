import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Building2,
  HelpCircle,
  Home,
  Languages,
  LayoutGrid,
  LogOut,
  Mail,
  QrCode,
  Radio,
  RefreshCw,
  Send,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
  BluetoothConnected,
} from 'lucide-react';
import { AccountSwitchModal } from './components/AccountSwitchModal';
import { BankLinkStepScreen } from './components/BankLinkStepScreen';
import { ComplianceMonitor } from './components/ComplianceMonitor';
import { GuidedDemoBar } from './components/GuidedDemoBar';
import { LoginStepScreen } from './components/LoginStepScreen';
import { OfflineCartoonGuide } from './components/OfflineCartoonGuide';
import { OfflineModeView } from './components/OfflineModeView';
import { OfflineQrHandshake } from './components/OfflineQrHandshake';
import { OnboardingModal } from './components/OnboardingModal';
import { PayOnlineOrQueue } from './components/PayOnlineOrQueue';
import { SyncAndHistoryView } from './components/SyncAndHistoryView';
import { UssdModeView } from './components/UssdModeView';
import { WalletHome } from './components/WalletHome';
import { WelcomeSplash } from './components/WelcomeSplash';
import { addBlock, clearChain } from './lib/chain';
import { clearSimulationHistory, getMerchantOfflineReceipts, getMerchantReceipts, saveMerchantOfflineReceipt } from './lib/indexedDb';
import { BluetoothPrompt, OfflineChain, QrBasket, DemoGuide, Economics, MoreServices } from './components/Upgrades';
import { api } from './lib/api';
import { type Lang } from './lib/i18n';
import {
  cacheDemoUsers,
  cacheHistorySnapshot,
  cacheUserProfile,
  cacheWalletSnapshot,
  getCachedDemoUsers,
  getCachedHistorySnapshot,
  getCachedWalletSnapshot,
  getOfflineVouchers,
  saveOfflineVoucher,
} from './lib/indexedDb';
import type {
  DemoUserSummary,
  NetworkMode,
  OfflineVoucherRecord,
  TransactionRecord,
  UserProfile,
  WalletSummary,
} from './types';

type MobileTab = 'HOME' | 'PAY' | 'OFFLINE_QR' | 'USSD' | 'HISTORY' | 'SYNC' | 'MONITOR';
type AuthStage = 'LOGIN' | 'BANK_LINK' | 'APP';

export default function App() {
  const [showWelcome, setShowWelcome] = useState(true);
  const [authStage, setAuthStage] = useState<AuthStage>('LOGIN');
  const [lang, setLang] = useState<Lang>('en');
  const [networkMode, setNetworkMode] = useState<NetworkMode>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'ONLINE'
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>('HOME');
  const [prefillVpa, setPrefillVpa] = useState<string | undefined>(undefined);
  const [prefillNote, setPrefillNote] = useState<string | undefined>(undefined);
  const [payMode, setPayMode] = useState<'UPI' | 'BANK'>('UPI');
  const [qrInitialTab, setQrInitialTab] = useState<'PAY' | 'COLLECT' | undefined>(undefined);
  const [demoUsers, setDemoUsers] = useState<DemoUserSummary[]>([]);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [history, setHistory] = useState<TransactionRecord[]>([]);
  const [pendingVouchers, setPendingVouchers] = useState<OfflineVoucherRecord[]>([]);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showAccountSwitch, setShowAccountSwitch] = useState(false);
  const [showTechGuideModal, setShowTechGuideModal] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [bt, setBt] = useState<Record<number, boolean>>({});
  const [btAsk, setBtAsk] = useState<string | null>(null);
  const [netMap, setNetMap] = useState<Record<number, NetworkMode>>({});
  const [tick, setTick] = useState(0);
  const settling = useRef(false);
  const netOf = (id: number) => (user && id === user.id ? networkMode : netMap[id] ?? 'ONLINE');
  const btOn = !!(user && bt[user.id]);
  const peerUser = user ? demoUsers.find((u) => u.id !== user.id) : undefined;
  const peerBtOn = !!(peerUser && bt[peerUser.id]);
  const toggleMyBluetooth = () => {
    if (!user) return;
    const next = !bt[user.id];
    setBt((m) => ({ ...m, [user.id]: next }));
    if (next && peerUser) {
      if (bt[peerUser.id]) {
        setToast(`Connected with ${peerUser.full_name} via Bluetooth!`);
      } else {
        setToast(`Bluetooth ON — Waiting for ${peerUser.full_name} to turn on Bluetooth.`);
      }
    }
  };
  const switchTo = async (id: number) => {
    if (!user || user.id === id) return;
    const prof = await api.getUser(id);
    // One batch, so the two accounts never look online by mistake.
    setNetMap((m) => ({ ...m, [user.id]: networkMode }));
    setNetworkMode(netMap[id] ?? 'ONLINE');
    setMobileTab('HOME');
    setBtAsk(null);
    await hydrateAccountData(prof);
  };

  // Settle scanned offline QR payments as soon as the payer turns Online (or both are Online).
  useEffect(() => {
    if (!user || settling.current) return;
    settling.current = true;
    (async () => {
      let done = 0;
      let credited = 0;
      let who = '';
      let bankBal = 0;
      try {
        for (const r of (await getMerchantReceipts()).filter((x) => !x.synced)) {
          const payer = demoUsers.find((u) => u.vpa.toLowerCase() === r.payer_vpa.toLowerCase());
          const payee = demoUsers.find((u) => u.vpa.toLowerCase() === r.payee_vpa.toLowerCase());
          if (!payer || !payee || netOf(payer.id) !== 'ONLINE') continue;
          await api.claimReceivedOffline(payee.id, [r]);
          await saveMerchantOfflineReceipt({ ...r, status: 'Successful', synced: true, sync_note: 'Settled via Bank Switch' });
          const payerVoucher = (await getOfflineVouchers(payer.id)).find((v) => v.tx_ref === r.tx_ref);
          if (payerVoucher) {
            await saveOfflineVoucher({ ...payerVoucher, status: 'Successful', synced: true, sync_note: 'Settled to receiver' });
          }
          await addBlock('RECEIVED', { tx_ref: r.tx_ref, payer_vpa: r.payer_vpa, payee_vpa: r.payee_vpa, amount: r.amount });
          await addBlock('SETTLED', { tx_ref: r.tx_ref, payer_vpa: r.payer_vpa, payee_vpa: r.payee_vpa, amount: r.amount });
          credited += Number(r.amount);
          who = payee.full_name;
          bankBal = (await api.getWallet(payee.id)).balances.savings_balance;
          done++;
        }
        if (done) { await refreshActiveData(); setTick((t) => t + 1); }
        if (credited) setToast(`₹${credited} added to ${who}'s bank account (balance ₹${bankBal.toLocaleString('en-IN')}).`);
      } catch { /* retried on the next change */ }
      settling.current = false;
    })();
  }, [networkMode, netMap, user?.id, demoUsers, tick]);
  const [toast, setToast] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  const networkModeRef = useRef<NetworkMode>(networkMode);
  networkModeRef.current = networkMode;
  const userRef = useRef<UserProfile | null>(user);
  userRef.current = user;
  const syncInFlightRef = useRef(false);

  useEffect(() => {
    (async () => {
      clearChain();
      try { localStorage.removeItem('pocketupi_static_sim_v3'); } catch { /* ignore */ }
      try { await clearSimulationHistory(); } catch { /* ignore */ }
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const users = await api.listUsers();
          setDemoUsers(users);
          await cacheDemoUsers(users);
        } catch {
          // Offline fallback already loaded
        }
      }
    })();
  }, []);

  const hydrateAccountData = useCallback(async (authedUser: UserProfile) => {
    userRef.current = authedUser;
    setUser(authedUser);
    await cacheUserProfile(authedUser);

    const [cachedW, cachedH, localV] = await Promise.all([
      getCachedWalletSnapshot(authedUser.id),
      getCachedHistorySnapshot(authedUser.id),
      getOfflineVouchers(authedUser.id),
    ]);
    if (cachedW) setWallet(cachedW);
    if (cachedH.length) setHistory(cachedH);
    setPendingVouchers(localV);

    if (networkModeRef.current !== 'OFFLINE' && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        const [wData, hData, uList] = await Promise.all([
          api.getWallet(authedUser.id),
          api.getHistory(authedUser.id),
          api.listUsers(),
        ]);
        setWallet(wData);
        setHistory(hData);
        setDemoUsers(uList);
        await Promise.all([
          cacheWalletSnapshot(authedUser.id, wData),
          cacheHistorySnapshot(authedUser.id, hData),
          cacheDemoUsers(uList),
        ]);
      } catch {
        // Keep cached data
      }
    }
  }, []);

  const refreshActiveData = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser) return;
    const vList = await getOfflineVouchers(activeUser.id);
    setPendingVouchers(vList);

    if (networkModeRef.current !== 'ONLINE' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    try {
      const [prof, wData, hData, uList] = await Promise.all([
        api.getUser(activeUser.id),
        api.getWallet(activeUser.id),
        api.getHistory(activeUser.id),
        api.listUsers(),
      ]);
      userRef.current = prof;
      setUser(prof);
      setWallet(wData);
      setHistory(hData);
      setDemoUsers(uList);
      await Promise.all([
        cacheUserProfile(prof),
        cacheWalletSnapshot(activeUser.id, wData),
        cacheHistorySnapshot(activeUser.id, hData),
        cacheDemoUsers(uList),
      ]);
    } catch {
      // Remain resilient offline
    }
  }, []);

  useEffect(() => {
    if (networkMode !== 'ONLINE' || !userRef.current || syncInFlightRef.current) return;

    let cancelled = false;
    (async () => {
      syncInFlightRef.current = true;
      setIsSyncing(true);
      try {
        const activeUser = userRef.current!;
        const freshVouchers = await getOfflineVouchers(activeUser.id);
        const unsynced = freshVouchers.filter((v) => !v.synced && !(v as any).beamed);
        if (unsynced.length > 0) {
          const res = await api.syncBatch(activeUser.id, unsynced);
          const map = new Map<string, any>(res.results.map((r: any) => [r.tx_ref, r]));
          for (const v of unsynced) {
            const out = map.get(v.tx_ref);
            if (out) {
              await saveOfflineVoucher({ ...v, status: out.status, synced: true, sync_note: out.sync_note });
              if (out.status === 'Successful' && v.mode === 'OFFLINE_QR') {
                await addBlock('RECEIVED', { tx_ref: v.tx_ref, payer_vpa: v.payer_vpa, payee_vpa: v.payee_vpa, amount: v.amount });
                await addBlock('SETTLED', { tx_ref: v.tx_ref, payer_vpa: v.payer_vpa, payee_vpa: v.payee_vpa, amount: v.amount });
              }
            }
          }
          if (!cancelled) {
            setToast(`Auto-synced ${res.synced_count} offline payment(s) with bank!`);
          }
        }

        // Auto-credit any offline QR payments received by this account once back Online
        const received = await getMerchantOfflineReceipts(activeUser.vpa);
        const unclaimed = received.filter((r) => !r.synced);
        if (unclaimed.length > 0) {
          const claimRes = await api.claimReceivedOffline(activeUser.id, unclaimed);
          for (const r of unclaimed) {
            await saveMerchantOfflineReceipt({ ...r, status: 'Successful', synced: true });
            await addBlock('RECEIVED', { tx_ref: r.tx_ref, payer_vpa: r.payer_vpa, payee_vpa: r.payee_vpa, amount: r.amount });
            await addBlock('SETTLED', { tx_ref: r.tx_ref, payer_vpa: r.payer_vpa, payee_vpa: r.payee_vpa, amount: r.amount });
          }
          if (!cancelled && claimRes.credited_count > 0) {
            const totalAdded = unclaimed.reduce((sum, item) => sum + Number(item.amount || 0), 0);
            setToast(`Credited ₹${totalAdded.toLocaleString('en-IN')} from ${claimRes.credited_count} offline payment(s)!`);
          }
        }
        if (!cancelled) await refreshActiveData();
      } catch {
        // Manual sync remains available
      } finally {
        syncInFlightRef.current = false;
        if (!cancelled) setIsSyncing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [networkMode, refreshActiveData]);

  useEffect(() => {
    const onOffline = () => setNetworkMode('OFFLINE');
    const onOnline = () => setTimeout(() => setNetworkMode('ONLINE'), 150);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // The phone's own Back button returns to Home instead of leaving the app.
  useEffect(() => {
    if (mobileTab === 'HOME') return;
    window.history.pushState({ tab: mobileTab }, '');
    const goHome = () => setMobileTab('HOME');
    window.addEventListener('popstate', goHome);
    return () => window.removeEventListener('popstate', goHome);
  }, [mobileTab]);

  const switchNetworkMode = (mode: NetworkMode) => {
    setNetworkMode(mode);
    if (mode === 'CELLULAR_USSD') {
      setMobileTab('USSD');
    } else if (mode === 'OFFLINE') {
      setMobileTab('HOME');
    } else if (mode === 'ONLINE' && mobileTab === 'USSD') {
      setMobileTab('HOME');
    }
  };

  const handleLogout = () => {
    userRef.current = null;
    setUser(null);
    setWallet(null);
    setHistory([]);
    setShowProfileMenu(false);
    setAuthStage('LOGIN');
    setMobileTab('HOME');
  };

  return (
    <div className="flex h-[100dvh] w-full flex-col items-center justify-center overflow-hidden bg-[#E9EEF5] text-slate-900 md:p-2">
      {showWelcome && <WelcomeSplash onDone={() => setShowWelcome(false)} />}
      {authStage === 'APP' && user && (
        <nav aria-label="Switch account" className="order-first flex w-full max-w-[390px] shrink-0 gap-2 px-2 py-1 text-xs font-extrabold">
          {demoUsers.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => switchTo(u.id)}
              className={`flex-1 rounded-full border-2 px-2 py-1 ${u.id === user.id ? 'border-[#c9a24b] bg-white text-slate-900' : 'border-white/40 bg-white/20 text-white'}`}
            >
              {u.full_name.split(' ')[0]}
              {u.vpa === 'babu.mart@pocketupi' ? ' (Receiver)' : u.vpa === 'chintu@pocketbank' ? ' (Payer)' : ''}
            </button>
          ))}
        </nav>
      )}
      {/* Direct Phone-Only App Container (Strictly fits viewport height with zero outer page scroll) */}
      <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#F7F9FC] md:h-full md:max-h-[calc(100dvh-16px)] md:max-w-[390px] md:rounded-[2.5rem] md:border-[6px] md:border-slate-900 md:shadow-2xl">
        {btAsk && <BluetoothPrompt kind={btAsk} onClose={() => setBtAsk(null)} onOn={() => { if (user) setBt({ ...bt, [user.id]: true }); setBtAsk(null); }} />}
        {btOn && <BluetoothConnected aria-label="Bluetooth on" className="absolute right-1 top-0.5 z-30 h-3 w-3 text-[#1A73E8] md:hidden" />}
        {/* Desktop Phone Notch Status Bar */}
        <div className="hidden items-center justify-between bg-white px-6 pt-2.5 pb-1 text-[11px] font-semibold text-slate-800 md:flex">
          <span>9:41</span>
          <div className="flex items-center gap-1.5">
            <div className="h-4 w-20 rounded-full bg-slate-900" />
            {btOn && <BluetoothConnected aria-label="Bluetooth on" className="h-3 w-3 text-[#1A73E8]" />}
            {isSyncing && <RefreshCw className="h-3 w-3 animate-spin text-[#1A73E8]" />}
          </div>
          <span
            className={`font-bold ${
              networkMode === 'ONLINE'
                ? 'text-[#1A73E8]'
                : networkMode === 'CELLULAR_USSD'
                  ? 'text-sky-600'
                  : 'text-emerald-700'
            }`}
          >
            {networkMode === 'ONLINE' ? '4G LTE' : networkMode === 'CELLULAR_USSD' ? 'GSM *99#' : 'OFFLINE'}
          </span>
        </div>

        {/* All Controls Live INSIDE the Phone App Top Bar */}
        <div className="sticky top-0 z-20 flex items-center justify-between gap-1.5 border-b border-slate-200/80 bg-white px-3 py-2">
          {/* Network Mode Switch Inside Phone */}
          <div className="flex rounded-full border border-slate-200 bg-slate-100 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => switchNetworkMode('ONLINE')}
              className={`flex items-center gap-1 rounded-full px-2 py-1 font-bold transition ${
                networkMode === 'ONLINE' ? 'bg-[#1A73E8] text-white shadow-xs' : 'text-slate-600'
              }`}
            >
              <Wifi className="h-3 w-3" /> Online
            </button>
            <button
              type="button"
              onClick={() => switchNetworkMode('OFFLINE')}
              className={`flex items-center gap-1 rounded-full px-2 py-1 font-bold transition ${
                networkMode === 'OFFLINE' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-600'
              }`}
            >
              <WifiOff className="h-3 w-3" /> Offline
            </button>
          </div>

          {/* Right In-App Utility Pills */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
              title="English / Hindi"
              className="inline-flex items-center gap-0.5 rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-bold text-slate-700"
            >
              <Languages className="h-3 w-3 text-[#1A73E8]" />
              {lang === 'en' ? 'EN' : 'हिं'}
            </button>
            <button
              type="button"
              onClick={() => setShowTechGuideModal(true)}
              title="How Offline Tech Works (Aarav)"
              className="inline-flex items-center gap-0.5 rounded-full border border-teal-200 bg-teal-50 px-2 py-1 text-[10px] font-bold text-teal-800"
            >
              <HelpCircle className="h-3 w-3" /> Guide
            </button>
            <button
              type="button"
              onClick={() => setShowProfileMenu(true)}
              title="Account, Switch, Bank & SRO Monitor"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1A73E8] text-[11px] font-extrabold text-white shadow-xs"
            >
              {user ? user.full_name[0] : '☰'}
            </button>
          </div>
        </div>

        {authStage === 'APP' && user && wallet && (
          <DemoGuide key={user.id} wallet={wallet} history={history} vouchers={pendingVouchers} online={networkMode === 'ONLINE'} />
        )}

        {toast && (
          <div className="mx-3 mt-2 flex items-center justify-between rounded-2xl border border-emerald-200 bg-white px-3 py-2 text-[11px] font-semibold text-emerald-800 shadow-xs">
            <span>{toast}</span>
            <button onClick={() => setToast('')} className="ml-2 font-bold text-slate-400">
              ×
            </button>
          </div>
        )}

        {authStage === 'APP' && user && mobileTab !== 'MONITOR' && (
          <GuidedDemoBar
            progress={{
              loadedPocket: (wallet?.balances.offline_vault_balance ?? 0) > 0,
              paidOnline: history.some(
                (t) =>
                  t.mode === 'ONLINE_UPI' &&
                  !String(t.idempotency_key || '').startsWith('SEED')
              ),
              paidOffline: pendingVouchers.some((v) => v.mode === 'OFFLINE_QR'),
              syncedBack: pendingVouchers.some((v) => v.mode === 'OFFLINE_QR' && v.synced),
            }}
            onJumpStep={(step) => {
              if (step === 1) {
                switchNetworkMode('ONLINE');
                setAuthStage('BANK_LINK');
              } else if (step === 2) {
                switchNetworkMode('ONLINE');
                setMobileTab('PAY');
              } else if (step === 3) {
                switchNetworkMode('OFFLINE');
                setMobileTab('HOME');
              } else {
                switchNetworkMode('ONLINE');
                setMobileTab('SYNC');
              }
            }}
          />
        )}

        {/* Main Phone Viewport */}
        <div className="flex-1 overflow-y-auto px-4 pt-3 no-scrollbar">
          {user && ['SYNC', 'HISTORY'].includes(mobileTab) && <OfflineChain user={user} />}
          {wallet && ['SYNC', 'HISTORY', 'MONITOR'].includes(mobileTab) && (
            <Economics wallet={wallet} history={history} vouchers={pendingVouchers} users={demoUsers} />
          )}
          {user && mobileTab === 'HOME' && networkMode !== 'CELLULAR_USSD' && (
            <QrBasket
              key={`basket-${user.id}`}
              tick={tick}
              onAdded={() => setTick((t) => t + 1)}
              bluetoothOn={btOn}
              btOf={(id) => !!bt[id]}
              askBluetooth={() => setBtAsk('receive')}
              user={user}
              onPay={() => (networkMode === 'ONLINE' ? setMobileTab('PAY') : document.querySelector('input[type="password"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))}
            />
          )}
          {mobileTab === 'PAY' && (
            <button type="button" onClick={() => setMobileTab('HOME')} className="mb-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
              ← Back
            </button>
          )}
          {mobileTab === 'MONITOR' ? (
            <ComplianceMonitor
              activeUser={user}
              networkMode={networkMode}
              onRefreshAll={refreshActiveData}
              onBack={() => setMobileTab('HOME')}
            />
          ) : authStage === 'LOGIN' || !user ? (
            <LoginStepScreen
              accounts={demoUsers}
              networkMode={networkMode}
              lang={lang}
              onAuthenticated={async (authedUser, isQuickDemo) => {
                await hydrateAccountData(authedUser);
                const alreadyLinked =
                  isQuickDemo || localStorage.getItem(`pocketupi_bank_linked_${authedUser.id}`) === '1';
                setAuthStage(alreadyLinked ? 'APP' : 'BANK_LINK');
              }}
              onOpenRegister={() => setShowOnboarding(true)}
            />
          ) : authStage === 'BANK_LINK' && wallet ? (
            <BankLinkStepScreen
              user={user}
              wallet={wallet}
              onUpdated={async (updatedUser) => {
                localStorage.setItem(`pocketupi_bank_linked_${updatedUser.id}`, '1');
                await hydrateAccountData(updatedUser);
              }}
              onContinueToHome={() => {
                localStorage.setItem(`pocketupi_bank_linked_${user.id}`, '1');
                setAuthStage('APP');
                setMobileTab('HOME');
              }}
            />
          ) : !wallet ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">Loading wallet...</div>
          ) : mobileTab === 'HOME' && networkMode === 'OFFLINE' ? (
            <OfflineModeView
              key={`offline-${user.id}`}
              bluetoothOn={btOn}
              peerBluetoothOn={peerBtOn}
              askBluetooth={() => setBtAsk('send')}
              onToggleBluetooth={toggleMyBluetooth}
              user={user}
              wallet={wallet}
              demoUsers={demoUsers}
              lang={lang}
              pendingVouchers={pendingVouchers}
              onComplete={refreshActiveData}
              onOpenQrHandshake={(initTab) => {
                setQrInitialTab(initTab);
                setMobileTab('OFFLINE_QR');
              }}
            />
          ) : mobileTab === 'HOME' ? (
            <WalletHome
              user={user}
              wallet={wallet}
              demoUsers={demoUsers}
              networkMode={networkMode}
              lang={lang}
              pendingVouchers={pendingVouchers}
              onRefresh={refreshActiveData}
              onNavigate={(tTab, vpa, note, mode) => {
                setPrefillVpa(vpa);
                setPrefillNote(note);
                setPayMode(mode || 'UPI');
                setMobileTab(tTab);
              }}
              onOpenBankLink={() => setAuthStage('BANK_LINK')}
            />
          ) : mobileTab === 'PAY' ? (
            <PayOnlineOrQueue
              user={user}
              demoUsers={demoUsers}
              networkMode={networkMode}
              initialIdentifier={prefillVpa}
              initialNote={prefillNote}
              initialMode={payMode}
              onBack={() => setMobileTab('HOME')}
              onComplete={refreshActiveData}
            />
          ) : mobileTab === 'OFFLINE_QR' ? (
            <OfflineQrHandshake
              user={user}
              wallet={wallet}
              demoUsers={demoUsers}
              pendingVouchers={pendingVouchers}
              bluetoothOn={btOn}
              peerBluetoothOn={peerBtOn}
              askBluetooth={() => setBtAsk('send')}
              onToggleBluetooth={toggleMyBluetooth}
              onNotify={(msg) => setToast(msg)}
              initialTab={qrInitialTab}
              onBack={() => setMobileTab('HOME')}
              onComplete={refreshActiveData}
            />
          ) : mobileTab === 'USSD' ? (
            <UssdModeView user={user} onBack={() => setMobileTab('HOME')} onComplete={refreshActiveData} />
          ) : (
            <SyncAndHistoryView
              user={user}
              networkMode={networkMode}
              history={history}
              pendingVouchers={pendingVouchers}
              initialTab={mobileTab === 'SYNC' ? 'SYNC' : 'HISTORY'}
              onBack={() => setMobileTab('HOME')}
              onSyncComplete={refreshActiveData}
            />
          )}
        </div>

        {/* Bottom Native App Navigation Bar (Decluttered 5-tab bar) */}
        {authStage === 'APP' && user && mobileTab !== 'MONITOR' && (
          <nav className="sticky bottom-0 grid grid-cols-4 border-t border-slate-200 bg-white px-1 py-2 text-[10px] font-semibold">
            {[
              { id: 'HOME', label: networkMode === 'OFFLINE' ? 'Pocket' : 'Home', icon: Home },
              { id: 'PAY', label: 'Pay', icon: Send },
              { id: 'OFFLINE_QR', label: 'QR Pay', icon: QrCode },
              { id: 'SYNC', label: 'Passbook', icon: RefreshCw },
            ].map((item) => {
              const Icon = item.icon;
              const active = mobileTab === item.id || (item.id === 'SYNC' && mobileTab === 'HISTORY');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'MORE') return setShowMore(true);
                    setPrefillVpa(undefined);
                    setPrefillNote(undefined);
                    setPayMode('UPI');
                    setMobileTab(item.id as MobileTab);
                  }}
                  className={`flex flex-col items-center gap-0.5 py-0.5 ${
                    active ? 'text-[#1A73E8]' : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'stroke-[2.5]' : ''}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowProfileMenu(true)}
              className={`flex flex-col items-center gap-0.5 py-0.5 ${
                showProfileMenu || mobileTab === 'USSD' ? 'text-[#1A73E8]' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
              <span>More</span>
            </button>
          </nav>
        )}

        {showMore && (
          <MoreServices
            onClose={() => setShowMore(false)}
            onPick={(t) => (t === 'USSD' ? switchNetworkMode('CELLULAR_USSD') : setMobileTab(t as MobileTab))}
          />
        )}

        {/* In-App Menu / Account & SRO Drawer (Inside the Phone!) */}
        {showProfileMenu && (
          <div className="absolute inset-0 z-40 flex items-end bg-slate-900/45 md:items-center md:justify-center md:p-4">
            <div className="w-full space-y-2.5 rounded-t-3xl bg-white p-5 shadow-2xl md:rounded-3xl">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <div className="text-sm font-extrabold text-slate-900">{user ? user.full_name : 'PocketUPI Menu'}</div>
                  <div className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
                    <Mail className="h-3 w-3 text-[#1A73E8]" />
                    {user ? user.email : 'Not signed in'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowProfileMenu(false)}
                  className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    setShowAccountSwitch(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-slate-200 px-3.5 py-2.5 font-bold text-slate-800 hover:bg-slate-50"
                >
                  <Users className="h-4 w-4 text-[#1A73E8]" /> Switch Account (Email OTP)
                </button>

                {user && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileMenu(false);
                      setAuthStage('BANK_LINK');
                      setMobileTab('HOME');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-2xl border border-slate-200 px-3.5 py-2.5 font-bold text-slate-800 hover:bg-slate-50"
                  >
                    <Building2 className="h-4 w-4 text-emerald-600" /> Linked Bank, IFSC & Add to Pocket
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    setShowOnboarding(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-slate-200 px-3.5 py-2.5 font-bold text-slate-800 hover:bg-slate-50"
                >
                  <UserPlus className="h-4 w-4 text-emerald-600" /> New Customer e-KYC
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    setMobileTab('USSD');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-slate-200 px-3.5 py-2.5 font-bold text-slate-800 hover:bg-slate-50"
                >
                  <Radio className="h-4 w-4 text-sky-600" /> *99# USSD Cellular Gateway
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    setMobileTab('MONITOR');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-slate-200 px-3.5 py-2.5 font-bold text-slate-800 hover:bg-slate-50"
                >
                  <Activity className="h-4 w-4 text-violet-600" /> Bank Switch & RBI SRO Monitor
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    setShowTechGuideModal(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 font-bold text-teal-900"
                >
                  <HelpCircle className="h-4 w-4 text-teal-700" /> Aarav: How Offline UPI Works
                </button>

                {user && (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 font-bold text-rose-700"
                  >
                    <LogOut className="h-4 w-4" /> Log Out
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {showOnboarding && (
        <OnboardingModal
          onClose={() => setShowOnboarding(false)}
          onSuccess={async (newUser) => {
            setShowOnboarding(false);
            localStorage.setItem('pocketupi_kyc_count', String(Number(localStorage.getItem('pocketupi_kyc_count') || 0) + 1));
            await hydrateAccountData(newUser);
            setAuthStage('BANK_LINK');
            setToast(`Welcome ${newUser.full_name}! Link your Bank & load Pocket.`);
          }}
        />
      )}

      {showAccountSwitch && (
        <AccountSwitchModal
          accounts={demoUsers}
          currentUser={user}
          onClose={() => setShowAccountSwitch(false)}
          onAuthenticated={async (authedUser) => {
            await hydrateAccountData(authedUser);
            setAuthStage('APP');
            setMobileTab('HOME');
            setToast(`Signed in via Email OTP as ${authedUser.email}`);
          }}
        />
      )}

      {showTechGuideModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md space-y-2 rounded-3xl bg-white p-3 shadow-2xl">
            <div className="flex items-center justify-between px-2 pt-1">
              <span className="text-xs font-extrabold text-slate-900">Animated RBI Offline Technology Guide</span>
              <button
                type="button"
                onClick={() => setShowTechGuideModal(false)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                Close ✕
              </button>
            </div>
            <OfflineCartoonGuide />
          </div>
        </div>
      )}
    </div>
  );
}
