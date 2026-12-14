// 首页「找」的总控：保存「现在是什么条件」，条件一变就重新算出墙上该有什么，再通知各个部件去画。
// 各部件互不认识，都只和这里说话。数据是服务器嵌在页面里的，每打一个字都在浏览器里算，不请求服务器；
// 只有「带回来」（sync.js）会和服务器来回，拿到的新样子由 incoming.js 换进数据。

import { readUrl, writeUrl } from "./address.js";
import { createAccount } from "./account.js";
import { api } from "./api.js";
import { createCategories } from "./categories.js";
import { watchBrokenCovers } from "./cover.js";
import { monthKey } from "./data.js";
import { createDock } from "./dock.js";
import { createEmpty } from "./empty.js";
import { createFinder } from "./finder.js";
import { createFirstRun } from "./first-run.js";
import { createHints } from "./hints.js";
import { createIncoming } from "./incoming.js";
import { createInspector } from "./inspector.js";
import { createKeyboard } from "./keyboard.js";
import { isEnter } from "./keys.js";
import { createLibrary } from "./library.js";
import { derive, groupsOf } from "./results.js";
import { pagePad, tiers, tokenPx } from "./sizes.js";
import { createSync } from "./sync.js";
import { parseTimeCue, rangeFromMonths } from "./timecue.js";
import { createTimeline } from "./timeline.js";
import { toast } from "./toast.js";
import { createWall } from "./wall.js";

const raw = JSON.parse(document.getElementById("library-data").textContent);
const library = createLibrary(raw, new Date());
const { db, byId } = library;

const mobileQuery = window.matchMedia("(width < 48rem)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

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

// ---------- 部件 ----------
const wallEl = document.getElementById("wall");
const stageEl = wallEl.parentElement;

watchBrokenCovers();

const wall = createWall(wallEl, {
  tiers,
  onActivate(id, { onCover, doubled }) {
    if (onCover && doubled) return; // 双击的第二下不算，免得刚打开又关上
    // 再点一次正开着的这张封面，就收起
    if (onCover && state.dock && state.sel === id) return dock.close();
    state.pinned = null;
    dock.select(id, { scroll: false });
    dock.open();
  },
  onToggleGroup(key) {
    if (key === "weak")
      set({ weakOpen: !state.weakOpen }, { scroll: false, keepPinned: true });
  },
  onGroupAction(key) {
    if (key === "new") sync.shelve();
  },
  onHover(id) {
    if (!finePointer.matches) return;
    const item = id == null ? null : byId(id);
    timeline.mark(item ? item.month : null);
  },
});

const firstRun = createFirstRun(document.querySelector(".cues"), {
  onStop: () => sync.stop(),
  onContinue: () => sync.resume("banner"),
  onDismiss: () => sync.dismiss(),
});

const incoming = createIncoming({
  library,
  onSwap(oldId, id) {
    if (oldId === id) return wall.refresh(id);
    wall.adopt(oldId, id);
    if (state.sel === oldId) state.sel = id;
    if (state.pinned === oldId) state.pinned = id;
  },
  onProgress: (progress) => firstRun.show(progress),
});

/** 时间轴从哪个月画到哪个月；第一次同步时一开始就按最早的那颗星铺开 */
function monthRange() {
  const months = db.items.map((item) => item.month);
  const since = incoming.progress()?.since;
  if (since) months.push(monthKey(new Date(since)));
  const last = Math.max(monthKey(db.today), ...months);
  // 至少画一年，收藏少的新用户也有一排像样的柱子
  return [Math.min(last - 11, ...months), last];
}
let [firstMonth, lastMonth] = monthRange();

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
    roots: library.roots,
    children: library.children,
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
      keyboard.enterWall();
    } else if (isEnter(event) && !(event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      // 没收藏的网址：回车只把焦点交给按钮，要不要花这一次 AI 由他按
      if (latest?.link && !latest.main.length) return empty.focus();
      const first = wall.order()[0];
      if (first == null) return;
      dock.select(state.sel != null && wall.box(state.sel) ? state.sel : first);
      dock.open();
    }
  },
});

const inspector = createInspector(document.getElementById("inspector"), {
  db,
  onClose: () => dock.close(),
  onStep: (step) => keyboard.move(step, 0),
  onPick(id) {
    state.pinned = wall.box(id) ? null : id;
    dock.select(id);
  },
  onRetry: (item) => sync.retry(item.itemId),
  onContinue: () => sync.resume(),
  onSearch(text) {
    finder.setValue(text);
    dock.close({ rerender: false });
    set({ q: text, brush: null, cat: null, weakOpen: false });
    if (finePointer.matches) finder.focus();
  },
  // 服务器回来的新样子：换进数据，墙和搜索马上用新的
  onChanged(fresh) {
    const item = byId(fresh.id);
    if (!item) return null;
    library.replace(item, fresh);
    wall.refresh(item.id);
    update({ animate: true });
    return item;
  },
  onArchived(item) {
    const next = dock.neighbour(item.id);
    library.archive(item);
    update({ animate: true });
    if (next != null && wall.box(next)) dock.select(next);
    else dock.close();
    toast(`已归档「${item.name}」`, {
      action: "撤销",
      onAction: () =>
        api.restore(item.id).then(
          () => {
            library.restore(item);
            update({ animate: true });
            toast(`已恢复「${item.name}」`);
          },
          (error) => toast(error.message)
        ),
    });
  },
});

const account = createAccount({ db, archivedCount: library.archivedCount });

const libraryEmpty = () => library.pool().items.length === 0;

/** 看一眼发现取消了星标的：服务器已经归档，页面上也拿下来 */
function onArchived(list) {
  let removed = 0;
  for (const { id } of list) {
    const item = byId(id);
    if (!item || item.status === "archived") continue;
    library.archive(item);
    removed += 1;
  }
  if (!removed) return 0;
  update({ animate: true });
  return removed;
}

const sync = createSync({
  button: document.getElementById("sync"),
  initial: raw.sync,
  rids: raw.items.map((item) => item.rid),
  today: db.today,
  aiReady: raw.aiReady,
  quiet: libraryEmpty,
  onState(next) {
    if (incoming.apply(next)) update({ animate: true });
  },
  onArchived,
  onNews() {
    if (libraryEmpty()) update({ animate: false });
  },
});

const dock = createDock({
  state,
  library,
  wall,
  wallEl,
  inspector,
  results: () => latest,
  redraw: (options) => update(options),
  onMove() {
    hints.render();
    writeUrl(state);
  },
});

const empty = createEmpty(document.getElementById("empty"), {
  library,
  news: () => sync.news(),
  firstRun: incoming.progress,
  onWay(way) {
    if (way === "time") clearTime();
    else if (way === "cat") set({ cat: null });
    else if (way === "all") clearAll();
    else if (way === "bring") sync.bring();
    else if (way === "recheck") sync.recheck();
  },
  onReturn: () => update({ animate: false }),
});

const hints = createHints(document.getElementById("hints"), {
  state,
  input: finder.input,
  wall,
});

const keyboard = createKeyboard({
  state,
  library,
  wall,
  wallEl,
  finder,
  inspector,
  dock,
  results: () => latest,
  onClear: () => clearAll(),
});

// ---------- 条件变了 → 重画 ----------
function set(patch, options = {}) {
  Object.assign(state, patch);
  if (!options.keepPinned) state.pinned = null;
  update({ animate: true, scroll: true, ...options });
}

let lastWidth = 0;
let latest = null;
function update({ animate = true, scroll = false, stagger = 6 } = {}) {
  const d = derive(library, state);
  const mobile = mobileQuery.matches;
  const narrowed = Boolean(d.hits || d.time || state.cat);
  const groups = groupsOf(d, {
    narrowed,
    freshRids: incoming.freshRids(),
    weakOpen: state.weakOpen,
    mobile,
  });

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
    if (state.dock) dock.close({ rerender: false });
  }

  [firstMonth, lastMonth] = monthRange();
  timeline.setRange(firstMonth, lastMonth);
  document.body.classList.toggle("is-empty-library", !d.items.length);
  sync.paint();
  const isEmpty = groups.length === 0;
  empty.show(isEmpty);
  wallEl.hidden = isEmpty;
  if (isEmpty) empty.render(d, state);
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
  if (state.dock && state.sel != null) dock.show();
  hints.render();
  writeUrl(state);
}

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

// ---------- 窗口大小变了 ----------
new ResizeObserver(() => {
  const width = wallEl.clientWidth;
  if (!width || width === lastWidth) return;
  update({ animate: false });
}).observe(stageEl);
new ResizeObserver(() => timeline.resize()).observe(
  document.getElementById("timeline")
);

// ---------- 开场 ----------
const openAtStart = readUrl(state, db);
finder.setValue(state.q);
account.mount();
incoming.apply(raw.sync);
update({ animate: true, stagger: 14 });
document.body.classList.remove("is-booting");
sync.start();

if (openAtStart != null) {
  const item = byId(openAtStart);
  if (item && item.status !== "archived") {
    // 先开预览栏（墙会重排），再把选中的那一块滚到眼前；被条件筛掉的也照样打开
    if (!wall.box(openAtStart)) state.pinned = openAtStart;
    dock.select(openAtStart, { scroll: false });
    dock.open();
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
hints.render();
