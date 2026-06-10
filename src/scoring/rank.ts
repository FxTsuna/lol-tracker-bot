import type { GapScore } from '../types/domain.js';

/** MVP = highest totalGap (most dominant, or least dominated).
 * Gap Award = lowest totalGap (most gapped player). */
export function rankGaps(gaps: GapScore[]): { mvp: GapScore; gapAward: GapScore } {
  const [first, ...rest] = gaps;
  if (!first) throw new Error('Cannot rank an empty gap list');
  let mvp = first;
  let gapAward = first;
  for (const g of rest) {
    if (g.totalGap > mvp.totalGap) mvp = g;
    if (g.totalGap < gapAward.totalGap) gapAward = g;
  }
  return { mvp, gapAward };
}
