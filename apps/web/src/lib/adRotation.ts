/**
 * Order in which live ads take turns in the Home banner. An ad shown "2x" or "3x" gets that many
 * turns per round, spread out rather than back to back.
 */
export function rotationOrder<T extends { id: string; weight: number }>(ads: T[]): T[] {
  const rounds = Math.max(0, ...ads.map((a) => a.weight));
  const out: T[] = [];
  for (let r = 0; r < rounds; r++) for (const a of ads) if (a.weight > r) out.push(a);
  return out;
}
