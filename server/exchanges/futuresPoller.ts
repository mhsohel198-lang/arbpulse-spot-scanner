/**
 * Public No-API Perpetual Futures & Funding Rate Poller + Spot↔Futures Basis Arbitrage Scanner.
 * Polls public USDT-M Perpetual contracts from Phase 1 exchanges (Gate.io, KuCoin, Bitget, WhiteBIT, HTX).
 */
import { ScannerConfig, TickerData } from '../core/models';
import { formatTradeUrl, PUBLIC_EXCHANGES } from './registry';

export interface FuturesTicker {
  exchange: string;
  exchange_name: string;
  base: string;
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  funding_rate_pct: number; // e.g. 0.01 = 0.01% per 8h
  volume_24h_usd: number;
  updated_at: number;
}

export interface SpotFuturesOpportunity {
  id: string;
  base: string;
  pair: string;
  same_exchange: boolean;
  spot_exchange: string;
  spot_exchange_name: string;
  spot_ask: number;
  spot_url: string;
  futures_exchange: string;
  futures_exchange_name: string;
  futures_bid: number;
  futures_symbol: string;
  basis_pct: number; // (futures_bid - spot_ask) / spot_ask * 100
  net_basis_pct: number; // after spot + futures taker fees
  funding_rate_8h_pct: number;
  funding_apr_pct: number; // funding_rate_8h_pct * 3 * 365
  est_8h_total_pct: number; // net_basis_pct + funding_rate_8h_pct
  est_profit_usd: number; // on trade_size_usd
  futures_volume_24h_usd: number;
  strategy: string;
  detected_at: number;
}

function roundTo(v: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

async function fetchJson(url: string, timeoutMs = 8000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'ArbPulse/2.0' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export class PublicFuturesPoller {
  public tickers: Record<string, Record<string, FuturesTicker>> = {};
  private timer: NodeJS.Timeout | null = null;
  private pollIntervalMs: number;

  constructor(pollIntervalSec = 25) {
    this.pollIntervalMs = pollIntervalSec * 1000;
  }

  public start(): void {
    this.pollAll().catch(() => {});
    this.timer = setInterval(() => {
      this.pollAll().catch(() => {});
    }, this.pollIntervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async pollAll(): Promise<void> {
    await Promise.allSettled([
      this.pollGate(),
      this.pollBitget(),
      this.pollKucoin(),
      this.pollWhitebit(),
    ]);
  }

  private async pollGate(): Promise<void> {
    const data = await fetchJson('https://api.gateio.ws/api/v4/futures/usdt/tickers');
    if (!Array.isArray(data)) return;
    const now = Date.now() / 1000;
    const map: Record<string, FuturesTicker> = {};
    for (const item of data) {
      const contract = String(item.contract || '');
      if (!contract.endsWith('_USDT')) continue;
      const base = contract.replace('_USDT', '').toUpperCase();
      const bid = Number(item.highest_bid || item.last || 0);
      const ask = Number(item.lowest_ask || item.last || 0);
      const last = Number(item.last || 0);
      if (bid <= 0 || ask <= 0) continue;
      const fr = Number(item.funding_rate || 0) * 100;
      const vol = Number(item.volume_24h_quote || item.volume_24h_settle || 0);
      map[base] = {
        exchange: 'gate',
        exchange_name: 'Gate.io',
        base,
        symbol: contract,
        bid,
        ask,
        last,
        funding_rate_pct: roundTo(fr, 4),
        volume_24h_usd: vol,
        updated_at: now,
      };
    }
    if (Object.keys(map).length > 0) this.tickers.gate = map;
  }

  private async pollBitget(): Promise<void> {
    const json = await fetchJson(
      'https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES',
    );
    const data = json?.data;
    if (!Array.isArray(data)) return;
    const now = Date.now() / 1000;
    const map: Record<string, FuturesTicker> = {};
    for (const item of data) {
      const sym = String(item.symbol || '');
      if (!sym.endsWith('USDT')) continue;
      const base = sym.slice(0, -4).toUpperCase();
      const bid = Number(item.bidPr || item.lastPr || 0);
      const ask = Number(item.askPr || item.lastPr || 0);
      const last = Number(item.lastPr || 0);
      if (bid <= 0 || ask <= 0) continue;
      const fr = Number(item.fundingRate || 0) * 100;
      const vol = Number(item.usdtVolume || 0);
      map[base] = {
        exchange: 'bitget',
        exchange_name: 'Bitget',
        base,
        symbol: sym,
        bid,
        ask,
        last,
        funding_rate_pct: roundTo(fr, 4),
        volume_24h_usd: vol,
        updated_at: now,
      };
    }
    if (Object.keys(map).length > 0) this.tickers.bitget = map;
  }

  private async pollKucoin(): Promise<void> {
    const json = await fetchJson('https://api-futures.kucoin.com/api/v1/contracts/active');
    const data = json?.data;
    if (!Array.isArray(data)) return;
    const now = Date.now() / 1000;
    const map: Record<string, FuturesTicker> = {};
    for (const item of data) {
      const sym = String(item.symbol || '');
      if (!sym.endsWith('USDTM')) continue;
      let base = String(item.baseCurrency || sym.replace('USDTM', '')).toUpperCase();
      if (base === 'XBT') base = 'BTC';
      const px = Number(item.markPrice || item.lastTradePrice || 0);
      if (px <= 0) continue;
      const fr = Number(item.fundingFeeRate || 0) * 100;
      const vol = Number(item.turnoverOf24h || 0);
      map[base] = {
        exchange: 'kucoin',
        exchange_name: 'KuCoin',
        base,
        symbol: sym,
        bid: px,
        ask: px,
        last: px,
        funding_rate_pct: roundTo(fr, 4),
        volume_24h_usd: vol,
        updated_at: now,
      };
    }
    if (Object.keys(map).length > 0) this.tickers.kucoin = map;
  }

  private async pollWhitebit(): Promise<void> {
    const json = await fetchJson('https://whitebit.com/api/v4/public/futures');
    const data = json?.result;
    if (!Array.isArray(data)) return;
    const now = Date.now() / 1000;
    const map: Record<string, FuturesTicker> = {};
    for (const item of data) {
      const sym = String(item.ticker_id || '');
      if (!sym.endsWith('_PERP')) continue;
      const base = sym.replace('_PERP', '').toUpperCase();
      const px = Number(item.last_price || 0);
      if (px <= 0) continue;
      const fr = Number(item.funding_rate || 0) * 100;
      const vol = Number(item.target_volume || item.quote_volume || 0);
      map[base] = {
        exchange: 'whitebit',
        exchange_name: 'WhiteBIT',
        base,
        symbol: sym,
        bid: px,
        ask: px,
        last: px,
        funding_rate_pct: roundTo(fr, 4),
        volume_24h_usd: vol,
        updated_at: now,
      };
    }
    if (Object.keys(map).length > 0) this.tickers.whitebit = map;
  }
}

export function scanSpotFuturesArbitrage(
  spotTickersByExchange: Record<string, Record<string, TickerData>>,
  futuresTickersByExchange: Record<string, Record<string, FuturesTicker>>,
  config: ScannerConfig,
  nowSec = Date.now() / 1000,
): SpotFuturesOpportunity[] {
  const nowMs = Math.floor(nowSec * 1000);
  const buySet = new Set(config.buy_exchanges);
  const tradeSize = Math.max(config.trade_size_usd, 10);
  const results: SpotFuturesOpportunity[] = [];

  for (const [futExId, futMap] of Object.entries(futuresTickersByExchange)) {
    for (const fut of Object.values(futMap)) {
      if (fut.bid <= 0 || fut.volume_24h_usd < 50_000) continue;
      if (nowSec - fut.updated_at > 180) continue;

      for (const spotExId of buySet) {
        const spotMeta = PUBLIC_EXCHANGES[spotExId];
        const spot = spotTickersByExchange[spotExId]?.[`${fut.base}/USDT`];
        if (!spotMeta || !spot || spot.ask <= 0) continue;
        const ageSec = Math.max(0, Math.floor((nowMs - spot.timestamp_ms) / 1000));
        if (ageSec > 120) continue;

        const basisPct = ((fut.bid - spot.ask) / spot.ask) * 100;
        if (basisPct > 25 || basisPct < -5) continue;

        const totalFeePct = (spotMeta.taker_fee + 0.0005) * 100; // spot taker + ~0.05% perp taker
        const netBasisPct = basisPct - totalFeePct;
        const est8hTotalPct = netBasisPct + fut.funding_rate_pct;

        // Show profitable Cash-and-Carry (either positive net basis OR strong positive funding >= 0.03%/8h with reasonable basis)
        if (est8hTotalPct < Math.max(0.05, config.min_net_pct)) continue;

        const fundingAprPct = roundTo(fut.funding_rate_pct * 3 * 365, 1);

        results.push({
          id: `sf|${fut.base}|${spotExId}|${futExId}`,
          base: fut.base,
          pair: `${fut.base}/USDT`,
          same_exchange: spotExId === futExId,
          spot_exchange: spotExId,
          spot_exchange_name: spotMeta.name,
          spot_ask: spot.ask,
          spot_url: formatTradeUrl(spotMeta, fut.base, 'USDT'),
          futures_exchange: futExId,
          futures_exchange_name: fut.exchange_name,
          futures_bid: fut.bid,
          futures_symbol: fut.symbol,
          basis_pct: roundTo(basisPct, 3),
          net_basis_pct: roundTo(netBasisPct, 3),
          funding_rate_8h_pct: fut.funding_rate_pct,
          funding_apr_pct: fundingAprPct,
          est_8h_total_pct: roundTo(est8hTotalPct, 3),
          est_profit_usd: roundTo(tradeSize * (est8hTotalPct / 100), 2),
          futures_volume_24h_usd: roundTo(fut.volume_24h_usd, 0),
          strategy:
            spotExId === futExId
              ? 'Same-Ex Cash & Carry (Buy Spot + Short Perp)'
              : 'Cross-Ex Basis (Buy Spot + Short Perp)',
          detected_at: nowSec,
        });
      }
    }
  }

  // Prioritize same-exchange Cash & Carry + highest 8h yield
  results.sort((a, b) => b.est_8h_total_pct - a.est_8h_total_pct);
  return results.slice(0, 150);
}
