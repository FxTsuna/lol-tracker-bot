import { OUTPUT_CHANNEL_KEY } from '../config/constants.js';
import type { RegisteredPlayer } from '../types/domain.js';
import type { RiotAccount } from '../types/riot.js';

export interface CommandDeps {
  riot: {
    getAccountByRiotId(gameName: string, tagLine: string): Promise<RiotAccount | null>;
  };
  store: {
    upsertPlayer(player: RegisteredPlayer): Promise<void>;
    removePlayer(discordId: string): Promise<boolean>;
    listPlayers(): Promise<RegisteredPlayer[]>;
    setConfigValue(key: string, value: string): Promise<void>;
  };
  output: {
    /** True only if the confirmation embed was actually posted in the channel. */
    probeOutputChannel(channelId: string): Promise<boolean>;
  };
}

/** Splits "GameName#TAG" on the last '#'. Returns null when malformed. */
export function parseRiotId(input: string): { gameName: string; tagLine: string } | null {
  const hash = input.lastIndexOf('#');
  if (hash === -1) return null;
  const gameName = input.slice(0, hash).trim();
  const tagLine = input.slice(hash + 1).trim();
  if (!gameName || !tagLine) return null;
  return { gameName, tagLine };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

export async function handleRegister(deps: CommandDeps, discordId: string, riotIdInput: string): Promise<string> {
  const parsed = parseRiotId(riotIdInput);
  if (!parsed) {
    return '❌ Format invalide. Utilise `Pseudo#TAG` (ex: `Faker#KR1`).';
  }
  const account = await deps.riot.getAccountByRiotId(parsed.gameName, parsed.tagLine);
  if (!account) {
    return `❌ Compte Riot introuvable : \`${parsed.gameName}#${parsed.tagLine}\`. Vérifie le pseudo et le tag.`;
  }
  const riotId = `${account.gameName}#${account.tagLine}`;
  try {
    await deps.store.upsertPlayer({ discordId, riotId, puuid: account.puuid });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return `❌ **${riotId}** est déjà enregistré par un autre joueur.`;
    }
    throw error;
  }
  return `✅ **${riotId}** enregistré ! Tes parties en 5-stack seront trackées.`;
}

export async function handleUnregister(deps: CommandDeps, discordId: string): Promise<string> {
  const removed = await deps.store.removePlayer(discordId);
  if (!removed) {
    return "Tu n'es pas enregistré. Utilise `/register` pour rejoindre le pool.";
  }
  return '✅ Tu as été retiré du pool de tracking.';
}

export async function handlePlayers(deps: CommandDeps): Promise<string> {
  const players = await deps.store.listPlayers();
  if (players.length === 0) {
    return 'Aucun joueur enregistré. Utilise `/register Pseudo#TAG` pour rejoindre le pool !';
  }
  const lines = players.map((p) => `• **${p.riotId}** — <@${p.discordId}>`);
  return `**${players.length} joueur(s) dans le pool** (il en faut 5 dans la même équipe pour déclencher l'analyse) :\n${lines.join('\n')}`;
}

export async function handleSetChannel(deps: CommandDeps, channelId: string): Promise<string> {
  // Probe before saving: a channel the bot cannot post in must not replace a
  // working config — results routed there would be consumed without a trace.
  // Accepted trade-off: the public confirmation lands before setConfigValue,
  // so a DB failure right after leaves a visible "configured" message with the
  // old config still active (the admin gets the generic ephemeral error).
  const usable = await deps.output.probeOutputChannel(channelId);
  if (!usable) {
    return (
      '❌ Je ne peux pas poster dans ce salon. Vérifie mes permissions ' +
      '(Voir le salon, Envoyer des messages, Intégrer des liens) puis réessaie.'
    );
  }
  await deps.store.setConfigValue(OUTPUT_CHANNEL_KEY, channelId);
  return `✅ Les résultats des 5-stacks seront postés dans <#${channelId}>.`;
}
