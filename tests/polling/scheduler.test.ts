import { describe, expect, it, vi } from 'vitest';
import { createTick } from '../../src/polling/scheduler.js';

const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('createTick', () => {
  it('skips overlapping runs while a poll is in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pollOnce = vi.fn(() => gate);
    const tick = createTick({ pollOnce }, silentLogger);

    const first = tick();
    const second = tick(); // should be skipped: first still running
    await second;
    expect(pollOnce).toHaveBeenCalledTimes(1);

    release();
    await first;
    await tick(); // runs again after the first completed
    expect(pollOnce).toHaveBeenCalledTimes(2);
  });

  it('swallows and logs poll errors', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const pollOnce = vi.fn(() => Promise.reject(new Error('boom')));
    const tick = createTick({ pollOnce }, logger);
    await expect(tick()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
    await tick(); // not stuck in "running" state after an error
    expect(pollOnce).toHaveBeenCalledTimes(2);
  });
});
