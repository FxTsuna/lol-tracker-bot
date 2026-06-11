import type { Client } from 'discord.js';
import { OUTPUT_CHANNEL_KEY } from '../config/constants.js';
import type { MatchResult } from '../types/domain.js';
import { buildGapAwardEmbed, buildMvpEmbed, buildRecapEmbed } from './embeds.js';

export interface OutputStore {
  getConfigValue(key: string): Promise<string | null>;
}

/** Posts the recap + MVP + Gap Award embeds to the configured channel.
 * Logs and returns quietly when no channel is configured yet. */
export async function postResult(client: Client, store: OutputStore, result: MatchResult): Promise<void> {
  const channelId = await store.getConfigValue(OUTPUT_CHANNEL_KEY);
  if (!channelId) {
    console.warn(`match ${result.matchId} scored but no output channel configured (/setchannel)`);
    return;
  }
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isSendable()) {
    console.warn(`output channel ${channelId} is missing or not sendable`);
    return;
  }
  await channel.send({
    embeds: [buildRecapEmbed(result), buildMvpEmbed(result), buildGapAwardEmbed(result)],
  });
}
