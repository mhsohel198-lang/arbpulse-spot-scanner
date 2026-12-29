export type FeedMode = 'live' | '5s' | '15s' | '30s' | '1m' | '2m' | '5m' | '10m' | 'manual';
export type AntiSpoofLevel = 'off' | 'L2+' | 'L3+' | 'L4';

export interface ScannerConfig {
  running: boolean;
  feed_mode: FeedMode;
  buy_exchanges: string[];
  sell_exchanges: string[];
  hide_collisions: boolean;
  open_wallets_only: boolean;
  include_transfer_fee: boolean;
  filter_transit_risk: boolean;
  break_even_met: boolean;
  hide_thin_books: boolean;
  strict_same_chain: boolean;
  anti_spoof: AntiSpoofLevel;
  alerts_enabled: boolean;
  min_net_pct: number;
  max_spread_pct: number;
  trade_size_usd: number;
  quote_currencies: string[];
  pinned_ids: string[];
  watchlist_pairs: string[];
  blacklisted_pairs: string[];
}

export interface ExchangeMetaInfo {
  id: string;
  name: string;
  code: string;
  ws_supported: boolean;
  taker_fee_pct: number;
  wallet_api_type: string;
  notes: string;
}

export interface ChainPathInfo {
  network: string;
  withdraw_fee_coins: number | null;
  withdraw_fee_usd: number | null;
  contract_verified: boolean;
  speed: 'fast' | 'medium' | 'slow';
  eta_min?: number;
  is_best: boolean;
}

export interface ArbitrageOpportunity {
  id: string;
  pair: string;
  base: string;
  quote: string;
  buy_quote?: string;
  sell_quote?: string;
  is_cross_quote?: boolean;
  quote_fx_rate?: number;
  buy_exchange: string;
  buy_exchange_name?: string;
  buy_code: string;
  buy_url: string;
  sell_exchange: string;
  sell_exchange_name?: string;
  sell_code: string;
  sell_url: string;
  buy_withdraw_status: string;
  buy_deposit_status: string;
  sell_withdraw_status: string;
  sell_deposit_status: string;
  shared_chains: string[];
  chain_paths?: ChainPathInfo[];
  best_chain: string | null;
  transfer_eta_min?: number | null;
  strict_chain_match: boolean;
  buy_price: number;
  sell_price: number;
  buy_price_trend?: 'up' | 'down' | 'flat';
  sell_price_trend?: 'up' | 'down' | 'flat';
  buy_age_sec: number;
  sell_age_sec: number;
  gross_pct: number;
  net_pct: number;
  break_even_pct: number;
  trend: 'up' | 'down' | 'flat';
  spread_stability_score?: number;
  spread_stability_label?: 'Steady' | 'Moderate' | 'Volatile';
  taker_fee_pct: number;
  transfer_fee_usd: number;
  net_profit_usd: number;
  book_depth_label: 'Deep' | 'Medium' | 'Thin';
  depth_level?: 'L1' | 'L2' | 'L3';
  buy_liquidity_usd?: number;
  sell_liquidity_usd?: number;
  executable_qty_usdt?: number;
  max_executable_profit_usd?: number;
  optimal_capital_usd?: number;
  optimal_roi_pct?: number;
  buy_slippage_pct?: number;
  sell_slippage_pct?: number;
  total_slippage_pct?: number;
  target_20_capital_usd?: number | null;
  target_20_feasible?: boolean;
  target_50_capital_usd?: number | null;
  target_50_feasible?: boolean;
  target_100_capital_usd?: number | null;
  target_100_feasible?: boolean;
  l3_orders_count?: number;
  cap_50_value: number;
  cap_100_value: number;
  est_liquidity_usd: number;
  is_collision: boolean;
  collision_reason: string | null;
  is_outlier: boolean;
  outlier_label: string | null;
  transit_risk: 'low' | 'medium' | 'high';
  anti_spoof_score: 'L1' | 'L2+' | 'L3+' | 'L4';
  first_seen_at?: number;
  lifetime_sec?: number;
  best_score?: number;
  best_grade?: 'S' | 'A' | 'B' | 'C';
  best_reasons?: string[];
  detected_at: number;
}

export interface CompletedOpportunityRecord {
  id: string;
  pair: string;
  base: string;
  quote: string;
  buy_exchange: string;
  buy_exchange_name: string;
  sell_exchange: string;
  sell_exchange_name: string;
  best_chain: string | null;
  transfer_eta_min: number | null;
  first_seen_at: number;
  vanished_at: number;
  lifetime_sec: number;
  peak_net_pct: number;
  last_net_pct: number;
  peak_exec_profit_usd: number;
  last_exec_profit_usd: number;
  peak_executable_qty_usdt: number;
  peak_score: number;
  best_grade: 'S' | 'A' | 'B' | 'C';
  spread_stability_score: number;
  target_50_met: boolean;
  target_100_met: boolean;
  samples_count: number;
}

export interface CompletedHistoryResponse {
  total_completed: number;
  avg_lifetime_sec: number;
  max_exec_profit_usd: number;
  target_50_hits: number;
  target_100_hits: number;
  top_repeating_pairs: {
    pair: string;
    count: number;
    avg_lifetime_sec: number;
    max_exec_profit_usd: number;
  }[];
  records: CompletedOpportunityRecord[];
}

export interface ScanStats {
  collisions_count: number;
  paused_wallets_count: number;
  total_opportunities: number;
}

export interface HourlyBucket {
  hour_bucket: string;
  hour_label: string;
  count: number;
  avg_net_pct: number;
  max_net_pct: number;
  is_current_hour: boolean;
}

export interface ExchangeHourlyRow {
  exchange: string;
  total_24h: number;
  running_hour_count: number;
  hourly: { hour_label: string; hour_bucket: string; count: number }[];
}

export interface AnalyticsSummary {
  generated_at: number;
  total_24h: number;
  peak_hour: string;
  peak_hour_count: number;
  top_exchange: string;
  running_hour: {
    hour_bucket: string;
    hour_label: string;
    total: number;
    exchanges: { exchange: string; count: number }[];
  };
  hourly_24h: HourlyBucket[];
  exchange_hourly_matrix: ExchangeHourlyRow[];
}

export interface ExchangeHealthItem {
  exchange: string;
  name: string;
  code: string;
  phase: string;
  enabled_buy: boolean;
  enabled_sell: boolean;
  engine: 'ccxt.pro' | 'ccxt' | 'direct_rest';
  ws_supported: boolean;
  ws_connected: boolean;
  api_connected: boolean;
  ccxt_available: boolean;
  ccxt_pro_available: boolean;
  status: 'connected' | 'rest_fallback' | 'reconnecting' | 'error' | 'disabled';
  latency_ms: number | null;
  ticker_count: number;
  wallet_coins_count: number;
  wallet_open_both?: number;
  wallet_closed_any?: number;
  wallet_networks_count?: number;
  wallet_contracts_count?: number;
  wallet_last_sync_sec: number | null;
  block_hint?: 'geo_waf' | 'rate_limit' | 'none';
  reconnect_count: number;
  error_count: number;
  last_error: string | null;
  last_heartbeat_sec: number | null;
}

export interface CoinLookupNetwork {
  network: string;
  deposit_enabled: boolean | null;
  withdraw_enabled: boolean | null;
  withdraw_fee: number | null;
  min_withdraw?: number | null;
  contract_address?: string | null;
  confirmations?: number | null;
}

export interface CoinLookupExchangeRow {
  exchange: string;
  name: string;
  code: string;
  found: boolean;
  matched_symbol: string | null;
  deposit_enabled: boolean | null;
  withdraw_enabled: boolean | null;
  source: 'public_api' | 'ccxt' | 'unverified';
  updated_at: number | null;
  networks: CoinLookupNetwork[];
}

export interface CoinLookupResponse {
  coin: string;
  total_exchanges: number;
  found_count: number;
  open_both_count: number;
  exchanges: CoinLookupExchangeRow[];
}

export interface ExchangeErrorEvent {
  timestamp: number;
  exchange: string;
  layer: string;
  message: string;
}

export interface HealthSnapshot {
  uptime_sec: number;
  ccxt_version: string;
  ccxt_pro_bundled: boolean;
  total_exchanges: number;
  ws_connected_count: number;
  api_connected_count: number;
  error_exchange_count: number;
  total_wallet_coins?: number;
  total_wallet_networks?: number;
  total_wallet_contracts?: number;
  exchanges: ExchangeHealthItem[];
  recent_errors: ExchangeErrorEvent[];
}
