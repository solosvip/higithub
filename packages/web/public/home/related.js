// 预览栏里「和它相近的」：同标签的加分最多，同分类、同语言的也加分。
export function related(item, items) {
  const tags = new Set([...(item.utags ?? []), ...(item.ttags ?? [])]);
  const scored = [];
  for (const other of items) {
    if (other.id === item.id || other.pending) continue;
    const shared = [...(other.utags ?? []), ...(other.ttags ?? [])].filter(
      (tag) => tags.has(tag)
    );
    const sameCat = other.cat === item.cat;
    const score =
      shared.length * 3 +
      (sameCat ? 2 : 0) +
      (other.lang && other.lang === item.lang ? 1 : 0);
    if (score < 5) continue;
    const why = [
      shared.length ? `都有「${shared.slice(0, 2).join("」「")}」` : "",
      sameCat ? `同在「${other.category?.name ?? ""}」` : "",
    ]
      .filter(Boolean)
      .join("，");
    scored.push({ item: other, score, why });
  }
  return scored
    .sort((a, b) => b.score - a.score || b.item.time - a.item.time)
    .slice(0, 4);
}
