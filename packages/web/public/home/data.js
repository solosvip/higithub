// 首页数据层：把服务器嵌进页面的收藏整理成「找」要用的样子——日期、月份序号、搜索用的文字。
// 不碰页面，浏览器和测试都能直接用。对外：prepareLibrary(raw, today)、文字归一、月份工具、给人看的日期。

const DAY = 86400000;

/** 文字比较前的统一处理：小写、全角转半角 */
export function norm(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/　/g, " ");
}

/** 只留字母数字和汉字，用来让「ytdlp」对上「yt-dlp」 */
export const compact = (text) => norm(text).replace(/[^a-z0-9一-鿿]/g, "");

export const monthKey = (date) => date.getFullYear() * 12 + date.getMonth();
export const monthFromKey = (key) =>
  new Date(Math.floor(key / 12), key % 12, 1);

/**
 * 搜索字段：名字、权重、在结果里怎么称呼它（「对上了哪里」那一行的小标签）。
 * 「怎么用上」「别人会怎么叫它」v0.43.0 之前整理的没有，没有时是空字符串，不影响别的字段。
 */
export const FIELDS = [
  { key: "name", weight: 10, label: "" },
  { key: "one", weight: 9, label: "" },
  { key: "tags", weight: 7, label: "标签" },
  { key: "aliases", weight: 7, label: "别人会叫它" },
  { key: "owner", weight: 5, label: "作者" },
  { key: "catName", weight: 5, label: "分类" },
  { key: "lang", weight: 5, label: "语言" },
  { key: "caps", weight: 4, label: "能力" },
  { key: "scenes", weight: 4, label: "场景" },
  { key: "usage", weight: 4, label: "怎么用上" },
  { key: "topics", weight: 4, label: "GitHub 话题" },
  { key: "desc", weight: 4, label: "GitHub 原话" },
  { key: "sum", weight: 3, label: "摘要" },
];

/** 给一条收藏补上派生字段；会改动并返回传进来的那个对象 */
export function prepareItem(item, categoryById) {
  const date = new Date(item.at);
  item.date = date;
  item.time = date.getTime();
  item.month = monthKey(date);
  item.category = categoryById.get(item.cat) ?? null;
  indexItem(item);
  return item;
}

/** 搜索用的文字：原文留着给界面高亮，另存一份处理过的给比较用。改了内容要重新调一次 */
export function indexItem(item) {
  const text = {
    name: item.name ?? "",
    one: item.one ?? "",
    tags: [...(item.utags ?? []), ...(item.ttags ?? [])].join(" · "),
    aliases: (item.aliases ?? []).join(" · "),
    owner: item.owner ?? "",
    catName: item.category?.name ?? "",
    lang: item.lang ?? "",
    caps: (item.caps ?? []).join("；"),
    scenes: (item.scenes ?? []).join("；"),
    // 只写「要」的：写上「不用部署」，搜「部署」就会把不用部署的也全找出来
    usage: item.usage
      ? [
          ...item.usage.forms,
          item.usage.selfHost ? "要自己部署" : "",
          item.usage.needsKey ? "要填密钥" : "",
        ]
          .filter(Boolean)
          .join("、")
      : "",
    topics: (item.topics ?? []).join(" "),
    desc: item.desc ?? "",
    sum: item.sum ?? "",
  };
  item.text = text;
  item.search = Object.fromEntries(
    Object.entries(text).map(([key, value]) => [key, norm(value)])
  );
  item.search.nameCompact = compact(item.name);
  item.search.all = Object.values(item.search).join("\n");
  return item;
}

/**
 * 服务器给的原始数据 → 页面要用的数据。
 * 分类条只放一级分类，数字含子分类：每条收藏另记它所属的一级分类 root。
 */
export function prepareLibrary(raw, today = new Date()) {
  const categoryById = new Map(raw.categories.map((cat) => [cat.id, cat]));
  for (const cat of raw.categories) {
    cat.root = cat.parent && categoryById.has(cat.parent) ? cat.parent : cat.id;
  }
  const items = raw.items.map((item) => prepareItem(item, categoryById));
  for (const item of items) item.root = item.category?.root ?? item.cat;
  return {
    ...raw,
    today,
    categoryById,
    items,
  };
}

/** 几天前 / 几个月前，给人看的说法 */
export function ago(date, today) {
  const days = Math.max(
    0,
    Math.round((today.getTime() - date.getTime()) / DAY)
  );
  if (days === 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  const months = Math.round(days / 30.4);
  if (months < 12) return `${months} 个月前`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest ? `${years} 年 ${rest} 个月前` : `${years} 年前`;
}

/** 预览栏里的标签：用途在前、技术在后放成一组，大小写不同的重名只留第一个 */
export function previewTags(item) {
  const seen = new Set();
  return [...(item.utags ?? []), ...(item.ttags ?? [])].filter((tag) => {
    const key = tag.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const pad2 = (n) => String(n).padStart(2, "0");
export const dateLabel = (date) =>
  `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
/** 服务器给的时间点（带时区）按看的人本地时间写成哪一天；首页和设置页同一个算法 */
export const dayLabel = (iso) => dateLabel(new Date(iso));
export const starsLabel = (n) =>
  n >= 10000
    ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, "")}k`
    : n.toLocaleString("en-US");
