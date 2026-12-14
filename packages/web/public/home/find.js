// 「找」的总控，首页和朋友页共用：保存「现在是什么条件」，条件一变就重新算出墙上该有什么，再通知各个部件去画。
// 各部件互不认识，都只和这里说话。数据是服务器嵌在页面里的，每打一个字都在浏览器里算，不请求服务器；
// 只有填了向量接口的，停下来不打字时才去问一次「意思相近的」（similar.js）。
// 两页不一样的地方（首页的同步和归档、朋友页的那一排朋友）由 main.js、friends.js 从 page 里接进来。

import { readUrl, writeUrl } from "./address.js";
import { createAccount } from "./account.js";
import { createCategories } from "./categories.js";
import { watchBrokenCovers } from "./cover.js";
import { monthKey } from "./data.js";
import { createDock } from "./dock.js";
import { createEmpty } from "./empty.js";
import { createFinder } from "./finder.js";
import { createHints } from "./hints.js";
import { createInspector } from "./inspector.js";
import { createKeyboard } from "./keyboard.js";
import { isEnter } from "./keys.js";
import { derive, groupsOf } from "./results.js";
import { createSimilar } from "./similar.js";
import { pagePad, tiers, tokenPx } from "./sizes.js";
import { parseTimeCue, rangeFromMonths } from "./timecue.js";
import { createTimeline } from "./timeline.js";
import { toast } from "./toast.js";
import { createWall } from "./wall.js";

const mobileQuery = window.matchMedia("(width < 48rem)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

const noFresh = new Set();

/**
 * @param library 手上的全部收藏（library.js）
 * @param page    这一页自己的事：
 *   emptyWords   墙空着时说什么：{ link(link, state), none(state) }
 *   inspector    预览栏里这一页才有的操作（见 inspector.js）
 *   freshRids    () => 刚带回来的那几个，单独摆在最上面
 *   since        () => 时间轴最早要画到哪一天
 *   similar      { enabled, where }：要不要找意思相近的、在谁的收藏里找
 *   onGroupAction 点了哪一堆标题右边的按钮
 *   onWay        空着时点了这一页自己的哪条出路
 *   onState      条件变了、还没开始算的时候（朋友页在这里定好看谁的）
 *   onPaint      每次重画时顺带画这一页自己的部件
 *   onStart      网址里的条件读好了、还没画第一屏的时候
 */
export function createFind(library, page) {
  const { db, byId } = library;

  /** 现在的条件 */
  const state = {
    q: "",
    brush: null, // 在时间轴上拖出来的范围
    cat: null, // 一级分类或子分类的 id
    friend: null, // 朋友页：只看哪一位的（登录名）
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
      if (key === "similar")
        window.location.assign("/settings?open=if:vector#/interfaces");
      else page.onGroupAction?.(key);
    },
    onHover(id) {
      if (!finePointer.matches) return;
      const item = id == null ? null : byId(id);
      timeline.mark(item ? item.month : null);
    },
  });

  /** 时间轴从哪个月画到哪个月；第一次同步时一开始就按最早的那颗星铺开 */
  function monthRange() {
    const months = db.items.map((item) => item.month);
    const since = page.since?.();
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
        dock.select(
          state.sel != null && wall.box(state.sel) ? state.sel : first
        );
        dock.open();
      }
    },
  });

  const inspector = createInspector(document.getElementById("inspector"), {
    db,
    ...page.inspector,
    onClose: () => dock.close(),
    onStep: (step) => keyboard.move(step, 0),
    onPick(id) {
      state.pinned = wall.box(id) ? null : id;
      dock.select(id);
    },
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
    words: page.emptyWords,
    onWay(way) {
      if (way === "time") clearTime();
      else if (way === "cat") set({ cat: null });
      else if (way === "all") clearAll();
      else page.onWay?.(way);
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

  const similar = createSimilar({
    ...page.similar,
    onChange: () => update({ animate: true }),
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
    page.onState?.(state);
    const d = derive(library, state);
    const mobile = mobileQuery.matches;
    const narrowed = Boolean(d.hits || d.time || state.cat);
    const near = similar.look(d.hits && !d.link ? d.rest : "");
    const groups = groupsOf(d, {
      narrowed,
      freshRids: page.freshRids?.() ?? noFresh,
      weakOpen: state.weakOpen,
      mobile,
      similar: near,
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
    if (
      state.sel != null &&
      !wall.box(state.sel) &&
      state.pinned !== state.sel
    ) {
      state.sel = null;
      wall.select(null);
      if (state.dock) dock.close({ rerender: false });
    }

    [firstMonth, lastMonth] = monthRange();
    timeline.setRange(firstMonth, lastMonth);
    document.body.classList.toggle("is-empty-library", !d.items.length);
    page.onPaint?.(state);
    const isEmpty = groups.length === 0;
    empty.show(isEmpty);
    wallEl.hidden = isEmpty;
    if (isEmpty)
      empty.render(d, state, { similarFailed: near.phase === "failed" });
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
  /** 照网址里的条件摆好第一屏；missing 是网址要打开的那一条不在时说的话 */
  function start({ missing }) {
    const openAtStart = readUrl(state, db);
    finder.setValue(state.q);
    createAccount({ db, archivedCount: library.archivedCount }).mount();
    page.onStart?.();
    update({ animate: true, stagger: 14 });
    document.body.classList.remove("is-booting");

    if (openAtStart != null) {
      const item = byId(openAtStart);
      if (item && item.status !== "archived") {
        // 先开预览栏（墙会重排），再把选中的那一块滚到眼前；被条件筛掉的也照样打开
        if (!wall.box(openAtStart)) state.pinned = openAtStart;
        dock.select(openAtStart, { scroll: false });
        dock.open();
      } else toast(missing);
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
  }

  return { state, wall, dock, set, update, start };
}
