import { DiscordAPIError, type Channel, type Client } from 'discord.js';
import { OUTPUT_CHANNEL_KEY } from '../config/constants.js';
import type { MatchResult } from '../types/domain.js';
import { buildChannelConfiguredEmbed, buildGapAwardEmbed, buildMvpEmbed, buildRecapEmbed } from './embeds.js';

export interface OutputStore {
  getConfigValue(key: string): Promise<string | null>;
}

/** Discord API errors that mean the configured channel is unusable until an
 * operator fixes it: 10003 Unknown Channel (deleted), 50001 Missing Access,
 * 50013 Missing Permissions. Retrying cannot help — these consume. */
const UNUSABLE_CHANNEL_CODES: ReadonlySet<string | number> = new Set([10003, 50001, 50013]);

function isUnusableChannelError(error: unknown): boolean {
  return error instanceof DiscordAPIError && UNUSABLE_CHANNEL_CODES.has(error.code);
}

/** Any 4xx surfacing from a send is permanent — discord.js retries 429s
 * internally, so what reaches us is a client error (no permission, archived
 * thread, invalid payload…) that a retry can only reproduce. 5xx and network
 * failures stay transient. */
function isPermanentSendError(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.status >= 400 && error.status < 500;
}

/** Posts the recap + MVP + Gap Award embeds to the configured channel.
 * Soft-fail contract: returning without sending CONSUMES the result (the
 * poller marks it completed). "No channel configured" should be unreachable
 * — the poller holds candidates until /setchannel — and a configured-but-
 * unusable channel (deleted, no access, no send permission) is warn-logged
 * and consumed, because throwing instead would re-fetch and re-score the
 * match every cycle until the operator fixes the channel. Transport errors
 * DO throw → retried next cycle. */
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
    // fetch REJECTS for deleted/inaccessible channels — it never resolves
    // null for those. Route them to the consume branch below.
    if (isUnusableChannelError(error)) {
      channel = null;
    } else {
      throw error;
    }
  }
  if (!channel?.isSendable()) {
    console.warn(`output channel ${channelId} is missing or not sendable`);
    return;
  }
  try {
    await channel.send({
      embeds: [buildRecapEmbed(result), buildMvpEmbed(result), buildGapAwardEmbed(result)],
    });
  } catch (error) {
    // isSendable() checks the channel type, not the bot's permissions: a
    // send can still be denied (50013), hit a just-deleted channel, or an
    // archived thread (50083). Rethrowing a permanent 4xx would re-fetch and
    // re-score this match every cycle forever.
    if (!isPermanentSendError(error)) throw error;
    console.warn(`match ${result.matchId} not posted: channel ${channelId} unusable (${(error as DiscordAPIError).code})`);
  }
}

/** /setchannel validation: actually sends the confirmation embed into the
 * candidate channel. Proves type, visibility, SendMessages AND EmbedLinks in
 * one shot — permission introspection can't cover all of those reliably.
 * Returns false when the channel is unusable; transport errors rethrow so
 * the command handler surfaces a generic "retry" reply. */
export async function probeOutputChannel(client: Client, channelId: string): Promise<boolean> {
  let channel: Channel | null;
  try {
    channel = await client.channels.fetch(channelId);
  } catch (error) {
    if (isUnusableChannelError(error)) return false;
    throw error;
  }
  if (!channel?.isSendable()) return false;
  try {
    await channel.send({ embeds: [buildChannelConfiguredEmbed()] });
  } catch (error) {
    if (isPermanentSendError(error)) return false;
    throw error;
  }
  return true;
}
