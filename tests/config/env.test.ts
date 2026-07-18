import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';

const VALID = {
  DISCORD_TOKEN: 'tok',
  RIOT_API_KEY: 'RGAPI-x',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
};

describe('loadConfig', () => {
  it('throws listing every missing required variable', () => {
    expect(() => loadConfig({})).toThrow(/DISCORD_TOKEN.*RIOT_API_KEY.*DATABASE_URL/s);
  });

  it('loads required values and applies defaults', () => {
    const cfg = loadConfig({ ...VALID });
    expect(cfg.discordToken).toBe('tok');
    expect(cfg.riotApiKey).toBe('RGAPI-x');
    expect(cfg.databaseUrl).toBe('postgres://u:p@localhost:5432/db');
    expect(cfg.discordGuildId).toBeNull();
    expect(cfg.riotRegional).toBe('europe');
    expect(cfg.riotPlatform).toBe('euw1');
    expect(cfg.pollIntervalMinutes).toBe(2);
    expect(cfg.riotRequestIntervalMs).toBe(1300);
    expect(cfg.riotRequestTimeoutMs).toBe(10_000);
    expect(cfg.weightsPath).toBe('config/weights.json');
  });

  it('honors overrides', () => {
    const cfg = loadConfig({
      ...VALID,
      DISCORD_GUILD_ID: '123',
      RIOT_REGIONAL: 'americas',
      RIOT_PLATFORM: 'na1',
      POLL_INTERVAL_MINUTES: '5',
      RIOT_REQUEST_INTERVAL_MS: '500',
      RIOT_REQUEST_TIMEOUT_MS: '5000',
      WEIGHTS_PATH: 'custom/weights.json',
    });
    expect(cfg.discordGuildId).toBe('123');
    expect(cfg.riotRegional).toBe('americas');
    expect(cfg.riotPlatform).toBe('na1');
    expect(cfg.pollIntervalMinutes).toBe(5);
    expect(cfg.riotRequestIntervalMs).toBe(500);
    expect(cfg.riotRequestTimeoutMs).toBe(5000);
    expect(cfg.weightsPath).toBe('custom/weights.json');
  });

  it('treats empty strings as missing', () => {
    expect(() => loadConfig({ ...VALID, DISCORD_TOKEN: '  ' })).toThrow(/DISCORD_TOKEN/);
  });

  it('rejects invalid POLL_INTERVAL_MINUTES', () => {
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: '0' })).toThrow(/POLL_INTERVAL_MINUTES/);
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: 'abc' })).toThrow(/POLL_INTERVAL_MINUTES/);
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: '60' })).toThrow(/POLL_INTERVAL_MINUTES/);
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: '1.5' })).toThrow(/POLL_INTERVAL_MINUTES/);
  });

  it('rejects invalid RIOT_REQUEST_INTERVAL_MS', () => {
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_INTERVAL_MS: 'abc' })).toThrow(/RIOT_REQUEST_INTERVAL_MS/);
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_INTERVAL_MS: '-1' })).toThrow(/RIOT_REQUEST_INTERVAL_MS/);
  });

  it('accepts RIOT_REQUEST_INTERVAL_MS of 0 (throttle deliberately disabled)', () => {
    expect(loadConfig({ ...VALID, RIOT_REQUEST_INTERVAL_MS: '0' }).riotRequestIntervalMs).toBe(0);
  });

  it('rejects invalid RIOT_REQUEST_TIMEOUT_MS (must be a positive number)', () => {
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_TIMEOUT_MS: 'abc' })).toThrow(/RIOT_REQUEST_TIMEOUT_MS/);
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_TIMEOUT_MS: '0' })).toThrow(/RIOT_REQUEST_TIMEOUT_MS/);
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_TIMEOUT_MS: '-500' })).toThrow(/RIOT_REQUEST_TIMEOUT_MS/);
  });
});
