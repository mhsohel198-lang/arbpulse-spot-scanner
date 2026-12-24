import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Layers,
  Lock,
  Radar,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  ArbitrageOpportunity,
  ExchangeMetaInfo,
  ScannerConfig,
  ScanStats,
} from './types';
import { SpotScannerView } from './components/SpotScannerView';
import { ScanAnalyticsDrawer } from './components/ScanAnalyticsDrawer';
import { ScannerHealthDrawer } from './components/ScannerHealthDrawer';
import { MultiArbDrawer } from './components/MultiArbDrawer';
import { L2OrderBookModal } from './components/L2OrderBookModal';
import {
  loadPaperTrades,
  PaperTrade,
  PaperTradePanel,
  savePaperTrades,
} from './components/PaperTradePanel';

type DrawerTab = 'scanner' | 'cross_quote' | 'multi_arb' | 'analytics' | 'health';

const TAB_LABELS: Record<DrawerTab, string> = {
  scanner: 'Spot Scanner',
  cross_quote: 'Cross-Quote Bridge',
  multi_arb: 'Multi-Arb Hub',
  analytics: 'Scan Analytics',
  health: 'Scanner Health',
};

export default function App() {
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab>('scanner');
  const [tabHistory, setTabHistory] = useState<DrawerTab[]>(['scanner']);
  const [config, setConfig] = useState<ScannerConfig | null>(null);
  const [exchanges, setExchanges] = useState<ExchangeMetaInfo[]>([]);
  const [phase2Locked, setPhase2Locked] = useState<string[]>([]);
  const [opportunities, setOpportunities] = useState<ArbitrageOpportunity[]>([]);
  const [stats, setStats] = useState<ScanStats>({
    collisions_count: 0,
    paused_wallets_count: 0,
    total_opportunities: 0,
  });
  const [lastScanTs, setLastScanTs] = useState<number>(Date.now() / 1000);
  const [lastScanAge, setLastScanAge] = useState<number>(0);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [l2Opp, setL2Opp] = useState<ArbitrageOpportunity | null>(null);
  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>(() => loadPaperTrades());

  const wsRef = useRef<WebSocket | null>(null);

  const sameQuoteOpps = useMemo(
    () => opportunities.filter((o) => !o.is_cross_quote),
    [opportunities],
  );
  const crossQuoteOpps = useMemo(
    () => opportunities.filter((o) => o.is_cross_quote),
    [opportunities],
  );

  const startPaperTrade = (opp: ArbitrageOpportunity) => {
    const capitalUsd = Math.max(
      50,
      Math.round(
        opp.optimal_capital_usd && opp.optimal_capital_usd > 0
          ? Math.min(config?.trade_size_usd ?? 1000, opp.optimal_capital_usd)
          : config?.trade_size_usd ?? 1000,
      ),
    );
    const transitSec = Math.max(30, Math.round((opp.transfer_eta_min ?? 2) * 60));
    const expectedNetProfitUsd =
      Math.round(
        (capitalUsd * (opp.sell_price / Math.max(opp.buy_price, 1e-12) - 1) -
          capitalUsd * (opp.taker_fee_pct / 100) -
          opp.transfer_fee_usd) *
          100,
      ) / 100;

    const trade: PaperTrade = {
      uid: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      oppId: opp.id,
      pair: opp.pair,
      base: opp.base,
      buyQuote: opp.buy_quote || opp.quote,
      sellQuote: opp.sell_quote || opp.quote,
      buyExchange: opp.buy_exchange,
      buyExchangeName: opp.buy_exchange_name || opp.buy_exchange,
      sellExchange: opp.sell_exchange,
      sellExchangeName: opp.sell_exchange_name || opp.sell_exchange,
      chain: opp.best_chain,
      capitalUsd,
      entryBuyPrice: opp.buy_price,
      expectedSellPrice: opp.sell_price,
      expectedNetProfitUsd,
      takerFeePct: opp.taker_fee_pct,
      transferFeeUsd: opp.transfer_fee_usd,
      startedAtMs: Date.now(),
      transitSec,
      status: 'in_transit',
      currentSellPrice: opp.sell_price,
    };

    setPaperTrades((prev) => {
      const next = [trade, ...prev].slice(0, 100);
      savePaperTrades(next);
      return next;
    });
  };

  const navigateTab = (next: DrawerTab) => {
    if (next === activeDrawer) return;
    setActiveDrawer(next);
    setTabHistory((prev) => [...prev.slice(-19), next]);
    try {
      window.history.pushState({ tab: next }, '', `#${next}`);
    } catch {
      // ignore sandboxed iframe history restrictions
    }
  };

  const canGoBack = tabHistory.length > 1;
  const previousTab: DrawerTab | null = canGoBack ? tabHistory[tabHistory.length - 2] : null;

  const goBackTab = () => {
    if (tabHistory.length <= 1) return;
    const nextHistory = tabHistory.slice(0, -1);
    const prevTab = nextHistory[nextHistory.length - 1];
    setTabHistory(nextHistory);
    setActiveDrawer(prevTab);
  };

  // Sync browser / mobile hardware Back button with tab navigation
  useEffect(() => {
    const onPopState = (ev: PopStateEvent) => {
      const stateTab = ev.state?.tab as DrawerTab | undefined;
      if (stateTab && stateTab in TAB_LABELS) {
        setActiveDrawer(stateTab);
        setTabHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : [stateTab]));
      } else {
        setTabHistory((prev) => {
          if (prev.length <= 1) return prev;
          const next = prev.slice(0, -1);
          setActiveDrawer(next[next.length - 1]);
          return next;
        });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Initial metadata + config load
  useEffect(() => {
    Promise.all([
      fetch('/api/config').then((r) => r.json()),
      fetch('/api/exchanges').then((r) => r.json()),
      fetch('/api/opportunities').then((r) => r.json()),
    ]).then(([cfg, exRes, oppRes]) => {
      setConfig(cfg);
      setExchanges(exRes.phase1_public_exchanges || []);
      setPhase2Locked(exRes.phase2_locked_exchanges || []);
      setOpportunities(oppRes.opportunities || []);
      if (oppRes.stats) setStats(oppRes.stats);
      if (oppRes.timestamp) setLastScanTs(oppRes.timestamp);
    });
  }, []);

  // Auto-reconnecting WebSocket stream
  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/stream`);
      wsRef.current = ws;

      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'scan_update') {
            setOpportunities(msg.opportunities || []);
            if (msg.stats) setStats(msg.stats);
            if (msg.timestamp) setLastScanTs(msg.timestamp);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  // Tick freshness age every second
  useEffect(() => {
    const id = setInterval(() => {
      setLastScanAge(Math.max(0, Math.floor(Date.now() / 1000 - lastScanTs)));
    }, 1000);
    return () => clearInterval(id);
  }, [lastScanTs]);

  const handleUpdateConfig = async (next: ScannerConfig) => {
    setConfig(next);
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.scan) {
        setOpportunities(data.scan.opportunities || []);
        if (data.scan.stats) setStats(data.scan.stats);
        if (data.scan.timestamp) setLastScanTs(data.scan.timestamp);
      }
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/scan/refresh', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setOpportunities(data.opportunities || []);
        if (data.stats) setStats(data.stats);
        if (data.timestamp) setLastScanTs(data.timestamp);
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Top Navigation & Drawer Switcher */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0b101b]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            {canGoBack && previousTab && (
              <button
                onClick={goBackTab}
                title={`Back to ${TAB_LABELS[previousTab]}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090d16] px-2.5 py-2 text-xs font-semibold text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 transition"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
            )}
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-500/40">
              <Radar className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">
                ArbPulse — Best Spot Arbitrage Scanner
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span className="text-emerald-400">Phase 1: {exchanges.length} Public No-API Exchanges</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-slate-500" title={`Locked until requested: ${phase2Locked.join(', ')}`}>
                  <Lock className="h-3 w-3" /> {phase2Locked.length} API Exchanges Deferred
                </span>
              </div>
            </div>
          </div>

          {/* Main Drawers + Dedicated Cross-Quote Bridge Tab */}
          <nav className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-[#090d16] p-1">
            <button
              onClick={() => navigateTab('scanner')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'scanner'
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Radar className="h-3.5 w-3.5" />
              Spot Scanner
            </button>
            <button
              onClick={() => navigateTab('cross_quote')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'cross_quote'
                  ? 'bg-purple-500/20 text-purple-300 ring-1 ring-purple-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              USDT↔USDC
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-purple-300">
                {crossQuoteOpps.length}
              </span>
            </button>
            <button
              onClick={() => navigateTab('multi_arb')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'multi_arb'
                  ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Multi-Arb
            </button>
            <button
              onClick={() => navigateTab('analytics')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'analytics'
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Scan Analytics
            </button>
            <button
              onClick={() => navigateTab('health')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'health'
                  ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Scanner Health
            </button>
          </nav>

          {/* WS Live Badge */}
          <div className="flex items-center gap-2 font-mono text-xs">
            {wsConnected ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-400">
                <Wifi className="h-3.5 w-3.5" /> WS LIVE
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-400">
                <WifiOff className="h-3.5 w-3.5" /> RECONNECTING
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Active Drawer Content */}
      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-5">
        {canGoBack && previousTab && activeDrawer !== 'scanner' && (
          <div>
            <button
              onClick={goBackTab}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0f1623] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to {TAB_LABELS[previousTab]}
            </button>
          </div>
        )}

        {/* Live Paper-Trade Transit Reality Simulator (persists across tabs) */}
        <PaperTradePanel
          trades={paperTrades}
          opportunities={opportunities}
          onUpdateTrades={setPaperTrades}
        />

        {activeDrawer === 'scanner' && config && (
          <SpotScannerView
            mode="spot"
            config={config}
            exchanges={exchanges}
            opportunities={sameQuoteOpps}
            stats={stats}
            lastScanAge={lastScanAge}
            onUpdateConfig={handleUpdateConfig}
            onManualRefresh={handleManualRefresh}
            onOpenL2={setL2Opp}
            onPaperTrade={startPaperTrade}
            refreshing={refreshing}
          />
        )}
        {activeDrawer === 'cross_quote' && config && (
          <SpotScannerView
            mode="cross_quote"
            config={config}
            exchanges={exchanges}
            opportunities={crossQuoteOpps}
            stats={stats}
            lastScanAge={lastScanAge}
            onUpdateConfig={handleUpdateConfig}
            onManualRefresh={handleManualRefresh}
            onOpenL2={setL2Opp}
            onPaperTrade={startPaperTrade}
            refreshing={refreshing}
          />
        )}
        {activeDrawer === 'multi_arb' && <MultiArbDrawer />}
        {activeDrawer === 'analytics' && <ScanAnalyticsDrawer />}
        {activeDrawer === 'health' && <ScannerHealthDrawer />}
      </main>

      <L2OrderBookModal opportunity={l2Opp} onClose={() => setL2Opp(null)} />
    </div>
  );
}
