import { DiscordAPIError, type Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { postResult } from '../../src/discord/output.js';
import { scoreMatch } from '../../src/scoring/pipeline.js';
import { flatElo, makeMatch } from '../fixtures/match.js';

vi.spyOn(console, 'warn').mockImplementation(() => {});

const weights = loadWeights('config/weights.json');
const match = makeMatch();
const result = scoreMatch(match, 100, flatElo(match), weights);

function apiError(code: number, message: string) {
  return new DiscordAPIError({ message, code }, code, 404, 'GET', 'https://discord.com/api', {});
}

function makeClient(fetchImpl: () => Promise<unknown>) {
  const fetch = vi.fn(fetchImpl);
  const client = { channels: { fetch } } as unknown as Client;
  return { client, fetch };
}

const configured = { getConfigValue: () => Promise.resolve('chan-1') };

describe('postResult', () => {
  it('returns quietly without fetching when no channel is configured', async () => {
    const { client, fetch } = makeClient(() => Promise.resolve(null));
    await postResult(client, { getConfigValue: () => Promise.resolve(null) }, result);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts recap + MVP + Gap Award to a sendable channel', async () => {
    const send = vi.fn((_payload: { embeds: unknown[] }) => Promise.resolve());
    const { client } = makeClient(() => Promise.resolve({ isSendable: () => true, send }));
    await postResult(client, configured, result);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]?.embeds).toHaveLength(3);
  });

  it('consumes the result quietly when the channel was deleted (10003)', async () => {
    const { client } = makeClient(() => Promise.reject(apiError(10003, 'Unknown Channel')));
    await expect(postResult(client, configured, result)).resolves.toBeUndefined();
  });

  it('consumes the result quietly when access is missing (50001)', async () => {
    const { client } = makeClient(() => Promise.reject(apiError(50001, 'Missing Access')));
    await expect(postResult(client, configured, result)).resolves.toBeUndefined();
  });

  it('rethrows transport errors so the poller retries next cycle', async () => {
    const { client } = makeClient(() => Promise.reject(new Error('socket hang up')));
    await expect(postResult(client, configured, result)).rejects.toThrow('socket hang up');
  });
});
