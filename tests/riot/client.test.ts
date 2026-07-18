import { describe, expect, it } from 'vitest';
import { RiotApiError, RiotClient, type FetchFn } from '../../src/riot/client.js';

type FetchResponse = Awaited<ReturnType<FetchFn>>;

function ok(body: unknown): FetchResponse {
  return {
    status: 200,
    headers: { get: () => null },
    json: () => Promise.resolve(body),
  };
}

function err(status: number, headers: Record<string, string> = {}): FetchResponse {
  return {
    status,
    headers: { get: (name: string) => headers[name] ?? null },
    json: () => Promise.resolve({}),
  };
}

interface Recorded {
  urls: string[];
  headers: Array<Record<string, string> | undefined>;
  signals: Array<AbortSignal | undefined>;
}

function makeClient(
  responses: FetchResponse[],
  opts: { minIntervalMs?: number; sleeps?: number[] } = {},
): { client: RiotClient; recorded: Recorded } {
  const recorded: Recorded = { urls: [], headers: [], signals: [] };
  const fetchFn: FetchFn = (url, init) => {
    recorded.urls.push(url);
    recorded.headers.push(init?.headers);
    recorded.signals.push(init?.signal);
    const next = responses.shift();
    if (!next) throw new Error('no scripted response left');
    return Promise.resolve(next);
  };
  const client = new RiotClient({
    apiKey: 'RGAPI-test',
    regional: 'europe',
    platform: 'euw1',
    minIntervalMs: opts.minIntervalMs ?? 0,
    fetchFn,
    sleepFn: (ms) => {
      opts.sleeps?.push(ms);
      return Promise.resolve();
    },
  });
  return { client, recorded };
}

describe('RiotClient', () => {
  it('calls the account endpoint on the regional host with the api key header', async () => {
    const account = { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' };
    const { client, recorded } = makeClient([ok(account)]);
    const result = await client.getAccountByRiotId('Faker', 'KR1');
    expect(result).toEqual(account);
    expect(recorded.urls[0]).toBe(
      'https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/Faker/KR1',
    );
    expect(recorded.headers[0]).toMatchObject({ 'X-Riot-Token': 'RGAPI-test' });
  });

  it('URL-encodes game names with spaces', async () => {
    const { client, recorded } = makeClient([ok({ puuid: 'x', gameName: 'Hide on bush', tagLine: 'KR1' })]);
    await client.getAccountByRiotId('Hide on bush', 'KR1');
    expect(recorded.urls[0]).toContain('/by-riot-id/Hide%20on%20bush/KR1');
  });

  it('returns null when the account does not exist (404)', async () => {
    const { client } = makeClient([err(404)]);
    expect(await client.getAccountByRiotId('Nobody', 'EUW')).toBeNull();
  });

  it('throws RiotApiError with the status for other errors', async () => {
    const { client } = makeClient([err(500)]);
    await expect(client.getMatch('EUW1_1')).rejects.toThrowError(RiotApiError);
    const { client: c2 } = makeClient([err(403)]);
    await expect(c2.getMatch('EUW1_1')).rejects.toMatchObject({ status: 403 });
  });

  it('retries once on 429 honoring Retry-After', async () => {
    const sleeps: number[] = [];
    const { client, recorded } = makeClient([err(429, { 'Retry-After': '2' }), ok(['EUW1_1'])], { sleeps });
    const ids = await client.getMatchIdsByPuuid('puuid-1', 5);
    expect(ids).toEqual(['EUW1_1']);
    expect(recorded.urls).toHaveLength(2);
    expect(sleeps).toContain(2000);
  });

  it('gives up after a second 429, defaulting to a 10s backoff without Retry-After', async () => {
    const sleeps: number[] = [];
    const { client } = makeClient([err(429), err(429)], { sleeps });
    await expect(client.getMatchIdsByPuuid('p', 5)).rejects.toMatchObject({ status: 429 });
    expect(sleeps).toContain(10_000);
  });

  it('surfaces a non-200 after the 429 retry, with default backoff on unparseable Retry-After', async () => {
    const sleeps: number[] = [];
    const { client } = makeClient([err(429, { 'Retry-After': 'soon' }), err(503)], { sleeps });
    await expect(client.getMatchIdsByPuuid('p', 5)).rejects.toMatchObject({ status: 503 });
    expect(sleeps).toContain(10_000);
  });

  it('builds match-ids and match URLs on the regional host', async () => {
    const { client, recorded } = makeClient([ok([]), ok({ metadata: {}, info: {} })]);
    await client.getMatchIdsByPuuid('puuid-1', 7);
    await client.getMatch('EUW1_42');
    expect(recorded.urls[0]).toBe(
      'https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/puuid-1/ids?start=0&count=7',
    );
    expect(recorded.urls[1]).toBe('https://europe.api.riotgames.com/lol/match/v5/matches/EUW1_42');
  });

  it('builds league URL on the platform host', async () => {
    const { client, recorded } = makeClient([ok([])]);
    await client.getLeagueEntriesByPuuid('puuid-1');
    expect(recorded.urls[0]).toBe(
      'https://euw1.api.riotgames.com/lol/league/v4/entries/by-puuid/puuid-1',
    );
  });

  it('serializes concurrent requests (second fetch starts after the first resolves)', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const tag = (url: string) => url.split('/by-puuid/')[1]?.split('/')[0] ?? url.slice(-1);
    const fetchFn: FetchFn = async (url) => {
      order.push(`start:${tag(url)}`);
      if (order.length === 1) await gate;
      order.push(`end:${tag(url)}`);
      return ok([]);
    };
    const client = new RiotClient({
      apiKey: 'k',
      regional: 'europe',
      platform: 'euw1',
      minIntervalMs: 0,
      fetchFn,
      sleepFn: () => Promise.resolve(),
    });
    const p1 = client.getMatchIdsByPuuid('a', 5);
    const p2 = client.getMatchIdsByPuuid('b', 5);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['start:a']); // second request has not started
    releaseFirst();
    await Promise.all([p1, p2]);
    expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
  });

  it('keeps the queue alive after a failure', async () => {
    const { client } = makeClient([err(500), ok(['EUW1_2'])]);
    await expect(client.getMatchIdsByPuuid('a', 5)).rejects.toThrowError(RiotApiError);
    expect(await client.getMatchIdsByPuuid('b', 5)).toEqual(['EUW1_2']);
  });

  it('passes a per-request abort signal so hung requests time out', async () => {
    const { client, recorded } = makeClient([ok([])]);
    await client.getMatchIdsByPuuid('a', 5);
    expect(recorded.signals[0]).toBeInstanceOf(AbortSignal);
  });

  it('gives the 429 retry a fresh abort signal', async () => {
    const { client, recorded } = makeClient([err(429, { 'Retry-After': '1' }), ok([])]);
    await client.getMatchIdsByPuuid('a', 5);
    expect(recorded.signals).toHaveLength(2);
    expect(recorded.signals[1]).toBeInstanceOf(AbortSignal);
    expect(recorded.signals[1]).not.toBe(recorded.signals[0]);
  });

  it('aborts a hung request after requestTimeoutMs and keeps the queue alive', async () => {
    let calls = 0;
    const fetchFn: FetchFn = (_url, init) => {
      calls += 1;
      if (calls === 1) {
        // Hangs forever; only the abort signal ends it (like a dead TCP peer).
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        });
      }
      return Promise.resolve(ok(['EUW1_2']));
    };
    const client = new RiotClient({
      apiKey: 'k',
      regional: 'europe',
      platform: 'euw1',
      minIntervalMs: 0,
      requestTimeoutMs: 20,
      fetchFn,
      sleepFn: () => Promise.resolve(),
    });
    await expect(client.getMatchIdsByPuuid('a', 5)).rejects.toThrow();
    expect(await client.getMatchIdsByPuuid('b', 5)).toEqual(['EUW1_2']);
  });

  it('spaces successive requests by minIntervalMs', async () => {
    const sleeps: number[] = [];
    const { client } = makeClient([ok([]), ok([])], { minIntervalMs: 1300, sleeps });
    await client.getMatchIdsByPuuid('a', 5);
    await client.getMatchIdsByPuuid('b', 5);
    expect(sleeps).toContain(1300);
  });
});
