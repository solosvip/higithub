// 首页「找」的总控：保存「现在是什么条件」，条件一变就重新算出墙上该有什么，再通知各个部件去画。
// 各部件互不认识，都只和这里说话。数据是服务器嵌在页面里的，每打一个字都在浏览器里算，不请求服务器。

import { prepareLibrary, indexItem, monthKey } from "./data.js";
import { createSearcher, escapeHtml } from "./search.js";
import { parseTimeCue, rangeFromMonths } from "./timecue.js";
import { readTiers, tierFor } from "./layout.js";
import { createWall } from "./wall.js";
import { createTimeline } from "./timeline.js";
import { createCategories } from "./categories.js";
import { createFinder } from "./finder.js";
import { createInspector } from "./inspector.js";
import { createAccount } from "./account.js";
import { watchBrokenCovers } from "./cover.js";
import { toast } from "./toast.js";
import { api } from "./api.js";
import { icon } from "./icons.js";

const raw = JSON.parse(document.getElementById("library-data").textContent);
const db = prepareLibrary(raw, new Date());

const mobileQuery = window.matchMedia("(width < 48rem)");
const overlayQuery = window.matchMedia("(width < 56.25rem)");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

// 尺寸来自设计令牌：读 CSS 变量里的像素数
const rootStyle = window.getComputedStyle(document.documentElement);
const tokenPx = (name) =>
  Number.parseFloat(rootStyle.getPropertyValue(name)) || 0;
const tiers = readTiers((name) => tokenPx(`--components-wall-${name}`));
const pagePad = () =>
  tokenPx(
    window.innerWidth >= 1280
      ? "--components-paper-page-pad-wide"
      : window.innerWidth >= 768
        ? "--components-paper-page-pad-mid"
        : "--components-paper-page-pad-narrow"
  );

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

/** 现在的条件 */
const state = {
  q: "",
  brush: null, // 在时间轴上拖出来的范围
  cat: null, // 一级分类或子分类的 id
  sel: null,
  pinned: null, // 从「和它相近的」点进来、不在当前结果里的那一个
  dock: false,
  weakOpen: false,
};

// ---------- 在哪一堆里找 ----------
let version = 0;
let archivedCount = db.archivedCount;
let poolCache = { key: -1, items: [], searcher: null };
function currentPool() {
  if (poolCache.key !== version) {
    const items = db.items
      .filter((item) => item.status !== "archived")
      .sort((a, b) => b.time - a.time);
    poolCache = { key: version, items, searcher: createSearcher(items) };
  }
  return poolCache;
}
const byId = (id) => db.items.find((item) => item.id === id) ?? null;
const inCategory = (item, cat) => !cat || item.cat === cat || item.root === cat;

// ---------- 算出墙上该有什么 ----------
function derive() {
  const { items, searcher } = currentPool();
  const { range: typed, rest } = parseTimeCue(state.q, db.today);
  const time = state.brush ?? typed;
  const hits = searcher(rest);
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
  const inCat = (item) => inCategory(item, state.cat);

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
  const main = primary
    .filter((item) => inTime(item) && inCat(item))
    .sort(hits ? byScore : byTime);
  const extra =
    hits && !fallback
      ? weak.filter((item) => inTime(item) && inCat(item)).sort(byScore)
      : [];
  return {
    items,
    hits,
    time,
    typed,
    rest,
    fallback,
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

// ---------- 部件 ----------
const months = db.items.map((item) => item.month);
const lastMonth = Math.max(monthKey(db.today), ...months);
// 至少画一年，收藏少的新用户也有一排像样的柱子
const firstMonth = Math.min(lastMonth - 11, ...months);

const wallEl = document.getElementById("wall");
const stageEl = wallEl.parentElement;
const emptyEl = document.getElementById("empty");
const hintsEl = document.getElementById("hints");

watchBrokenCovers();

const wall = createWall(wallEl, {
  tiers,
  onActivate(id) {
    state.pinned = null;
    select(id, { scroll: false });
    openDock();
  },
  onToggleGroup(key) {
    if (key === "weak")
      set({ weakOpen: !state.weakOpen }, { scroll: false, keepPinned: true });
  },
  onHover(id) {
    if (!finePointer.matches) return;
    const item = id == null ? null : byId(id);
    timeline.mark(item ? item.month : null);
  },
});

const timeline = createTimeline(document.getElementById("timeline"), {
  firstMonth,
  lastMonth,
  sizes: {
    barMax: tokenPx("--components-timeline-bar-max"),
    barMin: tokenPx("--components-timeline-bar-min"),
  },
  onPreview: ([a, b]) => brush(rangeFromMonths(a, b)),
  onSelect: (range) =>
    range ? brush(rangeFromMonths(range[0], range[1])) : clearTime(),
});

const categories = createCategories(
  document.getElementById("cats"),
  document.getElementById("subcats"),
  {
    roots,
    children,
    onSelect: (id) => set({ cat: id }, { scroll: false }),
    // 鼠标停在一个分类上：墙上别的类先压暗，时间轴也先亮出这一类是哪些月份点的
    onPeek(id) {
      wall.peek(id);
      if (!latest) return;
      if (id == null) return timeline.update({ hits: latest.monthHits });
      const hits = new Map();
      for (const item of latest.primary)
        if (item.root === id)
          hits.set(item.month, (hits.get(item.month) ?? 0) + 1);
      timeline.update({ hits });
    },
  }
);

const finder = createFinder({
  onInput: (text) => set({ q: text, weakOpen: false }),
  onClearTime: () => clearTime(),
  onClearAll: () => clearAll(),
  onKey(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      enterWall();
    } else if (event.key === "Enter" && !(event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      const first = wall.order()[0];
      if (first == null) return;
      select(state.sel != null && wall.box(state.sel) ? state.sel : first);
      openDock();
    }
  },
});

const inspector = createInspector(document.getElementById("inspector"), {
  db,
  onClose: () => closeDock(),
  onStep: (step) => move(step, 0),
  onPick(id) {
    state.pinned = wall.box(id) ? null : id;
    select(id);
  },
  onSearch(text) {
    finder.setValue(text);
    closeDock({ rerender: false });
    set({ q: text, brush: null, cat: null, weakOpen: false });
    if (finePointer.matches) finder.focus();
  },
  // 服务器回来的新样子：换进数据，墙和搜索马上用新的
  onChanged(fresh) {
    const item = byId(fresh.id);
    if (!item) return null;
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
    wall.refresh(item.id);
    update({ animate: true });
    return item;
  },
  onArchived(item) {
    const next = neighbour(item.id);
    item.status = "archived";
    archivedCount += 1;
    version += 1;
    update({ animate: true });
    if (next != null && wall.box(next)) select(next);
    else closeDock();
    toast(`已归档「${item.name}」`, {
      action: "撤销",
      onAction: () =>
        api.restore(item.id).then(
          () => {
            item.status = "active";
            archivedCount -= 1;
            version += 1;
            update({ animate: true });
            toast(`已恢复「${item.name}」`);
          },
          (error) => toast(error.message)
        ),
    });
  },
});

const account = createAccount({ db, archivedCount: () => archivedCount });

// ---------- 条件变了 → 重画 ----------
function set(patch, options = {}) {
  Object.assign(state, patch);
  if (!options.keepPinned) state.pinned = null;
  update({ animate: true, scroll: true, ...options });
}

let lastWidth = 0;
let latest = null;
function update({ animate = true, scroll = false, stagger = 6 } = {}) {
  const d = derive();
  const mobile = mobileQuery.matches;
  const narrowed = Boolean(d.hits || d.time || state.cat);
  const groups = [];
  const main = d.main;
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
      collapsed: main.length > 0 && !state.weakOpen,
    });
  }

  // 已经滚到墙里面了，条件一变就回到墙的开头（输入框还贴在顶上）
  if (scroll) {
    const wallTop =
      stageEl.getBoundingClientRect().top +
      window.scrollY -
      tokenPx(
        mobile
          ? "--components-finder-field-stuck-narrow"
          : "--components-finder-stuck-height"
      );
    if (window.scrollY > wallTop) window.scrollTo(0, Math.max(0, wallTop));
  }
  wall.render(
    { groups, hits: d.hits, pad: pagePad(), mobile },
    { animate, stagger }
  );
  lastWidth = wallEl.clientWidth;
  latest = d;

  // 选中的那个被筛掉了，就收起预览
  if (state.sel != null && !wall.box(state.sel) && state.pinned !== state.sel) {
    state.sel = null;
    wall.select(null);
    if (state.dock) closeDock({ rerender: false });
  }

  renderEmpty(d, groups.length === 0);
  const total = d.items.length;
  finder.setCount({
    n: narrowed ? d.main.length : total,
    unit: narrowed ? `/ ${total} 个星标` : "个星标",
    narrowed,
  });
  finder.setTime(d.time);
  finder.setClearable(narrowed || state.q.length > 0);
  categories.update({
    counts: d.catCounts,
    total: d.catTotal,
    selected: state.cat,
  });
  timeline.update({
    totals: d.monthTotals,
    hits: d.monthHits,
    selection: d.time
      ? [
          Math.max(firstMonth, monthKey(d.time.from)),
          Math.min(lastMonth, monthKey(d.time.to)),
        ]
      : null,
  });
  if (state.dock && state.sel != null) showInspector();
  renderHints();
  writeUrl();
}

function renderEmpty(d, isEmpty) {
  emptyEl.hidden = !isEmpty;
  wallEl.hidden = isEmpty;
  if (!isEmpty) return;
  if (!d.items.length) {
    emptyEl.innerHTML = `<h2>还没有收藏</h2><p>把你在 GitHub 上点过的星带进来，就能在这里找了。</p><div class="empty-ways"><a class="btn btn--primary" href="/imports">${icon("sync")}同步 GitHub 星标</a></div>`;
    return;
  }
  // 逐个试：去掉哪一条线索就有结果了
  const ways = [];
  const without = (patch) => {
    const keep = { q: state.q, brush: state.brush, cat: state.cat };
    Object.assign(state, patch);
    const result = derive();
    Object.assign(state, keep);
    return result.main.length + result.extra.length;
  };
  if (d.time) {
    const n = without(state.brush ? { brush: null } : { q: d.rest });
    if (n)
      ways.push(
        `<button class="btn" type="button" data-way="time">${icon("calendar")}不限时间<b>${n}</b></button>`
      );
  }
  if (state.cat) {
    const n = without({ cat: null });
    if (n)
      ways.push(
        `<button class="btn" type="button" data-way="cat">${icon("all")}不限分类<b>${n}</b></button>`
      );
  }
  ways.push(
    `<button class="btn btn--ghost" type="button" data-way="all">全部清空，从头找</button>`
  );
  const said = [
    d.rest && `「${escapeHtml(d.rest)}」`,
    d.time && `「${escapeHtml(d.time.label)}」`,
    state.cat &&
      `「${escapeHtml(db.categoryPath(db.categoryById.get(state.cat)))}」`,
  ].filter(Boolean);
  emptyEl.innerHTML =
    said.length > 1
      ? `<h2>这几样放在一起，一个都没有</h2><p>${said.join(" + ")} 同时对上的没有。放宽一样试试：</p><div class="empty-ways">${ways.join("")}</div>`
      : `<h2>没找到</h2><p>${said[0] ?? "这里"} 没有对得上的。换个说法试试——用途、名字里的几个字母、大概什么时候点的星，都可以。</p><div class="empty-ways">${ways.join("")}</div>`;
}
emptyEl.addEventListener("click", (event) => {
  const way = event.target.closest("[data-way]")?.dataset.way;
  if (way === "time") clearTime();
  else if (way === "cat") set({ cat: null });
  else if (way === "all") clearAll();
});

// ---------- 时间 ----------
function brush(range) {
  // 手动拖了时间，就以拖的为准，把句子里说的时间拿掉
  const { range: typed, rest } = parseTimeCue(state.q, db.today);
  if (typed) finder.setValue(rest);
  set({ brush: range, q: typed ? rest : state.q }, { scroll: false });
}
function clearTime() {
  const { range: typed, rest } = parseTimeCue(state.q, db.today);
  if (typed) finder.setValue(rest);
  set({ brush: null, q: typed ? rest : state.q }, { scroll: false });
}
function clearAll({ silent = false } = {}) {
  finder.setValue("");
  Object.assign(state, {
    q: "",
    brush: null,
    cat: null,
    weakOpen: false,
    pinned: null,
  });
  if (!silent) update({ animate: true, scroll: true });
}

// ---------- 选中、预览 ----------
function select(id, { scroll = true } = {}) {
  state.sel = id;
  wall.select(id);
  if (id != null && scroll) reveal(id);
  if (state.dock && id != null) showInspector();
  renderHints();
  writeUrl();
}

/** 把选中的那一块滚进看得见的地方 */
function reveal(id) {
  const box = wall.box(id);
  if (!box) return;
  const top = wallEl.getBoundingClientRect().top + box.y;
  const bottom = top + box.h;
  const headroom =
    tokenPx("--components-finder-stuck-height") +
    tokenPx("--components-wall-reveal-gap");
  const footroom = tokenPx("--components-wall-reveal-foot");
  let delta = 0;
  if (top < headroom) delta = top - headroom;
  else if (bottom > window.innerHeight - footroom)
    delta = Math.min(top - headroom, bottom - (window.innerHeight - footroom));
  if (delta)
    window.scrollBy({
      top: delta,
      behavior: reduceMotion.matches ? "auto" : "smooth",
    });
}

function showInspector() {
  const item = byId(state.sel);
  if (!item || !latest) return;
  const order = wall.order();
  inspector.show(item, {
    hit: latest.hits?.get(item.id) ?? null,
    index: order.indexOf(item.id),
    total: order.length,
    related: related(item, latest.items),
  });
}

function openDock() {
  if (state.sel == null) return;
  const wasOpen = state.dock;
  const overlay = overlayQuery.matches;
  state.dock = true;
  document.body.classList.toggle("has-dock", !overlay);
  document.body.classList.toggle("has-sheet", overlay);
  if (!wasOpen && !overlay) update({ animate: true });
  else showInspector();
  if (!wasOpen) {
    // 窄屏上预览盖住整页：手机的「返回」应该是收起它，而不是离开网站
    if (overlay)
      window.history.pushState({ sheet: true }, "", window.location.href);
    window.requestAnimationFrame(
      () => state.sel != null && !overlay && reveal(state.sel)
    );
  }
  renderHints();
  writeUrl();
}

function closeDock({ rerender = true, fromHistory = false } = {}) {
  if (!state.dock) return;
  state.dock = false;
  state.pinned = null;
  inspector.hide();
  const wasDocked = document.body.classList.contains("has-dock");
  document.body.classList.remove("has-dock", "has-sheet");
  if (!fromHistory && window.history.state?.sheet) window.history.back();
  if (state.sel != null && !wall.box(state.sel)) {
    state.sel = null;
    wall.select(null);
  }
  if (rerender && wasDocked) update({ animate: true });
  renderHints();
  writeUrl();
}
window.addEventListener("popstate", () => closeDock({ fromHistory: true }));

/** 被拿走之后，选谁：下一个，没有就上一个 */
function neighbour(id) {
  const order = wall.order();
  const index = order.indexOf(id);
  return order[index + 1] ?? order[index - 1] ?? null;
}

/** 和它相近的：同标签的加分最多，同分类、同语言的也加分 */
function related(item, items) {
  const tags = new Set([...(item.utags ?? []), ...(item.ttags ?? [])]);
  const scored = [];
  for (const other of items) {
    if (other.id === item.id) continue;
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

// ---------- 键盘 ----------
function enterWall() {
  const order = wall.order();
  if (!order.length) return;
  wallEl.focus({ preventScroll: true });
  select(state.sel != null && wall.box(state.sel) ? state.sel : order[0]);
}

function move(dx, dy) {
  const order = wall.order();
  if (!order.length) return;
  state.pinned = null;
  const current = state.sel != null ? wall.box(state.sel) : null;
  if (!current) return select(order[0]);
  if (dx) {
    const next = order[order.indexOf(state.sel) + dx];
    if (next != null) select(next);
    return;
  }
  const centre = current.x + current.w / 2;
  let best = null;
  for (const id of order) {
    const box = wall.box(id);
    const distance = (box.y - current.y) * dy;
    if (distance <= 4) continue;
    const cost = distance * 4 + Math.abs(box.x + box.w / 2 - centre);
    if (!best || cost < best.cost) best = { id, cost };
  }
  if (best) select(best.id);
  else if (dy < 0 && !state.dock) {
    // 已经在第一排，再往上就回到输入框
    select(null);
    finder.focus();
  }
}

function openGithub(id) {
  const item = id != null ? byId(id) : null;
  if (item) window.open(item.url, "_blank", "noopener");
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing) return;
  if (document.querySelector(".layer [data-modal]")) return; // 浮层开着时，键盘归浮层
  const target =
    event.target instanceof HTMLElement ? event.target : document.body;
  const inFinder = target === finder.input;
  const mod = event.metaKey || event.ctrlKey;
  const inForm =
    Boolean(target.closest("input, textarea, select, [contenteditable]")) &&
    !inFinder;

  if (mod && event.key === "Enter" && !inForm) {
    event.preventDefault();
    return openGithub(state.sel ?? wall.order()[0]);
  }
  if (event.key === "Escape") {
    if (inForm || inspector.isEditing()) return;
    if (state.dock) {
      event.preventDefault();
      return closeDock();
    }
    if (state.sel != null) {
      event.preventDefault();
      select(null);
      return finder.focus();
    }
    if (state.q || state.brush || state.cat) {
      event.preventDefault();
      clearAll();
      return finder.focus();
    }
    return;
  }
  if (inFinder || mod || event.altKey) return;
  if (inForm || target.closest(".tl-plot, .insp-menu")) return;
  const onControl = Boolean(target.closest("button, a, [role=switch]"));

  switch (event.key) {
    case "ArrowRight":
      event.preventDefault();
      return move(1, 0);
    case "ArrowLeft":
      event.preventDefault();
      return move(-1, 0);
    case "ArrowDown":
      event.preventDefault();
      return move(0, 1);
    case "ArrowUp":
      event.preventDefault();
      return move(0, -1);
    case " ":
    case "Enter":
      if (onControl || state.sel == null) return;
      event.preventDefault();
      return state.dock && event.key === " " ? closeDock() : openDock();
    case "Tab":
    case "Shift":
      return;
    case "/":
      event.preventDefault();
      return finder.focus({ select: true });
    default:
      // 在任何地方直接打字，都是在找（中文输入法的第一下按键也算）
      if (
        event.key.length === 1 ||
        event.key === "Process" ||
        event.keyCode === 229
      )
        finder.focus();
  }
});

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const modKey = isMac ? "⌘" : "Ctrl";
function renderHints() {
  const key = (label) => `<kbd>${label}</kbd>`;
  const narrowed = Boolean(state.q || state.brush || state.cat);
  let html = "";
  if (state.dock)
    html = `<span>${key("←")}${key("→")}换一个</span><span>${key(modKey)}${key("↵")}去 GitHub</span><span>${key("Esc")}收起</span>`;
  else if (state.sel != null)
    html = `<span>${key("←")}${key("↑")}${key("↓")}${key("→")}换一个</span><span>${key("空格")}预览</span><span>${key(modKey)}${key("↵")}去 GitHub</span><span>${key("Esc")}回输入框</span>`;
  else if (
    document.activeElement === finder.input &&
    narrowed &&
    wall.order().length
  )
    html = `<span>${key("↓")}到墙上挑</span><span>${key("↵")}预览第一个</span><span>${key(modKey)}${key("↵")}第一个直接去 GitHub</span>`;
  if (html && hintsEl.dataset.html !== html) {
    hintsEl.dataset.html = html;
    hintsEl.innerHTML = html;
  }
  hintsEl.classList.toggle("is-off", !html);
  // 提示浮在墙上面，会挡住一点内容：停手几秒就自己退下去，再动键盘又出来
  window.clearTimeout(hintsTimer);
  if (html)
    hintsTimer = window.setTimeout(() => hintsEl.classList.add("is-off"), 4200);
}
let hintsTimer = 0;
finder.input.addEventListener("focus", renderHints);
finder.input.addEventListener("blur", () => window.setTimeout(renderHints, 0));

// ---------- 网址：刷新、存书签，条件不丢 ----------
function writeUrl() {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.cat) params.set("cat", state.cat);
  if (state.brush)
    params.set(
      "t",
      `${monthKey(state.brush.from)}-${monthKey(state.brush.to)}`
    );
  if (state.sel != null && state.dock) params.set("open", state.sel);
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
  if (url !== `${window.location.pathname}${window.location.search}`)
    window.history.replaceState(window.history.state, "", url);
}
function readUrl() {
  const params = new URLSearchParams(window.location.search);
  state.q = params.get("q") ?? "";
  // categoryId 是以前首页的写法，别的页面的分类链接和老书签还在用
  const cat = params.get("cat") ?? params.get("categoryId");
  if (cat && db.categoryById.has(cat)) state.cat = cat;
  const t = /^(\d+)-(\d+)$/.exec(params.get("t") ?? "");
  if (t) state.brush = rangeFromMonths(Number(t[1]), Number(t[2]));
  const notices = {
    saved: "保存好了",
    moved: "移好了",
    archived: "已归档",
    reorganized: "重新整理好了",
    exists: "这个项目已经收藏过了，没有再请 AI 整理",
  };
  for (const [key, text] of Object.entries(notices))
    if (params.has(key)) toast(text);
  // 刚才的操作没办成（服务器带着原因回到首页）
  if (db.notice) toast(db.notice, { hold: 8000 });
  const open = Number(params.get("open"));
  return params.has("open") && Number.isFinite(open) ? open : null;
}

// ---------- 窗口大小变了 ----------
new ResizeObserver(() => {
  const width = wallEl.clientWidth;
  if (!width || width === lastWidth) return;
  update({ animate: false });
}).observe(stageEl);
new ResizeObserver(() => timeline.resize()).observe(
  document.getElementById("timeline")
);
overlayQuery.addEventListener("change", () => {
  if (!state.dock) return;
  document.body.classList.toggle("has-dock", !overlayQuery.matches);
  document.body.classList.toggle("has-sheet", overlayQuery.matches);
  update({ animate: false });
});

// ---------- 开场 ----------
const openAtStart = readUrl();
finder.setValue(state.q);
account.mount();
update({ animate: true, stagger: 14 });
document.body.classList.remove("is-booting");

if (openAtStart != null) {
  const item = byId(openAtStart);
  if (item && item.status !== "archived") {
    // 先开预览栏（墙会重排），再把选中的那一块滚到眼前；被条件筛掉的也照样打开
    if (!wall.box(openAtStart)) state.pinned = openAtStart;
    select(openAtStart, { scroll: false });
    openDock();
  } else {
    toast(
      "要打开的这一条不在了，可能已经归档；归档的收藏在头像菜单的「归档」里"
    );
  }
}
// 别的页面顶栏的搜索按钮带着 #search 过来：手机上也直接把输入框交给他
if (window.location.hash === "#search") {
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname + window.location.search
  );
  finder.focus();
} else if (finePointer.matches && openAtStart == null) finder.focus();
renderHints();
