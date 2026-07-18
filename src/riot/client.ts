import type { LeagueEntry, RiotAccount, RiotMatch } from '../types/riot.js';

export class RiotApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
  ) {
    super(`Riot API responded ${status} on ${url}`);
    this.name = 'RiotApiError';
  }
}

/** Minimal fetch shape so tests can inject a scripted double. */
export type FetchFn = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface RiotClientOptions {
  apiKey: string;
  regional: string; // europe | americas | asia
  platform: string; // euw1 | na1 | ...
  /** Spacing between requests. 1300 ms keeps a worst case of ~92 req / 2 min,
   * under the 100 req / 2 min production app limit. */
  minIntervalMs?: number;
  /** Per-attempt abort timeout. Without it a hung connection blocks the
   * serialized queue — and with it every future poll cycle — indefinitely. */
  requestTimeoutMs?: number;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const DEFAULT_RETRY_AFTER_SEC = 10;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** Thin Riot API client. All requests are serialized through one promise
 * queue and spaced by minIntervalMs — the spec's "simple sleep" rate limit
 * strategy (CR5). One retry on 429 honoring Retry-After. */
export class RiotClient {
  private readonly apiKey: string;
  private readonly regionalBase: string;
  private readonly platformBase: string;
  private readonly minIntervalMs: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchFn: FetchFn;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: RiotClientOptions) {
    this.apiKey = opts.apiKey;
    this.regionalBase = `https://${opts.regional}.api.riotgames.com`;
    this.platformBase = `https://${opts.platform}.api.riotgames.com`;
    this.minIntervalMs = opts.minIntervalMs ?? 1300;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.fetchFn = opts.fetchFn ?? (globalThis.fetch as unknown as FetchFn);
    this.sleepFn = opts.sleepFn ?? defaultSleep;
  }

  /** Returns null when the Riot ID does not exist. */
  async getAccountByRiotId(gameName: string, tagLine: string): Promise<RiotAccount | null> {
    const url = `${this.regionalBase}/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
    try {
      return await this.request<RiotAccount>(url);
    } catch (error) {
      if (error instanceof RiotApiError && error.status === 404) return null;
      throw error;
    }
  }

  getMatchIdsByPuuid(puuid: string, count: number): Promise<string[]> {
    return this.request<string[]>(
      `${this.regionalBase}/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?start=0&count=${count}`,
    );
  }

  getMatch(matchId: string): Promise<RiotMatch> {
    return this.request<RiotMatch>(`${this.regionalBase}/lol/match/v5/matches/${encodeURIComponent(matchId)}`);
  }

  getLeagueEntriesByPuuid(puuid: string): Promise<LeagueEntry[]> {
    return this.request<LeagueEntry[]>(
      `${this.platformBase}/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`,
    );
  }

  /** Serializes the call behind every pending request, then spaces the next
   * one by minIntervalMs. The caller's promise resolves without waiting for
   * the spacing sleep. */
  private request<T>(url: string): Promise<T> {
    const run = this.queue.then(() => this.doRequest<T>(url));
    this.queue = run.then(
      () => this.sleepFn(this.minIntervalMs),
      () => this.sleepFn(this.minIntervalMs),
    );
    return run;
  }

  private async doRequest<T>(url: string, retried = false): Promise<T> {
    // Fresh signal per attempt: the 429 retry must get its own timeout window.
    const res = await this.fetchFn(url, {
      headers: { 'X-Riot-Token': this.apiKey },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
    if (res.status === 429 && !retried) {
      // Empty, non-numeric (HTTP-date), or non-positive Retry-After all fall
      // back to the default — never retry with a 0 ms backoff.
      const raw = res.headers.get('Retry-After');
      const parsed = raw ? Number(raw) : NaN;
      const retryAfterSec = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RETRY_AFTER_SEC;
      await this.sleepFn(retryAfterSec * 1000);
      return this.doRequest<T>(url, true);
    }
    if (res.status !== 200) throw new RiotApiError(res.status, url);
    return (await res.json()) as T;
  }
}
