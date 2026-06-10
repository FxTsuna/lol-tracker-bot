/** Summoner's Rift PvP queues where a 5-stack is possible/meaningful:
 * 400 normal draft, 420 ranked solo (cannot be a 5-stack, harmless),
 * 430 normal blind (legacy), 440 ranked flex, 490 quickplay, 700 clash. */
export const TRACKED_QUEUE_IDS: ReadonlySet<number> = new Set([400, 420, 430, 440, 490, 700]);

/** Games shorter than this are remakes — skipped. */
export const MIN_GAME_DURATION_SEC = 300;

/** How many recent match ids to fetch per player per poll cycle. */
export const MATCH_IDS_COUNT = 5;

/** bot_config key holding the Discord channel where results are posted. */
export const OUTPUT_CHANNEL_KEY = 'output_channel_id';
