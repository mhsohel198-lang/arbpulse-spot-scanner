/**
 * 24-Hour Persistent Scan Analytics Store.
 * Tracks profitable opportunities with 5-minute deduplication and 48h retention,
 * persisted atomically to disk so server restarts never lose analytics or CSV history.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ArbitrageOpportunity, CompletedOpportunityRecord } from '../core/models';

interface OpportunityEvent {
  ts: number; // unix seconds
  hour_bucket: string; // "YYYY-MM-DD HH:00" UTC
  opp_id: string;
  pair: string;
  buy_exchange: string;
  sell_exchange: string;
  net_pct: number;
  net_profit_usd: number;
}

export function formatUtcHourBucket(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:00`;
}

function csvEscape(val: string | number | boolean | null | undefined): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export class AnalyticsStore {
  private events: OpportunityEvent[] = [];
  private dedupCache = new Map<string, number>();
  private dedupWindowSec: number;
  private completedHistory: CompletedOpportunityRecord[] = [];
  private maxCompletedRecords = 1000;
  private persistPath: string | null;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(dedupWindowSec = 300, persistPath: string | null = null) {
    this.dedupWindowSec = dedupWindowSec;
    this.persistPath = persistPath;
    if (this.persistPath) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf-8'));
      const cutoff = Date.now() / 1000 - 48 * 3600;
      if (Array.isArray(raw?.events)) {
        this.events = raw.events.filter(
          (e: OpportunityEvent) => e && typeof e.ts === 'number' && e.ts >= cutoff,
        );
        for (const e of this.events) {
          const prev = this.dedupCache.get(e.opp_id) ?? 0;
          if (e.ts > prev) this.dedupCache.set(e.opp_id, e.ts);
        }
      }
      if (Array.isArray(raw?.completedHistory)) {
        this.completedHistory = raw.completedHistory
          .filter(
            (r: CompletedOpportunityRecord) =>
              r && typeof r.vanished_at === 'number' && r.vanished_at >= cutoff,
          )
          .slice(0, this.maxCompletedRecords);
      }
    } catch {
      // start fresh if file is corrupted or unreadable
    }
  }

  private scheduleSave(): void {
    if (!this.persistPath) return;
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushToDisk();
    }, 5000);
  }

  public flushToDisk(): void {
    if (!this.persistPath || !this.dirty) return;
    this.dirty = false;
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.persistPath}.tmp`;
      const payload = JSON.stringify({
        saved_at: Date.now() / 1000,
        events: this.events,
        completedHistory: this.completedHistory,
      });
      fs.writeFileSync(tmp, payload, 'utf-8');
      fs.renameSync(tmp, this.persistPath);
    } catch {
      // ephemeral filesystem fallback — keep data in memory
    }
  }

  public recordOpportunities(
    opportunities: ArbitrageOpportunity[],
    nowSec = Date.now() / 1000,
  ): number {
    const hourBucket = formatUtcHourBucket(nowSec);
    let inserted = 0;

    for (const opp of opportunities) {
      if (opp.net_pct <= 0 || opp.is_collision) continue;
      const lastLogged = this.dedupCache.get(opp.id) ?? 0;
      if (nowSec - lastLogged < this.dedupWindowSec) continue;

      this.dedupCache.set(opp.id, nowSec);
      this.events.push({
        ts: nowSec,
        hour_bucket: hourBucket,
        opp_id: opp.id,
        pair: opp.pair,
        buy_exchange: opp.buy_exchange,
        sell_exchange: opp.sell_exchange,
        net_pct: opp.net_pct,
        net_profit_usd: opp.net_profit_usd,
      });
      inserted += 1;
    }

    if (inserted > 0) {
      const cutoff = nowSec - 48 * 3600;
      this.events = this.events.filter((e) => e.ts >= cutoff);
      this.scheduleSave();
    }

    return inserted;
  }

  public recordCompleted(
    records: CompletedOpportunityRecord[],
    nowSec = Date.now() / 1000,
  ): number {
    if (records.length === 0) return 0;
    let added = 0;
    for (const rec of records) {
      if (rec.peak_net_pct <= 0) continue;
      this.completedHistory.unshift(rec);
      added += 1;
    }
    if (added > 0) {
      const cutoff = nowSec - 48 * 3600;
      this.completedHistory = this.completedHistory
        .filter((r) => r.vanished_at >= cutoff)
        .slice(0, this.maxCompletedRecords);
      this.scheduleSave();
    }
    return added;
  }

  public clearCompletedHistory(): void {
    this.completedHistory = [];
    this.scheduleSave();
  }

  public getCompletedHistory(limit = 250) {
    const all = this.completedHistory;
    const total = all.length;
    let sumLifetime = 0;
    let maxExecProfit = 0;
    let target50Hits = 0;
    let target100Hits = 0;
    const pairCounts = new Map<string, { count: number; avgLifetime: number; maxProfit: number }>();

    for (const r of all) {
      sumLifetime += r.lifetime_sec;
      if (r.peak_exec_profit_usd > maxExecProfit) maxExecProfit = r.peak_exec_profit_usd;
      if (r.target_50_met) target50Hits += 1;
      if (r.target_100_met) target100Hits += 1;
      const cur = pairCounts.get(r.pair);
      if (!cur) {
        pairCounts.set(r.pair, {
          count: 1,
          avgLifetime: r.lifetime_sec,
          maxProfit: r.peak_exec_profit_usd,
        });
      } else {
        cur.avgLifetime = (cur.avgLifetime * cur.count + r.lifetime_sec) / (cur.count + 1);
        cur.count += 1;
        if (r.peak_exec_profit_usd > cur.maxProfit) cur.maxProfit = r.peak_exec_profit_usd;
      }
    }

    const topRepeatingPairs = Array.from(pairCounts.entries())
      .map(([pair, info]) => ({
        pair,
        count: info.count,
        avg_lifetime_sec: Math.round(info.avgLifetime),
        max_exec_profit_usd: Math.round(info.maxProfit * 100) / 100,
      }))
      .sort((a, b) => b.count - a.count || b.max_exec_profit_usd - a.max_exec_profit_usd)
      .slice(0, 10);

    return {
      total_completed: total,
      avg_lifetime_sec: total > 0 ? Math.round(sumLifetime / total) : 0,
      max_exec_profit_usd: Math.round(maxExecProfit * 100) / 100,
      target_50_hits: target50Hits,
      target_100_hits: target100Hits,
      top_repeating_pairs: topRepeatingPairs,
      records: all.slice(0, Math.max(1, Math.min(limit, 1000))),
    };
  }

  public exportCompletedCsv(): string {
    const headers = [
      'Pair',
      'Buy Exchange',
      'Sell Exchange',
      'Best Chain',
      'Transfer ETA (min)',
      'First Seen (UTC)',
      'Vanished (UTC)',
      'Lifetime (sec)',
      'Peak Net %',
      'Last Net %',
      'Peak Exec Profit ($)',
      'Last Exec Profit ($)',
      'Peak Exec Qty (USDT)',
      'Peak Score',
      'Best Grade',
      'Spread Stability',
      '$50 Target Met',
      '$100 Target Met',
      'Samples',
    ];
    const lines = [headers.join(',')];
    for (const r of this.completedHistory) {
      lines.push(
        [
          csvEscape(r.pair),
          csvEscape(r.buy_exchange_name || r.buy_exchange),
          csvEscape(r.sell_exchange_name || r.sell_exchange),
          csvEscape(r.best_chain ?? ''),
          csvEscape(r.transfer_eta_min ?? ''),
          csvEscape(new Date(r.first_seen_at * 1000).toISOString()),
          csvEscape(new Date(r.vanished_at * 1000).toISOString()),
          csvEscape(r.lifetime_sec),
          csvEscape(r.peak_net_pct),
          csvEscape(r.last_net_pct),
          csvEscape(r.peak_exec_profit_usd.toFixed(2)),
          csvEscape(r.last_exec_profit_usd.toFixed(2)),
          csvEscape(r.peak_executable_qty_usdt.toFixed(2)),
          csvEscape(r.peak_score),
          csvEscape(r.best_grade),
          csvEscape(r.spread_stability_score),
          csvEscape(r.target_50_met ? 'Yes' : 'No'),
          csvEscape(r.target_100_met ? 'Yes' : 'No'),
          csvEscape(r.samples_count),
        ].join(','),
      );
    }
    return lines.join('\r\n') + '\r\n';
  }

  public get24hSummary(nowSec = Date.now() / 1000) {
    const nowDate = new Date(nowSec * 1000);
    const currentHourMs = Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      nowDate.getUTCHours(),
      0,
      0,
      0,
    );
    const currentHourSec = currentHourMs / 1000;
    const currentHourKey = formatUtcHourBucket(currentHourSec);
    const cutoffTs = nowSec - 24 * 3600;

    const hourKeys: string[] = [];
    for (let i = 23; i >= 0; i -= 1) {
      hourKeys.push(formatUtcHourBucket(currentHourSec - i * 3600));
    }

    const hourlyAccum = new Map<
      string,
      { count: number; sumNetPct: number; maxNetPct: number }
    >();
    for (const hk of hourKeys) {
      hourlyAccum.set(hk, { count: 0, sumNetPct: 0, maxNetPct: 0 });
    }

    const exchangeHourly = new Map<string, Map<string, number>>();
    const runningHourByExchange = new Map<string, number>();
    let total24h = 0;
    let runningHourTotal = 0;

    for (const ev of this.events) {
      if (ev.ts < cutoffTs) continue;
      const bucket = hourlyAccum.get(ev.hour_bucket);
      if (!bucket) continue;

      bucket.count += 1;
      bucket.sumNetPct += ev.net_pct;
      if (ev.net_pct > bucket.maxNetPct) bucket.maxNetPct = ev.net_pct;
      total24h += 1;
      if (ev.hour_bucket === currentHourKey) {
        runningHourTotal += 1;
      }

      for (const ex of [ev.buy_exchange, ev.sell_exchange]) {
        let exMap = exchangeHourly.get(ex);
        if (!exMap) {
          exMap = new Map(hourKeys.map((k) => [k, 0]));
          exchangeHourly.set(ex, exMap);
        }
        exMap.set(ev.hour_bucket, (exMap.get(ev.hour_bucket) ?? 0) + 1);
        if (ev.hour_bucket === currentHourKey) {
          runningHourByExchange.set(ex, (runningHourByExchange.get(ex) ?? 0) + 1);
        }
      }
    }

    const hourly24h = hourKeys.map((hk) => {
      const b = hourlyAccum.get(hk)!;
      const avg = b.count > 0 ? Math.round((b.sumNetPct / b.count) * 100) / 100 : 0;
      return {
        hour_bucket: hk,
        hour_label: hk.slice(11, 16),
        count: b.count,
        avg_net_pct: avg,
        max_net_pct: Math.round(b.maxNetPct * 100) / 100,
        is_current_hour: hk === currentHourKey,
      };
    });

    const exchangeMatrix = Array.from(exchangeHourly.entries())
      .map(([exchange, bucketCounts]) => {
        let total = 0;
        const hourly = hourKeys.map((hk) => {
          const count = bucketCounts.get(hk) ?? 0;
          total += count;
          return {
            hour_label: hk.slice(11, 16),
            hour_bucket: hk,
            count,
          };
        });
        return {
          exchange,
          total_24h: total,
          running_hour_count: runningHourByExchange.get(exchange) ?? 0,
          hourly,
        };
      })
      .sort((a, b) => b.total_24h - a.total_24h);

    const runningExList = Array.from(runningHourByExchange.entries())
      .map(([exchange, count]) => ({ exchange, count }))
      .sort((a, b) => b.count - a.count);

    let peakHour: (typeof hourly24h)[number] | null = null;
    for (const h of hourly24h) {
      if (!peakHour || h.count > peakHour.count) {
        peakHour = h;
      }
    }

    return {
      generated_at: nowSec,
      total_24h: total24h,
      peak_hour: peakHour && peakHour.count > 0 ? peakHour.hour_label : '—',
      peak_hour_count: peakHour ? peakHour.count : 0,
      top_exchange: exchangeMatrix.length > 0 ? exchangeMatrix[0].exchange : '—',
      running_hour: {
        hour_bucket: currentHourKey,
        hour_label: `${currentHourKey.slice(11, 16)} UTC`,
        total: runningHourTotal,
        exchanges: runningExList,
      },
      hourly_24h: hourly24h,
      exchange_hourly_matrix: exchangeMatrix,
    };
  }
}
