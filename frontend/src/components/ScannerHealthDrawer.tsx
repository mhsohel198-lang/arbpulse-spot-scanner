import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Copy,
  Cpu,
  Database,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CoinLookupResponse, HealthSnapshot } from '../types';

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}h ${m}m ${s}s`;
}

function shortAddr(addr: string): string {
  if (addr.length <= 16) return addr;
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

export const ScannerHealthDrawer: React.FC = () => {
  const [health, setHealth] = useState<HealthSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncingEx, setSyncingEx] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  // Coin / Wallet Matrix Lookup state
  const [coinInput, setCoinInput] = useState('USDT');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<CoinLookupResponse | null>(null);
  const [copiedAddr, setCopiedAddr] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/health');
      if (res.ok) setHealth(await res.json());
    } finally {
      setLoading(false);
    }
  };

  const restartExchange = async (exId: string) => {
    await fetch(`/api/health/restart/${exId}`, { method: 'POST' });
    await load();
  };

  const syncWallet = async (exId: string) => {
    setSyncingEx(exId);
    try {
      await fetch(`/api/wallets/sync/${exId}`, { method: 'POST' });
      await load();
    } finally {
      setSyncingEx(null);
    }
  };

  const syncAllWallets = async () => {
    setSyncingAll(true);
    try {
      await fetch('/api/wallets/sync-all', { method: 'POST' });
      setTimeout(() => void load(), 2500);
    } finally {
      setTimeout(() => setSyncingAll(false), 2500);
    }
  };

  const runLookup = async (coinOverride?: string) => {
    const coin = (coinOverride ?? coinInput).trim().toUpperCase();
    if (!coin) return;
    setLookupLoading(true);
    try {
      const res = await fetch(`/api/wallets/lookup/${encodeURIComponent(coin)}`);
      if (res.ok) setLookupResult(await res.json());
    } finally {
      setLookupLoading(false);
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedAddr(text);
    setTimeout(() => setCopiedAddr((cur) => (cur === text ? null : cur)), 1500);
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  if (!health) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-8 text-center text-sm text-slate-400">
        Loading Scanner Health telemetry...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Activity className="h-5 w-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-white">Scanner Health &amp; Phase 1 Wallet Audit</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={syncAllWallets}
            disabled={syncingAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <Wallet className={`h-3.5 w-3.5 ${syncingAll ? 'animate-pulse' : ''}`} />
            {syncingAll ? 'Syncing Wallets...' : 'Sync All Wallets'}
          </button>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0f1623] px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Engine Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
            CCXT / CCXT.Pro
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-white">v{health.ccxt_version}</div>
          <div className="mt-1 text-[11px] text-emerald-400">
            ccxt.pro: {health.ccxt_pro_bundled ? 'Active' : 'Off'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">WebSocket Connected</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
            {health.ws_connected_count} <span className="text-xs text-slate-500">/ {health.total_exchanges}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Live ccxt.pro streams</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">REST API Connected</div>
          <div className="mt-1 font-mono text-2xl font-bold text-sky-400">
            {health.api_connected_count} <span className="text-xs text-slate-500">/ {health.total_exchanges}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Includes auto-fallback</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Database className="h-3.5 w-3.5 text-purple-400" />
            Synced Wallets
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-purple-300">
            {(health.total_wallet_coins ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {(health.total_wallet_networks ?? 0).toLocaleString()} chain paths
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Contract Addresses
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-300">
            {(health.total_wallet_contracts ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Verified on-chain IDs</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">Watchdog Uptime</div>
          <div className="mt-1 font-mono text-lg font-bold text-emerald-300">{formatUptime(health.uptime_sec)}</div>
          <div className={`mt-1 text-[11px] ${health.error_exchange_count > 0 ? 'text-rose-400' : 'text-slate-500'}`}>
            {health.error_exchange_count} exchange error(s)
          </div>
        </div>
      </div>

      {/* ==================== COIN / WALLET MATRIX LOOKUP TOOL ==================== */}
      <div className="rounded-xl border border-cyan-500/30 bg-[#0f1623] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#0b101b] px-4 py-3">
          <div>
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
              <Wallet className="h-4 w-4 text-cyan-400" />
              Phase 1 Coin &amp; Multi-Chain Wallet Lookup (All 23 Exchanges)
            </h3>
            <p className="text-[11px] text-slate-400">
              Check Deposit/Withdraw status, chains, fees, min withdraw, confirmations &amp; contract addresses side-by-side (supports 1000x/100x prefix matching).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {['USDT', 'USDC', 'SOL', 'BTC', 'PEPE'].map((preset) => (
              <button
                key={preset}
                onClick={() => {
                  setCoinInput(preset);
                  void runLookup(preset);
                }}
                className="rounded border border-slate-700 bg-[#0f1623] px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
              >
                {preset}
              </button>
            ))}
            <div className="relative flex items-center gap-1.5">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                value={coinInput}
                onChange={(e) => setCoinInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runLookup();
                }}
                placeholder="e.g. SOL"
                className="w-28 rounded-lg border border-slate-700 bg-[#090d16] py-1.5 pl-8 pr-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
              <button
                onClick={() => void runLookup()}
                disabled={lookupLoading}
                className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {lookupLoading ? 'Checking...' : 'Check'}
              </button>
            </div>
          </div>
        </div>

        {lookupResult && (
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
              <span className="font-bold text-white">{lookupResult.coin}</span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                Found on {lookupResult.found_count} / {lookupResult.total_exchanges} exchanges
              </span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                Open Both D+W: {lookupResult.open_both_count}
              </span>
            </div>

            <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-800">
              <table className="w-full border-collapse font-mono text-[11px]">
                <thead className="sticky top-0 bg-[#0b101b] text-slate-400">
                  <tr className="border-b border-slate-800">
                    <th className="px-3 py-2 text-left">Exchange</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Networks (Fee · Conf · Contract)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {lookupResult.exchanges.map((row) => (
                    <tr key={row.exchange} className="hover:bg-[#141e30]">
                      <td className="px-3 py-2 align-top whitespace-nowrap">
                        <div className="font-sans font-semibold text-white">{row.name}</div>
                        <div className="text-[10px] text-slate-500">
                          {row.matched_symbol ? `Matched: ${row.matched_symbol}` : row.code}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-top whitespace-nowrap">
                        {!row.found ? (
                          <span className="text-slate-500">Not listed / Unsynced</span>
                        ) : (
                          <div>
                            <span
                              className={
                                row.deposit_enabled === true
                                  ? 'text-emerald-400'
                                  : row.deposit_enabled === false
                                  ? 'text-rose-400'
                                  : 'text-amber-400'
                              }
                            >
                              D:{row.deposit_enabled === true ? 'Open' : row.deposit_enabled === false ? 'Closed' : 'Check'}
                            </span>
                            {' · '}
                            <span
                              className={
                                row.withdraw_enabled === true
                                  ? 'text-emerald-400'
                                  : row.withdraw_enabled === false
                                  ? 'text-rose-400'
                                  : 'text-amber-400'
                              }
                            >
                              W:{row.withdraw_enabled === true ? 'Open' : row.withdraw_enabled === false ? 'Closed' : 'Check'}
                            </span>
                            <div className="text-[9px] text-slate-500">{row.source}</div>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {row.networks.length === 0 ? (
                          <span className="text-slate-600">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {row.networks.map((net) => {
                              const bothOpen =
                                net.deposit_enabled === true && net.withdraw_enabled === true;
                              return (
                                <div
                                  key={net.network}
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${
                                    bothOpen
                                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                                      : 'border-rose-500/25 bg-rose-500/5 text-rose-300'
                                  }`}
                                >
                                  <span className="font-bold">{net.network}</span>
                                  {net.withdraw_fee !== null && (
                                    <span className="text-slate-300">fee:{net.withdraw_fee}</span>
                                  )}
                                  {net.confirmations !== null && net.confirmations !== undefined && (
                                    <span className="text-slate-400">{net.confirmations}c</span>
                                  )}
                                  {net.contract_address && (
                                    <button
                                      onClick={() => copyText(net.contract_address!)}
                                      title={`Copy contract: ${net.contract_address}`}
                                      className="inline-flex items-center gap-0.5 rounded bg-slate-900/70 px-1 text-cyan-300 hover:text-white"
                                    >
                                      {copiedAddr === net.contract_address
                                        ? 'Copied!'
                                        : shortAddr(net.contract_address)}
                                      <Copy className="h-2.5 w-2.5" />
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Per-Exchange Telemetry Table */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden">
        <div className="border-b border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-white">Exchange Connections, Latency &amp; Wallet Coverage Status</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0b101b] font-semibold uppercase text-slate-400">
                <th className="px-3 py-2.5">Exchange</th>
                <th className="px-3 py-2.5">Engine</th>
                <th className="px-3 py-2.5">WS / API</th>
                <th className="px-3 py-2.5 text-right">Latency</th>
                <th className="px-3 py-2.5 text-right">Tickers</th>
                <th className="px-3 py-2.5 text-right">Wallet Sync &amp; Contracts</th>
                <th className="px-3 py-2.5 text-right">Errors</th>
                <th className="px-3 py-2.5">Last Error / Block Hint</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {health.exchanges.map((ex) => (
                <tr key={ex.exchange} className="hover:bg-[#141e30]">
                  <td className="px-3 py-2.5 font-sans whitespace-nowrap">
                    <div className="font-semibold text-white">
                      {ex.name} <span className="font-mono text-[10px] text-slate-500">{ex.code}</span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      ccxt:{ex.ccxt_available ? '✓' : '—'} · pro:{ex.ccxt_pro_available ? '✓' : '—'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        ex.engine === 'ccxt.pro'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : ex.engine === 'ccxt'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-purple-500/15 text-purple-300'
                      }`}
                    >
                      {ex.engine}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      {ex.ws_connected ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <Wifi className="h-3 w-3" /> WS
                        </span>
                      ) : ex.ws_supported ? (
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <WifiOff className="h-3 w-3" /> FB
                        </span>
                      ) : (
                        <span className="text-slate-500">REST</span>
                      )}
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          ex.api_connected
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : ex.status === 'error'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-amber-500/15 text-amber-400'
                        }`}
                      >
                        {ex.api_connected ? 'OK' : ex.status}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {ex.latency_ms !== null ? (
                      <span
                        className={
                          ex.latency_ms < 400
                            ? 'text-emerald-400'
                            : ex.latency_ms < 1200
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }
                      >
                        {ex.latency_ms}ms
                      </span>
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-200 whitespace-nowrap">{ex.ticker_count}</td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {ex.wallet_coins_count > 0 ? (
                      <div>
                        <div className="text-emerald-300">
                          {ex.wallet_open_both ?? 0}/{ex.wallet_coins_count} open
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {ex.wallet_networks_count ?? 0} nets ·{' '}
                          <span className={(ex.wallet_contracts_count ?? 0) > 0 ? 'text-cyan-300' : 'text-slate-500'}>
                            {ex.wallet_contracts_count ?? 0} ctr
                          </span>
                          {ex.wallet_last_sync_sec !== null && ` · ${ex.wallet_last_sync_sec}s`}
                        </div>
                      </div>
                    ) : (
                      <span className="text-amber-400">Unsynced</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <span className={ex.error_count > 0 ? 'text-rose-400 font-bold' : 'text-slate-500'}>
                      {ex.error_count}
                    </span>
                  </td>
                  <td className="max-w-[230px] px-3 py-2.5 text-[11px]" title={ex.last_error || ''}>
                    <div className="flex items-center gap-1.5">
                      {ex.block_hint === 'geo_waf' && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                          GEO/WAF
                        </span>
                      )}
                      {ex.block_hint === 'rate_limit' && (
                        <span className="shrink-0 rounded bg-purple-500/20 px-1.5 py-0.5 text-[9px] font-bold text-purple-300">
                          429 RATE
                        </span>
                      )}
                      <span className="truncate text-rose-300/90">
                        {ex.last_error || <span className="text-slate-600">None</span>}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => void syncWallet(ex.exchange)}
                        disabled={syncingEx === ex.exchange}
                        title="Re-sync Deposit/Withdraw wallet table"
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                      >
                        <Wallet className={`h-3 w-3 ${syncingEx === ex.exchange ? 'animate-pulse' : ''}`} />
                        Sync
                      </button>
                      <button
                        onClick={() => void restartExchange(ex.exchange)}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800 hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Error Feed by Exchange */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
        <div className="mb-3 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-400" />
          <h3 className="text-sm font-semibold text-white">Recent Errors by Exchange ({health.recent_errors.length})</h3>
        </div>
        <div className="max-h-60 space-y-1.5 overflow-y-auto font-mono text-xs">
          {health.recent_errors.length === 0 ? (
            <p className="text-slate-500">Zero errors recorded — all connectors healthy.</p>
          ) : (
            health.recent_errors.map((err, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2.5 rounded border border-slate-800/80 bg-[#0b101b] px-3 py-2"
              >
                <span className="text-slate-500">{new Date(err.timestamp * 1000).toLocaleTimeString()}</span>
                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold uppercase text-rose-400">
                  {err.exchange}
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                  {err.layer}
                </span>
                <span className="text-slate-300 break-all">{err.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
