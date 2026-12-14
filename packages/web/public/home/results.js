// 照现在的条件，算出墙上该有什么、分成哪几堆。只算不画。

import { freshNote } from "./arrivals.js";
import { dateLabel } from "./data.js";
import { tierFor } from "./layout.js";
import { parseLink } from "./link.js";
import { parseTimeCue } from "./timecue.js";

const inCategory = (item, cat) => !cat || item.cat === cat || item.root === cat;

// ---------- 贴进来的是网址 ----------
const sameRepository = (link) => (item) =>
  item.owner.toLowerCase() === link.owner.toLowerCase() &&
  item.name.toLowerCase() === link.name.toLowerCase();

/** 贴的网址对上了哪一个：墙上的算一条结果，归档了的单独说 */
function matchLink(link, items, db) {
  if (link.kind !== "repo") return { ...link, hits: new Map() };
  const same = sameRepository(link);
  const found = items.find(same);
  if (!found) {
    const archived =
      db.items.find((item) => item.status === "archived" && same(item)) ??
      db.archived.find(same) ??
      null;
    return { ...link, archived, hits: new Map() };
  }
  const when = `${dateLabel(new Date(found.at))} ${found.atKind === "star" ? "点的星" : "收进来"}`;
  const snippet = {
    label: found.pending
      ? "正在带回来"
      : found.by
        ? "朋友收藏了"
        : "已经收藏过",
    text: when,
  };
  return {
    ...link,
    hits: new Map([[found.id, { group: "strong", score: 1, snippet }]]),
  };
}

// ---------- 算出墙上该有什么 ----------
/** 照现在的条件算一遍 */
export function derive(library, state) {
  const { db } = library;
  const { items, searcher } = library.pool();
  // 网址按网址认，不当关键词搜，也不受分类和时间限制
  const address = parseLink(state.q);
  const link = address ? matchLink(address, items, db) : null;
  const { range: typed, rest } = link
    ? { range: null, rest: state.q }
    : parseTimeCue(state.q, db.today);
  const time = link ? null : (state.brush ?? typed);
  const hits = link ? link.hits : searcher(rest);
  const strong = [];
  const weak = [];
  if (!hits) strong.push(...items);
  else {
    for (const item of items) {
      const hit = hits.get(item.id);
      if (hit) (hit.group === "strong" ? strong : weak).push(item);
    }
  }
  // 一个完全对上的都没有，就把沾边的当主角
  const fallback = Boolean(hits) && strong.length === 0 && weak.length > 0;
  const primary = fallback ? weak : strong;
  const inTime = (item) =>
    !time ||
    (item.time >= time.from.getTime() && item.time <= time.to.getTime());
  const inCat = (item) => Boolean(link) || inCategory(item, state.cat);

  // 分类旁边的数字：按现在的搜索词和时间算（一级分类含子分类）；时间轴上墨色的部分：按搜索词和分类算
  const catCounts = new Map();
  for (const item of items) {
    catCounts.set(`all:${item.root}`, 1);
    catCounts.set(`all:${item.cat}`, 1);
  }
  let catTotal = 0;
  for (const item of primary) {
    if (!inTime(item)) continue;
    catTotal += 1;
    catCounts.set(item.root, (catCounts.get(item.root) ?? 0) + 1);
    if (item.cat !== item.root)
      catCounts.set(item.cat, (catCounts.get(item.cat) ?? 0) + 1);
  }
  let monthHits = null;
  if (hits || state.cat) {
    monthHits = new Map();
    for (const item of primary)
      if (inCat(item))
        monthHits.set(item.month, (monthHits.get(item.month) ?? 0) + 1);
  }

  const byTime = (a, b) => b.time - a.time;
  const byScore = (a, b) =>
    hits.get(b.id).score - hits.get(a.id).score || b.time - a.time;
  const fits = (item) => inTime(item) && inCat(item);
  const main = primary.filter(fits).sort(hits ? byScore : byTime);
  const extra = hits && !fallback ? weak.filter(fits).sort(byScore) : [];
  return {
    items,
    link,
    hits,
    time,
    typed,
    rest,
    fallback,
    fits,
    main,
    extra,
    primary,
    catCounts,
    catTotal,
    monthTotals: monthTotals(items),
    monthHits,
  };
}
function monthTotals(items) {
  const totals = new Map();
  for (const item of items)
    totals.set(item.month, (totals.get(item.month) ?? 0) + 1);
  return totals;
}

/** 一次最多补几个：再往后的已经不太像了 */
const mostSimilar = 8;

/**
 * 意思相近的（similar.js 问回来的），总是摆在最后：补上的时候，已经摆出来的都不挪地方。
 * shown 是上面已经摆着的，不再摆一遍；收着没展开的「沾一点边」里有的，提到这里来。
 */
function similarGroup(d, similar, { shown, alone, mobile }) {
  const { phase, ids, left } = similar;
  const waiting = left ? `朋友的头一次要现算，还剩 ${left} 个` : "";
  const group = { key: "similar", items: [], note: waiting };
  if (phase === "asking" || phase === "done") {
    const byId = new Map(d.items.map((item) => [item.id, item]));
    const items = ids
      .map((id) => byId.get(id))
      .filter((item) => item && d.fits(item) && !shown.has(item))
      .slice(0, mostSimilar);
    if (items.length)
      return {
        ...group,
        items,
        tier: alone ? tierFor(items.length, mobile) : mobile ? "r" : "s",
        heading: alone
          ? `没有字面对上的，这 ${items.length} 个意思相近`
          : `意思相近的 ${items.length} 个`,
      };
    if (phase === "asking" || left)
      return {
        ...group,
        heading: alone
          ? "没有字面对上的，正在找意思相近的…"
          : "正在找意思相近的…",
      };
  }
  // 一个都没对上时，空着的那一屏里会说（empty.js）
  if (phase === "failed" && !alone)
    return {
      ...group,
      heading: "意思相近的这次没找成",
      note: "向量接口没接通，不影响上面这些",
      action: "去看看",
    };
  return null;
}

/** 把算出来的分成墙上的几堆：刚带回来的、对上的、沾一点边的、意思相近的 */
export function groupsOf(
  d,
  { narrowed, freshRids, weakOpen, mobile, similar }
) {
  const groups = [];
  // 什么条件都没给时，刚带回来的单独摆在最上面；一找东西就和大家混在一起
  const arrived =
    !narrowed && freshRids.size
      ? d.main.filter((item) => freshRids.has(item.rid))
      : [];
  const main = arrived.length
    ? d.main.filter((item) => !freshRids.has(item.rid))
    : d.main;
  if (arrived.length) {
    groups.push({
      key: "new",
      items: arrived,
      tier: mobile ? "r" : "m",
      heading: `刚带回来的 ${arrived.length} 个`,
      note: freshNote(arrived, { brief: mobile }),
      action: "收进墙里",
    });
  }
  if (main.length) {
    groups.push({
      key: "main",
      items: main,
      tier: tierFor(main.length, mobile),
      monthLabels: !d.hits,
      heading: d.fallback ? "没有完全对上的，这些沾一点边" : "",
    });
  }
  if (d.extra.length) {
    groups.push({
      key: "weak",
      items: d.extra,
      tier: mobile ? (d.extra.length > 6 ? "s" : "r") : "s",
      heading: main.length
        ? `还有 ${d.extra.length} 个沾一点边的`
        : `没有完全对上的，这 ${d.extra.length} 个沾一点边`,
      collapsible: main.length > 0,
      collapsed: main.length > 0 && !weakOpen,
    });
  }
  const near = similarGroup(d, similar, {
    shown: new Set(
      groups.flatMap((group) => (group.collapsed ? [] : group.items))
    ),
    alone: groups.length === 0,
    mobile,
  });
  if (near) groups.push(near);
  return groups;
}
