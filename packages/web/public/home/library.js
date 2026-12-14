// 页面手上的全部收藏：分类怎么排、现在在哪一堆里找、一条数据变了怎么换进来。
// 只管数据，不碰页面；数据一变，「在哪一堆里找」就重新备一份。

import { indexItem, monthKey, prepareLibrary } from "./data.js";
import { createSearcher } from "./search.js";

export function createLibrary(raw, today) {
  const db = prepareLibrary(raw, today);

  // 分类：分类条只放一级分类，按里面在用的项目数（含子分类）从多到少排；子分类按设置里的顺序
  const enabled = db.categories.filter((cat) => cat.enabled);
  const rootSize = new Map();
  for (const item of db.items)
    rootSize.set(item.root, (rootSize.get(item.root) ?? 0) + 1);
  const roots = enabled
    .filter((cat) => !cat.parent)
    .sort(
      (a, b) =>
        (rootSize.get(b.id) ?? 0) - (rootSize.get(a.id) ?? 0) ||
        a.position - b.position
    );
  const children = new Map();
  for (const cat of enabled)
    if (cat.parent)
      children.set(cat.parent, [...(children.get(cat.parent) ?? []), cat]);
  db.categoryPath = (cat) => {
    if (!cat) return "未分类";
    const parent = cat.parent ? db.categoryById.get(cat.parent) : null;
    return parent ? `${parent.name} / ${cat.name}` : cat.name;
  };
  // 「⋯」里移分类的清单：一级分类后面跟着它的子分类
  db.menuCategories = roots.flatMap((cat) => [
    cat,
    ...(children.get(cat.id) ?? []),
  ]);
  // 改标签时的候选：自己用过的标签，用得多的在前
  const tagCounts = (key) => {
    const counts = new Map();
    for (const item of db.items)
      for (const tag of item[key] ?? [])
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  };
  // 用途标签只从自己的标签表里挑（按表里排的顺序）；表里没有的，保存时当场收进表
  db.tagSuggestions = { utags: db.usageTags, ttags: tagCounts("ttags") };

  // ---------- 在哪一堆里找 ----------
  let version = 0;
  let archivedCount = db.archivedCount;
  let poolCache = { key: -1, items: [], searcher: null };
  function currentPool() {
    if (poolCache.key !== version) {
      const items = db.items
        .filter(
          (item) =>
            item.status !== "archived" &&
            (!narrowed.test || narrowed.test(item))
        )
        .sort((a, b) => b.time - a.time);
      poolCache = { key: version, items, searcher: createSearcher(items) };
    }
    return poolCache;
  }
  /** 只在一部分里找（朋友页：只看哪一位的）；key 没变就不用重新备 */
  let narrowed = { key: undefined, test: null };
  function narrow(key, test) {
    if (narrowed.test && narrowed.key === key) return;
    narrowed = { key, test };
    version += 1;
  }
  const byId = (id) => db.items.find((item) => item.id === id) ?? null;

  /** 服务器回来的新样子换进这一条，对象还是那一个 */
  function replace(item, fresh) {
    const keys = Object.keys(item).filter(
      (key) =>
        ![
          "date",
          "time",
          "month",
          "category",
          "root",
          "text",
          "search",
        ].includes(key)
    );
    for (const key of keys) if (!(key in fresh)) delete item[key];
    Object.assign(item, fresh);
    item.date = new Date(item.at);
    item.time = item.date.getTime();
    item.month = monthKey(item.date);
    item.category = db.categoryById.get(item.cat) ?? null;
    item.root = item.category?.root ?? item.cat;
    item.version = (item.version ?? 0) + 1;
    indexItem(item);
    version += 1;
  }

  function archive(item) {
    item.status = "archived";
    archivedCount += 1;
    version += 1;
  }

  function restore(item) {
    item.status = "active";
    archivedCount -= 1;
    version += 1;
  }

  return {
    db,
    roots,
    children,
    byId,
    pool: currentPool,
    narrow,
    archivedCount: () => archivedCount,
    /** 直接动过 db.items 以后说一声 */
    touch: () => (version += 1),
    replace,
    archive,
    restore,
  };
}
