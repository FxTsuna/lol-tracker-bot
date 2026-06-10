import { readFileSync } from 'node:fs';
import { ROLES, type Role } from '../types/domain.js';

export const NORMALIZE_METHODS = ['relative', 'relativeInverted'] as const;
export type NormalizeMethod = (typeof NORMALIZE_METHODS)[number];

export interface CriterionConfig {
  weight: number;
  normalize: NormalizeMethod;
}

export const KNOWN_CRITERIA = [
  'csDiff',
  'goldDiff',
  'xpDiff',
  'turretsPlates',
  'firstTower',
  'killParticipation',
  'damageShare',
  'visionScore',
  'peakElo',
] as const;

export type KnownCriterion = (typeof KNOWN_CRITERIA)[number];
export type RoleWeights = Partial<Record<KnownCriterion, CriterionConfig>>;
export type WeightsConfig = Record<Role, RoleWeights>;

const WEIGHT_SUM_TOLERANCE = 0.001;

export function parseWeights(json: string): WeightsConfig {
  const raw = JSON.parse(json) as Record<string, Record<string, { weight?: unknown; normalize?: unknown }>>;
  const config = {} as WeightsConfig;

  for (const role of ROLES) {
    const roleRaw = raw[role];
    if (!roleRaw || typeof roleRaw !== 'object') {
      throw new Error(`weights config: missing role "${role}"`);
    }
    const roleWeights: RoleWeights = {};
    let sum = 0;
    for (const [criterion, entry] of Object.entries(roleRaw)) {
      if (!(KNOWN_CRITERIA as readonly string[]).includes(criterion)) {
        throw new Error(`weights config: unknown criterion "${criterion}" for role ${role}`);
      }
      if (entry === null || typeof entry !== 'object') {
        throw new Error(`weights config: ${role}.${criterion} must be an object`);
      }
      const weight = entry.weight;
      if (typeof weight !== 'number' || !Number.isFinite(weight)) {
        throw new Error(`weights config: ${role}.${criterion}.weight must be a finite number`);
      }
      if (weight < 0) {
        throw new Error(`weights config: ${role}.${criterion}.weight is negative`);
      }
      const normalize = entry.normalize ?? 'relative';
      if (!(NORMALIZE_METHODS as readonly string[]).includes(normalize as string)) {
        throw new Error(`weights config: unknown normalize method "${String(normalize)}" on ${role}.${criterion}`);
      }
      roleWeights[criterion as KnownCriterion] = { weight, normalize: normalize as NormalizeMethod };
      sum += weight;
    }
    if (Math.abs(sum - 1) > WEIGHT_SUM_TOLERANCE) {
      throw new Error(`weights config: weights for role ${role} must sum to 1 (got ${sum.toFixed(3)})`);
    }
    config[role] = roleWeights;
  }
  return config;
}

export function loadWeights(path: string): WeightsConfig {
  return parseWeights(readFileSync(path, 'utf8'));
}
