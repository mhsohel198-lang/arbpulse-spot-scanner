/**
 * Institutional Best Arbitrage Quality Scorer (0–100, Grade S / A / B / C).
 *
 * Evaluates every opportunity across 6 real-world execution pillars:
 *  1. Executable Profit & Liquidity Depth (30 pts)
 *  2. Wallet & Multi-Chain Safety (25 pts)
 *  3. Transfer Speed & Transit Risk (15 pts)
 *  4. Anti-Spoof Stability & Lifetime (15 pts)
 *  5. Order Book Data Level & Price Freshness (10 pts)
 *  6. Realistic Spread & Risk Penalties (5 pts / -40 outlier/collision penalty)
 */
import { ChainPathInfo } from '../core/models';
import { OrderBookLevel } from './orderBookDepth';

export interface BestScoreInput {
  maxExecutableProfitUsd: number;
  executableQtyUsdt: number;
  target50Feasible: boolean;
  target100Feasible: boolean;
  buyWithdrawStatus: string;
  sellDepositStatus: string;
  strictChainMatch: boolean;
  chainPaths: ChainPathInfo[];
  transitRisk: 'low' | 'medium' | 'high';
  antiSpoofScore: 'L1' | 'L2+' | 'L3+' | 'L4';
  lifetimeSec: number;
  depthLevel: OrderBookLevel;
  buyAgeSec: number;
  sellAgeSec: number;
  netPct: number;
  breakEvenPct: number;
  isCollision: boolean;
  isOutlier: boolean;
}

export interface BestScoreResult {
  score: number;
  grade: 'S' | 'A' | 'B' | 'C';
  reasons: string[];
}

export function scoreBestArbitrage(input: BestScoreInput): BestScoreResult {
  let score = 0;
  const reasons: string[] = [];

  // 1. Executable Profit & Liquidity Depth (30 pts)
  if (input.target100Feasible) {
    score += 30;
    reasons.push(`$100+ Target Feasible (Exec +$${input.maxExecutableProfitUsd.toFixed(0)})`);
  } else if (input.target50Feasible) {
    score += 24;
    reasons.push(`$50+ Target Feasible (Exec +$${input.maxExecutableProfitUsd.toFixed(0)})`);
  } else if (input.maxExecutableProfitUsd >= 20) {
    score += 18;
    reasons.push(`Exec Profit +$${input.maxExecutableProfitUsd.toFixed(1)}`);
  } else if (input.maxExecutableProfitUsd >= 5) {
    score += 10;
  } else if (input.executableQtyUsdt >= 250) {
    score += 5;
  }

  // 2. Wallet & Multi-Chain Safety (25 pts)
  const bothOpen = input.buyWithdrawStatus === 'Open' && input.sellDepositStatus === 'Open';
  if (bothOpen) {
    score += 10;
    reasons.push('W:Open & D:Open');
  }
  if (input.strictChainMatch && input.chainPaths.length > 0) {
    score += 8;
    const best = input.chainPaths[0];
    if (best?.contract_verified) {
      score += 5;
      reasons.push(`Contract Verified (${best.network})`);
    } else if (best) {
      reasons.push(`Verified Path (${best.network})`);
    }
    if (input.chainPaths.length >= 2) {
      score += 2;
      reasons.push(`${input.chainPaths.length} Paths`);
    }
  }

  // 3. Transfer Speed & Transit Risk (15 pts)
  if (input.transitRisk === 'low') {
    score += 15;
    reasons.push('Fast Chain');
  } else if (input.transitRisk === 'medium') {
    score += 8;
  } else {
    score += 2;
  }

  // 4. Anti-Spoof Stability & Lifetime (15 pts)
  if (input.antiSpoofScore === 'L4' || input.lifetimeSec >= 60) {
    score += 15;
    reasons.push(`Stable (${input.lifetimeSec}s)`);
  } else if (input.antiSpoofScore === 'L3+' || input.lifetimeSec >= 20) {
    score += 11;
  } else if (input.antiSpoofScore === 'L2+' || input.lifetimeSec >= 8) {
    score += 6;
  } else {
    score += 2;
  }

  // 5. Order Book Data Verification & Freshness (10 pts)
  if (input.depthLevel === 'L3') {
    score += 6;
    reasons.push('L3 Order Book');
  } else if (input.depthLevel === 'L2') {
    score += 6;
    reasons.push('L2 Order Book');
  } else {
    score += 2;
  }

  const maxAge = Math.max(input.buyAgeSec, input.sellAgeSec);
  if (maxAge <= 10) score += 4;
  else if (maxAge <= 25) score += 2;

  // 6. Realistic Spread & Risk Penalties (5 pts / -40 penalty)
  if (input.netPct >= 0.4 && input.netPct <= 18) {
    score += 5;
  } else if (input.netPct > 18) {
    score += 1;
  }

  if (input.netPct <= input.breakEvenPct) {
    score -= 20;
  }
  if (input.isCollision || input.isOutlier) {
    score -= 40;
    reasons.unshift('Outlier/Collision Penalty');
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const grade: 'S' | 'A' | 'B' | 'C' =
    finalScore >= 85 ? 'S' : finalScore >= 70 ? 'A' : finalScore >= 50 ? 'B' : 'C';

  return { score: finalScore, grade, reasons: reasons.slice(0, 5) };
}
