/**
 * 哪几个算「意思相近」。
 * 每家模型打的分高低不一样（同样相近，有的给 0.4，有的给 0.8），定一个固定分数线换个模型就不准。
 * 所以看它比这一批的平均高出多少：高出一大截的才算，一个突出的都没有就都不算。
 * 数字是拿三百多个真实收藏、三十几句随口说法试出来的：
 * 「做幻灯片的」留下的正好是几个做 PPT 的，乱打的字一个都不留。
 */

/** 至少有一个高出平均这么多倍标准差，这次才有结果 */
const standout = 3;
/** 跟着一起留下的：不低于最突出那个的六成半，也不低于上面那条线的八成 */
const besideBest = 0.65;
const besideStandout = 0.8;

/** 按相近程度从高到低 */
export function closestIds(
  scores: ReadonlyArray<{ id: number; score: number }>
): number[] {
  const count = scores.length;
  if (count < 2) return [];
  const mean = scores.reduce((sum, { score }) => sum + score, 0) / count;
  const deviation = Math.sqrt(
    scores.reduce((sum, { score }) => sum + (score - mean) ** 2, 0) / count
  );
  if (deviation < 1e-6) return [];
  const ranked = scores
    .map(({ id, score }) => ({ id, above: (score - mean) / deviation }))
    .sort((a, b) => b.above - a.above);
  const best = ranked[0]?.above ?? 0;
  // 收藏很少时再突出也高不出三倍（最多是个数减一再开方），按个数放低
  const bar = Math.min(standout, 0.8 * Math.sqrt(count - 1));
  if (best < bar) return [];
  const floor = Math.max(bar * besideStandout, best * besideBest);
  return ranked.filter(({ above }) => above >= floor).map(({ id }) => id);
}
