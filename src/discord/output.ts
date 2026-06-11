import { DiscordAPIError, type Channel, type Client } from 'discord.js';
import { OUTPUT_CHANNEL_KEY } from '../config/constants.js';
import type { MatchResult } from '../types/domain.js';
import { buildGapAwardEmbed, buildMvpEmbed, buildRecapEmbed } from './embeds.js';

export interface OutputStore {
  getConfigValue(key: string): Promise<string | null>;
}

/** Posts the recap + MVP + Gap Award embeds to the configured channel.
 * Soft-fail contract: returning without sending CONSUMES the result (the
 * poller marks it completed). "No channel configured" should be unreachable
 * — the poller holds candidates until /setchannel — and a configured-but-
 * deleted channel is warn-logged and consumed, because throwing instead
 * would re-fetch and re-score the match every cycle until the operator
 * fixes the channel. Transport errors (channel.send) DO throw → retried. */
export async function postResult(client: Client, store: OutputStore, result: MatchResult): Promise<void> {
  const channelId = await store.getConfigValue(OUTPUT_CHANNEL_KEY);
  if (!channelId) {
    console.warn(`match ${result.matchId} scored but no output channel configured (/setchannel)`);
    return;
  }
  let channel: Channel | null;
  try {
    channel = await client.channels.fetch(channelId);
  } catch (error) {
    // fetch REJECTS for deleted/inaccessible channels (10003 Unknown Channel,
    // 50001 Missing Access) — it never resolves null for those. Route them to
    // the consume branch below; anything else is transport and must rethrow
    // so the poller retries the whole match next cycle.
    if (error instanceof DiscordAPIError && (error.code === 10003 || error.code === 50001)) {
      channel = null;
    } else {
      throw error;
    }
  }
  if (!channel?.isSendable()) {
    console.warn(`output channel ${channelId} is missing or not sendable`);
    return;
  }
  await channel.send({
    embeds: [buildRecapEmbed(result), buildMvpEmbed(result), buildGapAwardEmbed(result)],
  });
}
