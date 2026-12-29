/**
 * Public Deposit/Withdraw & Network Status Poller (Zero API Keys Required).
 */
import ccxt from 'ccxt';
import { CoinWalletStatus, NetworkStatus } from '../core/models';
import { ExchangeMeta, PUBLIC_EXCHANGES } from './registry';

const CHAIN_ALIASES: Record<string, string> = {
  ETH: 'ERC20',
  ETHEREUM: 'ERC20',
  ERC20: 'ERC20',
  ETHERC20: 'ERC20',
  ETHEREUMERC20: 'ERC20',
  TRX: 'TRC20',
  TRON: 'TRC20',
  TRC20: 'TRC20',
  TRXTRC20: 'TRC20',
  TRONTRC20: 'TRC20',
  BSC: 'BEP20',
  BNB: 'BEP20',
  BEP20: 'BEP20',
  BSCBEP20: 'BEP20',
  BNBSMARTCHAIN: 'BEP20',
  BNBSMARTCHAINBEP20: 'BEP20',
  ETHBSC: 'BEP20',
  SOL: 'SOL',
  SOLANA: 'SOL',
  SPL: 'SOL',
  SOLSPL: 'SOL',
  MATIC: 'POLYGON',
  POLYGON: 'POLYGON',
  POLYGONPOS: 'POLYGON',
  MATICPOS: 'POLYGON',
  ETHMATIC: 'POLYGON',
  POL: 'POLYGON',
  ARB: 'ARBITRUM',
  ARB1: 'ARBITRUM',
  ARBONE: 'ARBITRUM',
  ARBITRUM: 'ARBITRUM',
  ARBITRUMONE: 'ARBITRUM',
  ARBEVM: 'ARBITRUM',
  ETHARB: 'ARBITRUM',
  OP: 'OPTIMISM',
  OPTIMISM: 'OPTIMISM',
  OPT: 'OPTIMISM',
  OPETH: 'OPTIMISM',
  ETHOP: 'OPTIMISM',
  BASE: 'BASE',
  BASEEVM: 'BASE',
  BASEETH: 'BASE',
  ETHBASE: 'BASE',
  AVAX: 'AVAXC',
  AVAXC: 'AVAXC',
  AVAXCCHAIN: 'AVAXC',
  CCHAIN: 'AVAXC',
  AVALANCHE: 'AVAXC',
  AVALANCHEC: 'AVAXC',
  AVALANCHECCHAIN: 'AVAXC',
  BTC: 'BTC',
  BITCOIN: 'BTC',
  TON: 'TON',
  TONCOIN: 'TON',
  SUI: 'SUI',
  APT: 'APTOS',
  APTOS: 'APTOS',
  NEAR: 'NEAR',
  FTM: 'FANTOM',
  FANTOM: 'FANTOM',
  SONIC: 'SONIC',
  XRP: 'XRP',
  RIPPLE: 'XRP',
  LTC: 'LTC',
  LITECOIN: 'LTC',
  DOGE: 'DOGE',
  ADA: 'CARDANO',
  CARDANO: 'CARDANO',
  DOT: 'POLKADOT',
  POLKADOT: 'POLKADOT',
  ATOM: 'COSMOS',
  COSMOS: 'COSMOS',
  KCC: 'KCC',
  ZKSYNC: 'ZKSYNC',
  ZKSYNCERA: 'ZKSYNC',
  ZKSYNC2: 'ZKSYNC',
  LINEA: 'LINEA',
  SCROLL: 'SCROLL',
  MANTLE: 'MANTLE',
  MNT: 'MANTLE',
  BLAST: 'BLAST',
  STARKNET: 'STARKNET',
  STRK: 'STARKNET',
  OPBNB: 'OPBNB',
  CRONOS: 'CRONOS',
  CRO: 'CRONOS',
  ALGO: 'ALGORAND',
  ALGORAND: 'ALGORAND',
  HBAR: 'HEDERA',
  HEDERA: 'HEDERA',
  XLM: 'STELLAR',
  STELLAR: 'STELLAR',
  SEI: 'SEI',
  INJ: 'INJECTIVE',
  INJECTIVE: 'INJECTIVE',
  CELO: 'CELO',
  RON: 'RONIN',
  RONIN: 'RONIN',
  CORE: 'CORE',
  KAVA: 'KAVA',
  METIS: 'METIS',
  MODE: 'MODE',
  BERA: 'BERACHAIN',
  BERACHAIN: 'BERACHAIN',
  DEGEN: 'DEGEN',
  KAS: 'KASPA',
  KASPA: 'KASPA',
  ICP: 'ICP',
  FIL: 'FILECOIN',
  FILECOIN: 'FILECOIN',
  VET: 'VECHAIN',
  VECHAIN: 'VECHAIN',
  EOS: 'EOS',
  XTZ: 'TEZOS',
  TEZOS: 'TEZOS',
  FLOW: 'FLOW',
  CHZ: 'CHILIZ',
  CHILIZ: 'CHILIZ',
  TIA: 'CELESTIA',
  CELESTIA: 'CELESTIA',
  OSMO: 'OSMOSIS',
  OSMOSIS: 'OSMOSIS',
};

export function normalizeChain(raw: string | null | undefined): string {
  if (!raw) return 'NATIVE';
  const cleaned = raw
    .toUpperCase()
    .replaceAll('MAINNET', '')
    .replaceAll('NETWORK', '')
    .replace(/[^A-Z0-9]/g, '')
    .trim();
  if (!cleaned) return 'NATIVE';
  return CHAIN_ALIASES[cleaned] ?? cleaned;
}

function toBool(val: unknown): boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return Boolean(val);
  if (typeof val === 'string') {
    const v = val.trim().toLowerCase();
    if (['true', '1', 'yes', 'open', 'online', 'enabled', 'active', 'allowed'].includes(v)) {
      return true;
    }
    if (
      ['false', '0', 'no', 'closed', 'offline', 'disabled', 'suspended', 'paused', 'delisted'].includes(
        v,
      )
    ) {
      return false;
    }
  }
  return null;
}

function toFloat(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

type ErrorHandler = (exchangeId: string, layer: 'wallet', message: string) => void;

export class PublicWalletPoller {
  public wallets: Record<string, Record<string, CoinWalletStatus>> = {};
  public lastSync: Record<string, number> = {};
  public onError?: ErrorHandler;
  private pollIntervalMs: number;
  private running = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(pollIntervalSec = 180, onError?: ErrorHandler) {
    this.pollIntervalMs = pollIntervalSec * 1000;
    this.onError = onError;
  }

  public getWallet(exchangeId: string, coin: string): CoinWalletStatus | null {
    const exMap = this.wallets[exchangeId];
    if (!exMap) return null;
    const upper = coin.toUpperCase();
    if (exMap[upper]) return exMap[upper];

    // 1. Strip multiplier prefixes across all Phase 1 exchanges:
    //    e.g. 1000PEPE, 1000XPEPE, 100SHIB, 100XSHIB, 10000SATS, 1000000BABYDOGE, 1MBABYDOGE
    const stripped = upper.replace(/^(1000000X?|100000X?|10000X?|1000X?|100X?|10X?|1M)/, '');
    if (stripped && stripped !== upper && exMap[stripped]) {
      return exMap[stripped];
    }

    // 2. Reverse lookup: if ticker is base (e.g. PEPE) but exchange wallet lists 1000PEPE / 100PEPE
    const base = stripped || upper;
    for (const prefix of ['1000', '100', '10000', '1000000', '1M', '1000X', '100X']) {
      const candidate = `${prefix}${base}`;
      if (candidate !== upper && exMap[candidate]) {
        return exMap[candidate];
      }
    }

    return null;
  }

  public countPausedWallets(): number {
    let paused = 0;
    for (const exMap of Object.values(this.wallets)) {
      for (const cw of Object.values(exMap)) {
        if (cw.deposit_enabled === false || cw.withdraw_enabled === false) {
          paused += 1;
        }
      }
    }
    return paused;
  }

  public getWalletCount(exchangeId: string): number {
    const map = this.wallets[exchangeId];
    return map ? Object.keys(map).length : 0;
  }

  public getCoverageStats(exchangeId: string): {
    coins: number;
    open_both: number;
    closed_any: number;
    networks: number;
    contract_addresses: number;
  } {
    const map = this.wallets[exchangeId];
    if (!map) {
      return { coins: 0, open_both: 0, closed_any: 0, networks: 0, contract_addresses: 0 };
    }
    let coins = 0;
    let openBoth = 0;
    let closedAny = 0;
    let networks = 0;
    let contracts = 0;
    for (const cw of Object.values(map)) {
      coins += 1;
      if (cw.deposit_enabled === true && cw.withdraw_enabled === true) openBoth += 1;
      if (cw.deposit_enabled === false || cw.withdraw_enabled === false) closedAny += 1;
      for (const net of Object.values(cw.networks)) {
        networks += 1;
        if (net.contract_address) contracts += 1;
      }
    }
    return { coins, open_both: openBoth, closed_any: closedAny, networks, contract_addresses: contracts };
  }

  public lookupCoinAcrossExchanges(coin: string) {
    const target = coin.trim().toUpperCase();
    const results = Object.values(PUBLIC_EXCHANGES).map((meta) => {
      const cw = this.getWallet(meta.id, target);
      return {
        exchange: meta.id,
        name: meta.name,
        code: meta.code,
        found: Boolean(cw),
        matched_symbol: cw?.coin ?? null,
        deposit_enabled: cw?.deposit_enabled ?? null,
        withdraw_enabled: cw?.withdraw_enabled ?? null,
        source: cw?.source ?? 'unverified',
        updated_at: cw?.updated_at ?? null,
        networks: cw
          ? Object.values(cw.networks).sort((a, b) => a.network.localeCompare(b.network))
          : [],
      };
    });
    return {
      coin: target,
      total_exchanges: results.length,
      found_count: results.filter((r) => r.found).length,
      open_both_count: results.filter(
        (r) => r.deposit_enabled === true && r.withdraw_enabled === true,
      ).length,
      exchanges: results,
    };
  }

  public async syncSingleExchange(exchangeId: string): Promise<{ ok: boolean; coins: number }> {
    const meta = PUBLIC_EXCHANGES[exchangeId];
    if (!meta) return { ok: false, coins: 0 };
    await this.pollExchange(meta);
    const coins = this.getWalletCount(exchangeId);
    return { ok: coins > 0, coins };
  }

  public getLastSyncAge(exchangeId: string): number | null {
    const ts = this.lastSync[exchangeId];
    return ts ? Math.max(0, Math.floor(Date.now() / 1000 - ts)) : null;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    void this.pollCycle();
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async pollCycle(): Promise<void> {
    if (!this.running) return;
    try {
      await this.pollAllOnce();
    } catch {
      // keep loop alive
    }
    if (!this.running) return;

    // If any active exchange still has 0 wallets (e.g. cold-start hiccup), retry missing ones fast in 20s
    const missing = Object.values(PUBLIC_EXCHANGES).filter(
      (m) => m.wallet_api_type !== 'check_only' && this.getWalletCount(m.id) === 0,
    );
    if (missing.length > 0) {
      setTimeout(() => {
        if (this.running) void this.pollTargets(missing);
      }, 20_000);
    }

    this.timer = setTimeout(() => void this.pollCycle(), this.pollIntervalMs);
  }

  public async pollAllOnce(): Promise<void> {
    const targets = Object.values(PUBLIC_EXCHANGES).filter(
      (m) => m.wallet_api_type !== 'check_only',
    );
    await this.pollTargets(targets);
  }

  private async pollTargets(targets: ExchangeMeta[]): Promise<void> {
    const concurrency = 12;
    let index = 0;

    const worker = async () => {
      while (index < targets.length && this.running) {
        const meta = targets[index++];
        await this.pollExchange(meta);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
  }

  public async pollExchange(meta: ExchangeMeta): Promise<void> {
    const maxAttempts = 2;
    let lastErr: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let parsed: Record<string, CoinWalletStatus> = {};

      if (meta.wallet_api_type === 'direct_public' && meta.wallet_endpoint) {
        try {
          parsed = await this.fetchDirectPublic(meta);
        } catch (err) {
          lastErr = err;
        }
      }

      // Always fall back to ccxt public fetchCurrencies if direct_public failed or returned 0 coins
      if (Object.keys(parsed).length === 0 && meta.ccxt_id) {
        try {
          parsed = await this.fetchCcxtPublic(meta);
        } catch (err) {
          lastErr = err;
        }
      }

      if (Object.keys(parsed).length > 0) {
        this.wallets[meta.id] = parsed;
        this.lastSync[meta.id] = Date.now() / 1000;
        return;
      }

      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 3000 * attempt));
      }
    }

    if (lastErr) {
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      this.onError?.(meta.id, 'wallet', `Wallet poll failed: ${msg.slice(0, 180)}`);
    }
  }

  private async fetchCcxtPublic(meta: ExchangeMeta): Promise<Record<string, CoinWalletStatus>> {
    if (!meta.ccxt_id) return {};
    const CcxtCtor = (ccxt as unknown as Record<string, new (opts: Record<string, unknown>) => {
      has?: Record<string, unknown>;
      fetchCurrencies?: () => Promise<Record<string, Record<string, unknown>>>;
      close?: () => Promise<void>;
    }>)[meta.ccxt_id];
    if (!CcxtCtor) return {};

    const ex = new CcxtCtor({
      enableRateLimit: true,
      timeout: 22000,
      options: { defaultType: 'spot' },
    });
    try {
      if (!ex.fetchCurrencies) return {};
      const currencies = await ex.fetchCurrencies();
      if (!currencies || typeof currencies !== 'object') return {};

      const now = Date.now() / 1000;
      const result: Record<string, CoinWalletStatus> = {};
      for (const [code, info] of Object.entries(currencies)) {
        if (!info || typeof info !== 'object') continue;
        const coin = code.toUpperCase();
        const networks: Record<string, NetworkStatus> = {};
        const rawNets = info.networks as Record<string, Record<string, unknown>> | undefined;
        if (rawNets && typeof rawNets === 'object') {
          for (const [netName, netInfo] of Object.entries(rawNets)) {
            if (!netInfo || typeof netInfo !== 'object') continue;
            const norm = normalizeChain(netName);
            const rawInfo = (netInfo.info ?? {}) as Record<string, unknown>;
            const rawContract =
              rawInfo.contractAddress ?? rawInfo.contract_address ?? rawInfo.contract ?? null;
            networks[norm] = {
              network: norm,
              deposit_enabled: toBool(netInfo.deposit),
              withdraw_enabled: toBool(netInfo.withdraw),
              withdraw_fee: toFloat(netInfo.fee),
              min_withdraw: toFloat(
                (netInfo.limits as Record<string, Record<string, unknown>> | undefined)?.withdraw?.min,
              ),
              contract_address: typeof rawContract === 'string' && rawContract ? rawContract : null,
              confirmations: toFloat(
                rawInfo.confirms ?? rawInfo.depositConfirm ?? rawInfo.depositConfirmations,
              ),
            };
          }
        }
        result[coin] = {
          exchange: meta.id,
          coin,
          deposit_enabled: toBool(info.deposit),
          withdraw_enabled: toBool(info.withdraw),
          networks,
          source: 'ccxt',
          updated_at: now,
        };
      }
      return result;
    } finally {
      await ex.close?.().catch(() => {});
    }
  }

  private async fetchDirectPublic(meta: ExchangeMeta): Promise<Record<string, CoinWalletStatus>> {
    if (!meta.wallet_endpoint) return {};
    const fetchOpts: RequestInit =
      meta.id === 'cex'
        ? {
            method: 'POST',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
            body: '{}',
            signal: AbortSignal.timeout(25000),
          }
        : {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(25000),
          };
    const resp = await fetch(meta.wallet_endpoint, fetchOpts);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} from ${meta.wallet_endpoint}`);
    }
    const data = (await resp.json()) as any;
    const exId = meta.id;
    const now = Date.now() / 1000;
    const out: Record<string, CoinWalletStatus> = {};

    const makeStatus = (
      coin: string,
      deposit: boolean | null,
      withdraw: boolean | null,
      networks: Record<string, NetworkStatus> = {},
    ): CoinWalletStatus => ({
      exchange: exId,
      coin,
      deposit_enabled: deposit,
      withdraw_enabled: withdraw,
      networks,
      source: 'public_api',
      updated_at: now,
    });

    if (exId === 'kucoin') {
      for (const item of data?.data ?? []) {
        const coin = String(item?.currency ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.chains ?? []) {
          const norm = normalizeChain(ch?.chainName || ch?.chainId);
          const d = toBool(ch?.isDepositEnabled);
          const w = toBool(ch?.isWithdrawEnabled);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.withdrawalMinFee ?? ch?.withdrawMinFee),
            min_withdraw: toFloat(ch?.withdrawalMinSize ?? ch?.withdrawMinSize),
            contract_address: ch?.contractAddress || null,
            confirmations: toFloat(ch?.confirms),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'bitget') {
      for (const item of data?.data ?? []) {
        const coin = String(item?.coin ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.chains ?? []) {
          const norm = normalizeChain(ch?.chain);
          const d = toBool(ch?.rechargeable);
          const w = toBool(ch?.withdrawable);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.withdrawFee),
            min_withdraw: toFloat(ch?.minWithdrawAmount),
            contract_address: ch?.contractAddress || null,
            confirmations: toFloat(ch?.depositConfirm),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'gate' && Array.isArray(data)) {
      for (const item of data) {
        const rawCurr = String(item?.currency ?? '').toUpperCase();
        const coin = rawCurr.split('_')[0];
        if (!coin) continue;
        const cw = out[coin] ?? makeStatus(coin, false, false, {});
        const chainsList = Array.isArray(item?.chains) && item.chains.length > 0 ? item.chains : null;
        if (chainsList) {
          for (const ch of chainsList) {
            const norm = normalizeChain(ch?.name || item?.chain || coin);
            const d = !Boolean(ch?.deposit_disabled) && !Boolean(item?.deposit_disabled);
            const w = !Boolean(ch?.withdraw_disabled) && !Boolean(item?.withdraw_disabled);
            const existing = cw.networks[norm];
            cw.networks[norm] = {
              network: norm,
              deposit_enabled: Boolean(existing?.deposit_enabled) || d,
              withdraw_enabled: Boolean(existing?.withdraw_enabled) || w,
              withdraw_fee: existing?.withdraw_fee ?? null,
              contract_address: ch?.addr || existing?.contract_address || null,
            };
            cw.deposit_enabled = Boolean(cw.deposit_enabled) || d;
            cw.withdraw_enabled = Boolean(cw.withdraw_enabled) || w;
          }
        } else {
          const d = !Boolean(item?.deposit_disabled);
          const w = !Boolean(item?.withdraw_disabled);
          const norm = normalizeChain(item?.chain || coin);
          const existing = cw.networks[norm];
          cw.networks[norm] = {
            network: norm,
            deposit_enabled: Boolean(existing?.deposit_enabled) || d,
            withdraw_enabled: Boolean(existing?.withdraw_enabled) || w,
            withdraw_fee: existing?.withdraw_fee ?? null,
          };
          cw.deposit_enabled = Boolean(cw.deposit_enabled) || d;
          cw.withdraw_enabled = Boolean(cw.withdraw_enabled) || w;
        }
        out[coin] = cw;
      }
    } else if (exId === 'htx') {
      for (const item of data?.data ?? []) {
        const coin = String(item?.currency ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.chains ?? []) {
          const norm = normalizeChain(ch?.displayName || ch?.chain);
          const d = ch?.depositStatus === 'allowed';
          const w = ch?.withdrawStatus === 'allowed';
          anyD = anyD || d;
          anyW = anyW || w;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.transactFeeWithdraw),
            min_withdraw: toFloat(ch?.minWithdrawAmt),
            contract_address: ch?.contractAddress || null,
            confirmations: toFloat(ch?.numOfConfirmations),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'kraken') {
      for (const info of Object.values<any>(data?.result ?? {})) {
        const coin = String(info?.altname ?? '').toUpperCase();
        if (!coin) continue;
        const st = String(info?.status ?? '').toLowerCase();
        out[coin] = makeStatus(
          coin,
          st === 'enabled' || st === 'deposit_only',
          st === 'enabled' || st === 'withdrawal_only',
        );
      }
    } else if (exId === 'coinbaseexchange' && Array.isArray(data)) {
      for (const item of data) {
        const coin = String(item?.id ?? '').toUpperCase();
        if (!coin) continue;
        const online = String(item?.status ?? '').toLowerCase() === 'online';
        const nets: Record<string, NetworkStatus> = {};
        let anyOnline = false;
        const supported = Array.isArray(item?.supported_networks) ? item.supported_networks : [];
        for (const net of supported) {
          const norm = normalizeChain(net?.id || net?.name || coin);
          const netOnline = online && String(net?.status ?? 'online').toLowerCase() === 'online';
          if (netOnline) anyOnline = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: netOnline,
            withdraw_enabled: netOnline,
            withdraw_fee: null,
            contract_address: net?.contract_address || null,
          };
        }
        if (Object.keys(nets).length === 0 && item?.default_network) {
          const norm = normalizeChain(String(item.default_network));
          nets[norm] = {
            network: norm,
            deposit_enabled: online,
            withdraw_enabled: online,
            withdraw_fee: null,
          };
        }
        const finalOpen = Object.keys(nets).length > 0 ? anyOnline || online : online;
        out[coin] = makeStatus(coin, finalOpen, finalOpen, nets);
      }
    } else if (exId === 'bitfinex' && Array.isArray(data) && Array.isArray(data[0])) {
      // Also fetch public method->chain mapping so Bitfinex coins get network paths
      const coinToNets: Record<string, string[]> = {};
      try {
        const mapResp = await fetch('https://api-pub.bitfinex.com/v2/conf/pub:map:tx:method', {
          headers: { 'User-Agent': 'SpreadDesk-ArbitrageScanner/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (mapResp.ok) {
          const mapData = (await mapResp.json()) as any;
          const pairs = Array.isArray(mapData) && Array.isArray(mapData[0]) ? mapData[0] : [];
          for (const pair of pairs) {
            if (!Array.isArray(pair) || pair.length < 2) continue;
            const rawMethod = String(pair[0] ?? '').toUpperCase();
            const coins = Array.isArray(pair[1]) ? pair[1] : [];
            if (rawMethod === 'WIRE') continue;
            let mappedNet = normalizeChain(rawMethod);
            if (rawMethod.includes('TETHERUSE') || rawMethod.endsWith('ERC')) mappedNet = 'ERC20';
            else if (rawMethod.includes('TETHERUSX') || rawMethod.includes('TRON')) mappedNet = 'TRC20';
            else if (rawMethod.includes('TETHERUSS') || rawMethod.includes('SOL')) mappedNet = 'SOL';
            else if (rawMethod.includes('TETHERUSA') || rawMethod.includes('ARB')) mappedNet = 'ARBITRUM';
            else if (rawMethod.includes('TETHERUSO') || rawMethod.includes('OPT')) mappedNet = 'OPTIMISM';
            else if (rawMethod.includes('TETHERUSTON')) mappedNet = 'TON';
            else if (rawMethod.includes('TETHERUSM') || rawMethod.includes('MATIC')) mappedNet = 'POLYGON';
            else if (rawMethod.includes('AVAX')) mappedNet = 'AVAXC';
            for (const c of coins) {
              const sym = String(c).toUpperCase() === 'UST' ? 'USDT' : String(c).toUpperCase();
              coinToNets[sym] = coinToNets[sym] ?? [];
              if (!coinToNets[sym].includes(mappedNet)) coinToNets[sym].push(mappedNet);
            }
          }
        }
      } catch {
        // fallback to coin-level if method map fetch fails
      }

      for (const row of data[0]) {
        if (Array.isArray(row) && row.length >= 3) {
          const rawCoin = String(row[0]).toUpperCase();
          const coin = rawCoin === 'UST' ? 'USDT' : rawCoin;
          const d = row[1] === 1;
          const w = row[2] === 1;
          const nets: Record<string, NetworkStatus> = {};
          for (const netName of coinToNets[coin] ?? []) {
            nets[netName] = {
              network: netName,
              deposit_enabled: d,
              withdraw_enabled: w,
              withdraw_fee: null,
            };
          }
          out[coin] = makeStatus(coin, d, w, nets);
        }
      }
    } else if (exId === 'bitstamp' && Array.isArray(data)) {
      for (const item of data) {
        const coin = String(item?.currency ?? '').toUpperCase();
        if (!coin) continue;
        const coinD = String(item?.deposit ?? '').toUpperCase() === 'ENABLED';
        const coinW = String(item?.withdrawal ?? '').toUpperCase() === 'ENABLED';
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.networks ?? []) {
          const norm = normalizeChain(ch?.network || coin);
          const d = String(ch?.deposit ?? '').toUpperCase() === 'ENABLED';
          const w = String(ch?.withdrawal ?? '').toUpperCase() === 'ENABLED';
          if (d) anyD = true;
          if (w) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: null,
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : coinD, hasNets ? anyW : coinW, nets);
      }
    } else if (exId === 'coinex') {
      for (const item of data?.data ?? []) {
        const asset = item?.asset ?? {};
        const coin = String(asset?.ccy ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        for (const ch of item?.chains ?? []) {
          const norm = normalizeChain(ch?.chain);
          nets[norm] = {
            network: norm,
            deposit_enabled: toBool(ch?.deposit_enabled),
            withdraw_enabled: toBool(ch?.withdraw_enabled),
            withdraw_fee: toFloat(ch?.withdrawal_fee),
            min_withdraw: toFloat(ch?.min_withdraw_amount),
            contract_address: ch?.contract_address || ch?.contract || null,
            confirmations: toFloat(ch?.irreversible_confirmations ?? ch?.safe_confirmations),
          };
        }
        out[coin] = makeStatus(
          coin,
          toBool(asset?.deposit_enabled),
          toBool(asset?.withdraw_enabled),
          nets,
        );
      }
    } else if (exId === 'woo') {
      // Live WOO X v1/public/token_network returns allow_deposit, allow_withdraw, withdrawal_fee, minimum_withdrawal, protocol
      for (const item of data?.rows ?? []) {
        const coin = String(item?.token ?? '').toUpperCase();
        if (!coin) continue;
        const norm = normalizeChain(item?.protocol || item?.network);
        const d = toBool(item?.allow_deposit ?? item?.can_deposit);
        const w = toBool(item?.allow_withdraw ?? item?.can_withdraw);
        const cw = out[coin] ?? makeStatus(coin, false, false, {});
        cw.networks[norm] = {
          network: norm,
          deposit_enabled: d,
          withdraw_enabled: w,
          withdraw_fee: toFloat(item?.withdrawal_fee ?? item?.withdraw_fee),
          min_withdraw: toFloat(item?.minimum_withdrawal),
          contract_address: item?.contract_address || null,
        };
        cw.deposit_enabled = Boolean(cw.deposit_enabled) || d === true;
        cw.withdraw_enabled = Boolean(cw.withdraw_enabled) || w === true;
        out[coin] = cw;
      }
    } else if (exId === 'whitebit' && data && typeof data === 'object' && !Array.isArray(data)) {
      for (const [coinKey, info] of Object.entries<any>(data)) {
        if (!info || typeof info !== 'object') continue;
        const coin = coinKey.toUpperCase();
        const nets: Record<string, NetworkStatus> = {};
        for (const netName of info?.networks?.deposits ?? []) {
          const norm = normalizeChain(String(netName));
          nets[norm] = {
            network: norm,
            deposit_enabled: true,
            withdraw_enabled: false,
            withdraw_fee: null,
          };
        }
        for (const netName of info?.networks?.withdraws ?? []) {
          const norm = normalizeChain(String(netName));
          if (nets[norm]) {
            nets[norm].withdraw_enabled = true;
          } else {
            nets[norm] = {
              network: norm,
              deposit_enabled: false,
              withdraw_enabled: true,
              withdraw_fee: null,
            };
          }
        }
        out[coin] = makeStatus(coin, toBool(info.can_deposit), toBool(info.can_withdraw), nets);
      }
    } else if (exId === 'poloniex' && Array.isArray(data)) {
      for (const entry of data) {
        if (!entry || typeof entry !== 'object') continue;
        // Poloniex v2/currencies format: { coin, networkList: [{ name, blockchain, depositEnable, withdrawalEnable, withdrawFee, contractAddress }] }
        if (typeof entry.coin === 'string') {
          const coin = entry.coin.toUpperCase();
          const nets: Record<string, NetworkStatus> = {};
          let anyD = false;
          let anyW = false;
          for (const ch of entry.networkList ?? []) {
            const norm = normalizeChain(ch?.blockchain || ch?.name || coin);
            const d = toBool(ch?.depositEnable);
            const w = toBool(ch?.withdrawalEnable);
            if (d === true) anyD = true;
            if (w === true) anyW = true;
            nets[norm] = {
              network: norm,
              deposit_enabled: d,
              withdraw_enabled: w,
              withdraw_fee: toFloat(ch?.withdrawFee),
              min_withdraw: toFloat(ch?.withdrawMin),
              contract_address: ch?.contractAddress || null,
              confirmations: toFloat(ch?.minConfirm),
            };
          }
          const hasNets = Object.keys(nets).length > 0;
          out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
        } else {
          // Legacy v1 fallback
          for (const [coinKey, info] of Object.entries<any>(entry)) {
            const coin = coinKey.toUpperCase();
            const d = String(info?.walletDepositState ?? '').toUpperCase() === 'ENABLED';
            const w = String(info?.walletWithdrawalState ?? '').toUpperCase() === 'ENABLED';
            const nets: Record<string, NetworkStatus> = {};
            if (info?.blockchain) {
              const norm = normalizeChain(String(info.blockchain));
              nets[norm] = {
                network: norm,
                deposit_enabled: d,
                withdraw_enabled: w,
                withdraw_fee: toFloat(info?.withdrawalFee),
              };
            }
            out[coin] = makeStatus(coin, d, w, nets);
          }
        }
      }
    } else if (exId === 'bitmart') {
      for (const item of data?.data?.currencies ?? []) {
        const coin = String(item?.currency ?? '').toUpperCase().split('-')[0];
        if (!coin) continue;
        const norm = normalizeChain(item?.network || coin);
        const d = toBool(item?.deposit_enabled);
        const w = toBool(item?.withdraw_enabled);
        const cw = out[coin] ?? makeStatus(coin, false, false, {});
        cw.networks[norm] = {
          network: norm,
          deposit_enabled: d,
          withdraw_enabled: w,
          withdraw_fee: toFloat(item?.withdraw_minfee),
          min_withdraw: toFloat(item?.withdraw_minsize),
          contract_address: item?.contract_address || null,
        };
        cw.deposit_enabled = Boolean(cw.deposit_enabled) || d === true;
        cw.withdraw_enabled = Boolean(cw.withdraw_enabled) || w === true;
        out[coin] = cw;
      }
    } else if (exId === 'xt') {
      for (const item of data?.result ?? []) {
        const coin = String(item?.currency ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.supportChains ?? []) {
          const norm = normalizeChain(ch?.chain);
          const d = toBool(ch?.depositEnabled);
          const w = toBool(ch?.withdrawEnabled);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.withdrawFeeAmount),
            min_withdraw: toFloat(ch?.withdrawMinAmount),
            contract_address: ch?.contract || null,
            confirmations: toFloat(ch?.depositConfirmations),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'ascendex') {
      for (const item of data?.data ?? []) {
        const coin = String(item?.assetCode ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.blockChain ?? []) {
          const norm = normalizeChain(ch?.chainName);
          const d = toBool(ch?.allowDeposit);
          const w = toBool(ch?.allowWithdraw);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.withdrawFee),
            min_withdraw: toFloat(ch?.minWithdrawalAmt),
            contract_address: ch?.contractAddress || null,
            confirmations: toFloat(ch?.numConfirmations),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'coincatch') {
      for (const item of data?.data ?? []) {
        const coin = String(item?.coinName ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.chains ?? []) {
          const norm = normalizeChain(ch?.chain);
          const d = toBool(ch?.rechargeable);
          const w = toBool(ch?.withdrawable);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.withdrawFee),
            min_withdraw: toFloat(ch?.minWithdrawAmount),
            contract_address: ch?.contractAddress || null,
            confirmations: toFloat(ch?.depositConfirm),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if ((exId === 'hitbtc' || exId === 'bequant') && data && typeof data === 'object') {
      for (const [coinKey, info] of Object.entries<any>(data)) {
        const coin = coinKey.toUpperCase();
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of info?.networks ?? []) {
          const norm = normalizeChain(ch?.protocol || ch?.network);
          const d = toBool(ch?.payin_enabled);
          const w = toBool(ch?.payout_enabled);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.payout_fee),
            min_withdraw: toFloat(ch?.payout_minimal_amount),
            contract_address: ch?.contract_address || null,
            confirmations: toFloat(ch?.payin_confirmations),
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'bitvavo' && Array.isArray(data)) {
      for (const item of data) {
        const coin = String(item?.symbol ?? '').toUpperCase();
        if (!coin) continue;
        const d = String(item?.depositStatus ?? '').toUpperCase() === 'OK';
        const w = String(item?.withdrawalStatus ?? '').toUpperCase() === 'OK';
        const fee = toFloat(item?.withdrawalFee);
        const nets: Record<string, NetworkStatus> = {};
        for (const rawNet of item?.networks ?? []) {
          const norm = normalizeChain(String(rawNet));
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: fee,
            confirmations: toFloat(item?.depositConfirmations),
          };
        }
        out[coin] = makeStatus(coin, d, w, nets);
      }
    } else if (exId === 'exmo' && data && typeof data === 'object') {
      for (const [coinKey, providers] of Object.entries<any>(data)) {
        if (!Array.isArray(providers)) continue;
        const coin = coinKey.toUpperCase();
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const p of providers) {
          const enabled = Boolean(p?.enabled);
          const pType = String(p?.type ?? '').toLowerCase();
          if (pType === 'deposit' && enabled) anyD = true;
          if (pType === 'withdraw' && enabled) anyW = true;
          const norm = normalizeChain(p?.name || p?.currency_name || coin);
          const existing = nets[norm] ?? {
            network: norm,
            deposit_enabled: false,
            withdraw_enabled: false,
            withdraw_fee: null,
            min_withdraw: toFloat(p?.min),
            confirmations: toFloat(p?.currency_confirmations),
          };
          if (pType === 'deposit') existing.deposit_enabled = Boolean(existing.deposit_enabled) || enabled;
          if (pType === 'withdraw') existing.withdraw_enabled = Boolean(existing.withdraw_enabled) || enabled;
          nets[norm] = existing;
        }
        out[coin] = makeStatus(coin, anyD, anyW, nets);
      }
    } else if (exId === 'bitrue' && Array.isArray(data?.coins)) {
      for (const item of data.coins) {
        const coin = String(item?.coin ?? '').toUpperCase();
        if (!coin) continue;
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        for (const ch of item?.chainDetail ?? []) {
          const norm = normalizeChain(ch?.chain || coin);
          const d = toBool(ch?.enableDeposit);
          const w = toBool(ch?.enableWithdraw);
          if (d === true) anyD = true;
          if (w === true) anyW = true;
          nets[norm] = {
            network: norm,
            deposit_enabled: d,
            withdraw_enabled: w,
            withdraw_fee: toFloat(ch?.withdrawFee),
            min_withdraw: toFloat(ch?.minWithdraw),
            contract_address: ch?.contractAddress || null,
          };
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    } else if (exId === 'digifinex' && Array.isArray(data?.data)) {
      for (const item of data.data) {
        const coin = String(item?.currency ?? '').toUpperCase();
        if (!coin) continue;
        const norm = normalizeChain(item?.chain || coin);
        const d = toBool(item?.deposit_status);
        const w = toBool(item?.withdraw_status);
        const cw = out[coin] ?? makeStatus(coin, false, false, {});
        cw.networks[norm] = {
          network: norm,
          deposit_enabled: d,
          withdraw_enabled: w,
          withdraw_fee: toFloat(item?.min_withdraw_fee),
          min_withdraw: toFloat(item?.min_withdraw_amount),
        };
        cw.deposit_enabled = Boolean(cw.deposit_enabled) || d === true;
        cw.withdraw_enabled = Boolean(cw.withdraw_enabled) || w === true;
        out[coin] = cw;
      }
    } else if (exId === 'hollaex' && data?.coins && typeof data.coins === 'object') {
      for (const [coinKey, info] of Object.entries<any>(data.coins)) {
        if (!info || typeof info !== 'object') continue;
        const coin = coinKey.toUpperCase();
        const active = info.active !== false;
        const d = active && toBool(info.allow_deposit) === true;
        const w = active && toBool(info.allow_withdrawal) === true;
        const nets: Record<string, NetworkStatus> = {};
        const norm = normalizeChain(info.network || coin);
        nets[norm] = {
          network: norm,
          deposit_enabled: d,
          withdraw_enabled: w,
          withdraw_fee: toFloat(info.withdrawal_fee),
          min_withdraw: toFloat(info.min),
        };
        out[coin] = makeStatus(coin, d, w, nets);
      }
    } else if (exId === 'cex' && data?.ok === 'ok' && data?.data && typeof data.data === 'object') {
      for (const [coinKey, info] of Object.entries<any>(data.data)) {
        const coin = coinKey.toUpperCase();
        const nets: Record<string, NetworkStatus> = {};
        let anyD = false;
        let anyW = false;
        const blockchains = info?.blockchains;
        if (blockchains && typeof blockchains === 'object') {
          for (const [bcKey, bc] of Object.entries<any>(blockchains)) {
            if (!bc || typeof bc !== 'object') continue;
            const norm = normalizeChain(bc.type || bcKey);
            const d = String(bc.deposit ?? '').toLowerCase() === 'enabled';
            const w = String(bc.withdrawal ?? '').toLowerCase() === 'enabled';
            if (d) anyD = true;
            if (w) anyW = true;
            nets[norm] = {
              network: norm,
              deposit_enabled: d,
              withdraw_enabled: w,
              withdraw_fee: toFloat(bc.withdrawalFee),
              min_withdraw: toFloat(bc.minWithdrawal),
              contract_address: bc.contract || null,
              confirmations: toFloat(bc.depositConfirmations),
            };
          }
        }
        const hasNets = Object.keys(nets).length > 0;
        out[coin] = makeStatus(coin, hasNets ? anyD : false, hasNets ? anyW : false, nets);
      }
    }

    return out;
  }
}
