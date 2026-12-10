// 「带回来」这件事在页面上长什么样：服务器回来的进度（home-sync.ts）整理成
// 墙上占位的那几块、顶上那个提示该说什么、「刚带回来的」旁边写哪一句。
// 不碰页面，浏览器和测试都直接用。

const statusWords = {
  waiting: "等着整理",
  processing: "正在整理",
  failed: "没整理成",
  paused: "停下了，还没整理",
};

/** 还没整理好的一条现在算哪一种 */
const phaseOf = (entry) => (entry.pending.paused ? "paused" : entry.status);

/**
 * 还没整理好（或没整理成）的项目，先拿 GitHub 上的原话摆一块。
 * 编号取仓库编号的相反数，和收藏编号不会撞。
 */
export function pendingItem(entry, now) {
  const { pending, rid } = entry;
  const about = pending.about ?? {};
  const phase = phaseOf(entry);
  const desc = about.description ?? "";
  return {
    id: -rid,
    rid,
    owner: pending.owner,
    name: pending.name,
    url: pending.url,
    face: about.avatarUrl ?? null,
    desc,
    topics: [],
    lang: about.language ?? null,
    license: about.license ?? null,
    stars: about.stars ?? 0,
    pushed: "",
    archivedOnGitHub: false,
    one: desc || "GitHub 上没有写简介",
    sum: "",
    caps: [],
    scenes: [],
    cat: null,
    utags: [],
    ttags: [],
    at: pending.at ?? now,
    atKind: "star",
    source: "stars",
    status: "active",
    cover: null,
    pending: phase,
    pendingWord: statusWords[phase],
    error: pending.error,
    itemId: entry.itemId,
    retriesLeft: pending.retriesLeft,
    // 状态变了，墙上那一块要重画
    version: `${phase}:${pending.retriesLeft}`,
  };
}

/** 「刚带回来的 N 个」后面那一句；brief 是手机上放得下的短说法 */
export function freshNote(items, { brief = false } = {}) {
  const count = (phase) =>
    items.filter((item) => item.pending === phase).length;
  const working = count("waiting") + count("processing");
  if (working) return `还有 ${working} 个正在整理`;
  const failed = count("failed");
  if (failed) return `${failed} 个没整理成${brief ? "" : "，点开可以再试"}`;
  const paused = count("paused");
  if (paused) return `${brief ? "" : "停下了，"}还有 ${paused} 个没整理`;
  return "都整理好了";
}

/**
 * 右上角那个提示现在该说哪件事，一次只说一件，最要紧的在前：
 * 正在整理 > 有新星标 > 没整理成 > 停下了 > 归档了几个 > 没看成 > 已经是最新。
 * 第一次同步自己有一条进度横幅：跑着的时候提示不出声，停下了只说横幅不管的事。
 * firstRun 是 "running" | "paused" | null。
 */
export function chipState({
  working,
  news,
  failed,
  paused,
  archived,
  checkError,
  firstRun,
}) {
  if (firstRun === "running") return { kind: "hidden" };
  if (working) return { kind: "working", ...working };
  if (news?.length) return { kind: "new", count: news.length };
  if (failed) return { kind: "failed", count: failed };
  if (paused) return { kind: "paused", count: paused };
  if (archived) return { kind: "archived", count: archived };
  if (checkError) return { kind: "error" };
  // 第一次同步停下时横幅还挂着，这时说「已经是最新」是自相矛盾
  return news && !firstRun ? { kind: "idle" } : { kind: "hidden" };
}
