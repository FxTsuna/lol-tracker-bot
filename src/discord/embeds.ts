import { EmbedBuilder } from 'discord.js';
import type { CriterionGap, GapScore, MatchResult, Role } from '../types/domain.js';

const GREEN = 0x57f287;
const RED = 0xed4245;

export const CRITERION_LABELS: Record<string, string> = {
  csDiff: 'CS',
  goldDiff: 'Or',
  xpDiff: 'XP',
  turretsPlates: 'Tourelles/Plates',
  firstTower: '1ère tourelle',
  killParticipation: 'Kill participation',
  damageShare: 'Part des dégâts',
  visionScore: 'Vision',
  peakElo: 'Elo',
};

export const ROLE_LABELS: Record<Role, string> = {
  TOP: 'Top',
  JUNGLE: 'Jungle',
  MIDDLE: 'Mid',
  BOTTOM: 'ADC',
  UTILITY: 'Support',
};

export function formatPct(value: number): string {
  const pct = Math.round(value * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

/** Top contributing criteria by weighted impact (best = dominant, worst = gapped). */
export function topCriteria(gap: GapScore, direction: 'best' | 'worst', count = 3): CriterionGap[] {
  return [...gap.breakdown]
    .sort((a, b) => (direction === 'best' ? b.weighted - a.weighted : a.weighted - b.weighted))
    .slice(0, count);
}

function criteriaLines(criteria: CriterionGap[]): string {
  if (criteria.length === 0) return '—';
  return criteria
    .map((c) => `• ${CRITERION_LABELS[c.criterion] ?? c.criterion} : ${formatPct(c.normalized)}`)
    .join('\n');
}

function pairLine(gap: GapScore): string {
  return `**${gap.player.name}** (${gap.player.championName}) vs **${gap.opponent.name}** (${gap.opponent.championName})`;
}

export function buildMvpEmbed(result: MatchResult): EmbedBuilder {
  const { mvp } = result;
  return new EmbedBuilder()
    .setColor(GREEN)
    .setTitle(`🏆 MVP — ${mvp.player.name} (${ROLE_LABELS[mvp.role]})`)
    .setDescription(`${pairLine(mvp)}\nGap total : **${formatPct(mvp.totalGap)}**`)
    .addFields({ name: 'Points dominants', value: criteriaLines(topCriteria(mvp, 'best')) });
}

export function buildGapAwardEmbed(result: MatchResult): EmbedBuilder {
  const { gapAward } = result;
  return new EmbedBuilder()
    .setColor(RED)
    .setTitle(`💀 Gap Award — ${gapAward.player.name} (${ROLE_LABELS[gapAward.role]})`)
    .setDescription(`${pairLine(gapAward)}\nGap total : **${formatPct(gapAward.totalGap)}**`)
    .addFields({ name: 'Points faibles', value: criteriaLines(topCriteria(gapAward, 'worst')) });
}

/** Confirmation posted into the channel by /setchannel — doubles as the
 * permission probe (a channel where this embed cannot be sent is refused). */
export function buildChannelConfiguredEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(GREEN)
    .setTitle('✅ Salon configuré')
    .setDescription('Les résultats des parties en 5-stack (recap, MVP 🏆, Gap Award 💀) seront postés ici.');
}

export function buildRecapEmbed(result: MatchResult): EmbedBuilder {
  const sorted = [...result.allGaps].sort((a, b) => b.totalGap - a.totalGap);
  const lines = sorted.map((g) => {
    // By identity, not sort index: on a totalGap tie the bottom row could
    // otherwise contradict the MVP/Gap Award embeds (rankGaps is first-win).
    const icon = g === result.mvp ? '🏆' : g === result.gapAward ? '💀' : '▫️';
    return `${icon} **${ROLE_LABELS[g.role]}** ${g.player.name} : ${formatPct(g.totalGap)} (vs ${g.opponent.name})`;
  });
  const minutes = Math.round(result.gameDurationSec / 60);
  return new EmbedBuilder()
    .setColor(result.win ? GREEN : RED)
    .setTitle(`${result.win ? 'Victoire ✅' : 'Défaite ❌'} — 5-stack analysée`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Match ${result.matchId} • ${minutes} min` });
}
