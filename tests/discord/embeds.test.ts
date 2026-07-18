import { describe, expect, it } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { scoreMatch } from '../../src/scoring/pipeline.js';
import {
  buildChannelConfiguredEmbed,
  buildGapAwardEmbed,
  buildMvpEmbed,
  buildRecapEmbed,
  formatPct,
  topCriteria,
} from '../../src/discord/embeds.js';
import { flatElo, makeMatch } from '../fixtures/match.js';

const weights = loadWeights('config/weights.json');

/** p1 (TOP) dominates, p4 (BOTTOM) is stomped — same shape as the pipeline test. */
function makeResult(win = true) {
  const match = makeMatch({
    overrides: {
      p1: {
        totalMinionsKilled: 230,
        neutralMinionsKilled: 20,
        goldEarned: 13000,
        champExperience: 15000,
        firstTowerKill: true,
        challenges: { killParticipation: 0.7, teamDamagePercentage: 0.3, turretPlatesTaken: 4 },
      },
      e1: { totalMinionsKilled: 130, neutralMinionsKilled: 20, goldEarned: 9000, champExperience: 11000 },
      p4: { totalMinionsKilled: 100, neutralMinionsKilled: 20, goldEarned: 8000 },
      e4: { totalMinionsKilled: 230, neutralMinionsKilled: 20, goldEarned: 13000 },
    },
  });
  return scoreMatch(match, win ? 100 : 200, flatElo(match), weights);
}

describe('formatPct', () => {
  it('formats signed percentages', () => {
    expect(formatPct(0.2345)).toBe('+23%');
    expect(formatPct(-0.18)).toBe('-18%');
    expect(formatPct(0)).toBe('+0%');
  });
});

describe('topCriteria', () => {
  it('returns the top contributors by weighted value', () => {
    const result = makeResult();
    const best = topCriteria(result.mvp, 'best', 3);
    expect(best).toHaveLength(3);
    expect(best[0]!.weighted).toBeGreaterThanOrEqual(best[1]!.weighted);
    const worst = topCriteria(result.gapAward, 'worst', 3);
    expect(worst[0]!.weighted).toBeLessThanOrEqual(worst[1]!.weighted);
  });
});

describe('embeds', () => {
  it('MVP embed: green, trophy, player name, French role label, gap value', () => {
    const result = makeResult();
    const embed = buildMvpEmbed(result).toJSON();
    expect(embed.color).toBe(0x57f287);
    expect(embed.title).toContain('🏆');
    expect(embed.title).toContain('P1'); // riotIdGameName of p1 in the fixture
    expect(embed.title).toContain('Top');
    expect(embed.description).toContain(formatPct(result.mvp.totalGap));
    expect(embed.fields?.[0]?.name).toContain('dominants');
  });

  it('Gap Award embed: red, skull, gapped player and opponent named', () => {
    const result = makeResult();
    const embed = buildGapAwardEmbed(result).toJSON();
    expect(embed.color).toBe(0xed4245);
    expect(embed.title).toContain('💀');
    expect(embed.title).toContain('P4');
    expect(embed.title).toContain('ADC');
    expect(embed.description).toContain('E4');
  });

  it('recap embed: 5 lines sorted by gap desc, win label, footer with match id and duration', () => {
    const result = makeResult();
    const embed = buildRecapEmbed(result).toJSON();
    const lines = embed.description!.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('🏆');
    expect(lines[4]).toContain('💀');
    expect(embed.title).toContain('Victoire');
    expect(embed.footer?.text).toContain('EUW1_1000000001');
    expect(embed.footer?.text).toContain('30 min');
  });

  it('recap embed shows a loss for the losing team', () => {
    const result = makeResult(false);
    const embed = buildRecapEmbed(result).toJSON();
    expect(embed.title).toContain('Défaite');
    expect(embed.color).toBe(0xed4245);
  });

  it('channel-configured embed: green French confirmation', () => {
    const embed = buildChannelConfiguredEmbed().toJSON();
    expect(embed.color).toBe(0x57f287);
    expect(embed.title).toContain('Salon configuré');
    expect(embed.description).toContain('5-stack');
  });
});
