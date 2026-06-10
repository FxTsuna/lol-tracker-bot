import cron from 'node-cron';
import type { Logger } from './poller.js';

interface Pollable {
  pollOnce(): Promise<void>;
}

/** Tick function with an overlap guard: if the previous cycle is still
 * running, the new tick is skipped (slow cycles must not stack). */
export function createTick(poller: Pollable, logger: Logger = console): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) {
      logger.warn('previous poll cycle still running, skipping this tick');
      return;
    }
    running = true;
    try {
      await poller.pollOnce();
    } catch (error) {
      logger.error('poll cycle failed', error);
    } finally {
      running = false;
    }
  };
}

export function startPolling(
  poller: Pollable,
  intervalMinutes: number,
  logger: Logger = console,
): { stop(): void } {
  const tick = createTick(poller, logger);
  const task = cron.schedule(`*/${intervalMinutes} * * * *`, () => {
    void tick();
  });
  return {
    stop: () => {
      task.stop();
    },
  };
}
