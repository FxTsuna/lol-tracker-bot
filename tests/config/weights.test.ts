import { describe, expect, it } from 'vitest';
import { loadWeights, parseWeights } from '../../src/config/weights.js';
import { ROLES } from '../../src/types/domain.js';

const validRole = {
  csDiff: { weight: 0.5 },
  goldDiff: { weight: 0.5 },
};
const allRoles = (role: object) => ({
  TOP: role,
  JUNGLE: role,
  MIDDLE: role,
  BOTTOM: role,
  UTILITY: role,
});

describe('parseWeights', () => {
  it('parses a valid config and defaults normalize to "relative"', () => {
    const cfg = parseWeights(JSON.stringify(allRoles(validRole)));
    expect(cfg.TOP.csDiff).toEqual({ weight: 0.5, normalize: 'relative' });
  });

  it('keeps an explicit normalize method', () => {
    const role = { ...validRole, csDiff: { weight: 0.5, normalize: 'relativeInverted' } };
    const cfg = parseWeights(JSON.stringify(allRoles(role)));
    expect(cfg.TOP.csDiff?.normalize).toBe('relativeInverted');
  });

  it('rejects a missing role', () => {
    const { UTILITY: _omit, ...rest } = allRoles(validRole);
    expect(() => parseWeights(JSON.stringify(rest))).toThrow(/UTILITY/);
  });

  it('rejects an unknown criterion', () => {
    const role = { ...validRole, bogus: { weight: 0 } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/bogus/);
  });

  it('rejects weights that do not sum to 1', () => {
    const role = { csDiff: { weight: 0.5 }, goldDiff: { weight: 0.4 } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/sum to 1/);
  });

  it('rejects negative weights', () => {
    const role = { csDiff: { weight: 1.5 }, goldDiff: { weight: -0.5 } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/negative/);
  });

  it('rejects an unknown normalize method', () => {
    const role = { ...validRole, csDiff: { weight: 0.5, normalize: 'zscore' } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/zscore/);
  });

  it('rejects a null criterion entry', () => {
    const role = { ...validRole, csDiff: null };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/must be an object/);
  });

  it('rejects non-finite weights (JSON 1e999 parses to Infinity)', () => {
    expect(() => parseWeights('{"TOP":{"csDiff":{"weight":1e999}}}')).toThrow(/finite/);
  });
});

describe('loadWeights', () => {
  it('loads and validates the real shipped config', () => {
    const cfg = loadWeights('config/weights.json');
    for (const role of ROLES) {
      expect(cfg[role]).toBeDefined();
    }
    expect(cfg.UTILITY.visionScore?.weight).toBeGreaterThan(0.2); // support: vision is king
    expect(cfg.TOP.peakElo?.normalize).toBe('relativeInverted');
  });
});
