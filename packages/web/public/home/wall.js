// 封面墙：把排版引擎算出的位置落到页面上，并负责每一块里的内容、封面和进出场动画。
// 每个项目的那一块只创建一次，之后只改位置、大小和文字，所以墙收拢、展开时是同一批块在移动。

import { computeLayout } from "./layout.js";
import { coverHtml } from "./cover.js";
import { highlight, escapeHtml } from "./search.js";
import { dateLabel } from "./data.js";
import { icon } from "./icons.js";
import { faceHtml } from "./people.js";

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** 还没整理好的那一块底下写的状态 */
function stateHtml(item) {
  const mark =
    item.pending === "processing"
      ? `<i class="spinner" aria-hidden="true"></i>`
      : item.pending === "failed"
        ? icon("warning")
        : "";
  return `<span class="tile-state${item.pending === "failed" ? " tile-state--failed" : ""}">${mark}${item.pendingWord}</span>`;
}

/** 最下面那一行：朋友页先写是谁收藏的，再是分类、语言、日期 */
function metaHtml({ by, category, lang, date }) {
  const dot = "<i>·</i>";
  return [
    by && `<span class="tile-friend">${escapeHtml(by[0].name)}</span>`,
    `<span class="tile-cat tone-${category?.color ?? "gray"}"><i class="dot"></i>${escapeHtml(category?.name ?? "未分类")}</span>`,
    lang && `<span>${escapeHtml(lang)}</span>`,
    `<time>${dateLabel(date)}</time>`,
  ]
    .filter(Boolean)
    .join(dot);
}

/** 朋友页：封面角上标着是谁收藏的；我刚收下的换成「已收藏」 */
function cornerHtml(item) {
  if (!item.by) return "";
  const who = item.mine
    ? `<span class="tile-mine">${icon("check")}已收藏</span>`
    : item.by.slice(0, 3).reverse().map(faceHtml).join("");
  return `<span class="tile-by">${who}</span>`;
}

export function createWall(
  root,
  { tiers, onActivate, onToggleGroup, onGroupAction, onHover }
) {
  const tiles = new Map();
  const labelLayer = document.createElement("div");
  labelLayer.className = "wall-labels";
  labelLayer.setAttribute("aria-hidden", "true");
  const headingLayer = document.createElement("div");
  headingLayer.className = "wall-headings";
  root.append(labelLayer, headingLayer);

  let layout = {
    boxes: new Map(),
    labels: [],
    headings: [],
    order: [],
    height: 0,
  };
  let view = null;

  function ensure(item) {
    let entry = tiles.get(item.id);
    if (entry) {
      entry.item = item;
      return entry;
    }
    const el = document.createElement("article");
    el.className = "tile";
    el.id = `tile-${item.id}`;
    el.dataset.id = item.id;
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", "false");
    el.hidden = true;
    el.innerHTML = `<div class="tile-in"><div class="tile-cover"></div><div class="tile-body"><h3 class="tile-name"></h3><p class="tile-one"></p><p class="tile-more"></p><p class="tile-hit"></p><p class="tile-meta"></p><div class="tile-actions"><a class="btn btn--primary" data-act="github" target="_blank" rel="noopener">${icon("github")}<span>打开 GitHub</span><kbd>⌘↵</kbd></a><button class="btn" type="button" data-act="open"><span>看详情</span><kbd>空格</kbd></button></div></div></div>`;
    entry = {
      el,
      item,
      hidden: true,
      sig: "",
      coverSig: "",
      cover: el.querySelector(".tile-cover"),
      name: el.querySelector(".tile-name"),
      one: el.querySelector(".tile-one"),
      more: el.querySelector(".tile-more"),
      hit: el.querySelector(".tile-hit"),
      meta: el.querySelector(".tile-meta"),
      github: el.querySelector('[data-act="github"]'),
    };
    tiles.set(item.id, entry);
    root.append(el);
    return entry;
  }

  function renderCover(entry) {
    const { item } = entry;
    const sig = `${item.cover ?? ""}|${item.category?.color}|${item.category?.icon}|${item.name}|${item.mine ?? ""}`;
    if (entry.coverSig === sig) return;
    entry.coverSig = sig;
    entry.cover.innerHTML = `${coverHtml(item)}${cornerHtml(item)}`;
  }

  function renderText(entry, box, hit) {
    const { item } = entry;
    const pieces = hit?.pieces ?? null;
    const sig = `${box.tier}|${pieces?.join(",") ?? ""}|${hit?.snippet?.text ?? ""}|${item.cat}|${item.one}|${item.version ?? 0}`;
    if (entry.sig === sig) return;
    entry.sig = sig;
    const el = entry.el;
    el.className = `tile tile--${box.tier}${el.classList.contains("is-selected") ? " is-selected" : ""}${el.classList.contains("is-dim") ? " is-dim" : ""}`;
    entry.name.innerHTML = highlight(item.name, pieces);
    entry.one.innerHTML = highlight(item.one, pieces);
    entry.more.innerHTML = highlight(item.sum, pieces);
    const snippet = hit?.snippet;
    el.classList.toggle("has-hit", Boolean(snippet));
    entry.hit.innerHTML = snippet
      ? `${snippet.label ? `<b>${escapeHtml(snippet.label)}</b>` : ""}${highlight(snippet.text, pieces)}`
      : "";
    el.classList.toggle("is-pending", Boolean(item.pending));
    // 还没整理好的没有分类和日期，那一行写现在到哪了
    entry.meta.innerHTML = item.pending ? stateHtml(item) : metaHtml(item);
    entry.github.href = item.url;
    const by = item.by
      ? `，${item.by.map(({ name }) => name).join("、")}收藏的`
      : "";
    el.setAttribute("aria-label", `${item.name}：${item.one}${by}`);
  }

  function place(el, box) {
    el.style.transform = `translate3d(${box.x}px, ${box.y}px, 0)`;
    el.style.width = `${box.w}px`;
    el.style.height = `${box.h}px`;
    el.style.setProperty("--cover-w", `${box.coverW}px`);
    el.style.setProperty("--one-lines", box.lines ?? 2);
  }

  function leave(entry) {
    if (!entry || entry.hidden) return;
    entry.hidden = true;
    const { el } = entry;
    el.classList.add("is-leaving");
    el.classList.remove("is-selected");
    const done = () => {
      if (!entry.hidden) return;
      el.hidden = true;
      el.classList.remove("is-leaving");
    };
    if (reduceMotion.matches) done();
    else window.setTimeout(done, 200);
  }

  function renderLabels(labels, fresh) {
    labelLayer.replaceChildren(
      ...labels.map((label) => {
        const span = document.createElement("span");
        span.className = `wall-label${label.strong ? " is-year" : ""}`;
        span.textContent = label.text;
        span.style.transform = `translate3d(${label.x}px, ${label.y}px, 0)`;
        return span;
      })
    );
    labelLayer.classList.toggle("is-fresh", fresh);
  }

  function renderHeadings(headings) {
    headingLayer.replaceChildren(
      ...headings.map((heading) => {
        // 能折叠的整行都能点；带按钮的只有按钮能点，免得顺手一碰就收走了
        const el = document.createElement(
          heading.collapsible ? "button" : "div"
        );
        el.className = `wall-heading${heading.collapsed ? " is-collapsed" : ""}`;
        if (heading.collapsible) {
          el.type = "button";
          el.dataset.key = heading.key;
          el.setAttribute("aria-expanded", String(!heading.collapsed));
        }
        el.innerHTML = `<b>${escapeHtml(heading.text)}</b>${heading.note ? `<span>${escapeHtml(heading.note)}</span>` : ""}${heading.collapsible ? icon("chevronDown") : ""}<i class="wall-heading-line"></i>${heading.action ? `<button class="wall-heading-act" type="button" data-group-act="${heading.key}">${escapeHtml(heading.action)}</button>` : ""}`;
        el.style.transform = `translate3d(0, ${heading.y}px, 0)`;
        return el;
      })
    );
  }

  /**
   * @param next { groups, hits, pad, mobile }
   * @param options.animate 这次变化要不要动
   * @param options.stagger 新出现的块依次进场的间隔（毫秒）
   */
  function render(next, { animate = true, stagger = 0 } = {}) {
    view = next;
    const width = root.clientWidth;
    const prev = layout;
    layout = computeLayout({
      width,
      pad: next.pad,
      mobile: next.mobile,
      groups: next.groups,
      tiers,
    });
    const rect = root.getBoundingClientRect();
    const bandTop = -rect.top - 240;
    const bandBottom = -rect.top + window.innerHeight + 240;
    const inBand = (box) =>
      Boolean(box) && box.y + box.h > bandTop && box.y < bandBottom;
    const moving = animate && !reduceMotion.matches;
    const settle = [];
    const entering = [];

    for (const group of next.groups) {
      if (group.collapsed) continue;
      for (const item of group.items) {
        const box = layout.boxes.get(item.id);
        const entry = ensure(item);
        const was = prev.boxes.get(item.id);
        renderText(entry, box, next.hits?.get(item.id));
        renderCover(entry);
        const { el } = entry;
        if (entry.hidden || !was || !moving || !inBand(was)) {
          // 原来不在眼前的块不「飞」过来：要去的地方在眼前就原地淡入，否则直接就位。
          // 这样收拢时只有眼前这些块在移动，不会满屏乱窜。
          entry.hidden = false;
          el.hidden = false;
          el.classList.remove("is-leaving");
          el.classList.add("no-anim");
          if (moving && inBand(box)) {
            el.classList.add("is-entering");
            entering.push(el);
          } else settle.push(el);
        }
        place(el, box);
      }
    }
    for (const id of prev.boxes.keys())
      if (!layout.boxes.has(id)) leave(tiles.get(id));

    root.style.height = `${layout.height}px`;
    renderLabels(layout.labels, moving);
    renderHeadings(layout.headings);

    // 先让「不动的」就位，再放开动画
    void root.offsetHeight;
    for (const el of settle) el.classList.remove("no-anim");
    entering.forEach((el, index) => {
      el.style.setProperty("--delay", `${Math.min(index * stagger, 360)}ms`);
      el.classList.remove("no-anim", "is-entering");
    });
    return layout;
  }

  root.addEventListener("click", (event) => {
    const groupAct = event.target.closest("[data-group-act]");
    if (groupAct) return onGroupAction(groupAct.dataset.groupAct);
    const heading = event.target.closest("button.wall-heading");
    if (heading) return onToggleGroup(heading.dataset.key);
    const tile = event.target.closest(".tile");
    if (!tile) return;
    const act = event.target.closest("[data-act]");
    if (act?.dataset.act === "github") return;
    onActivate(Number(tile.dataset.id), {
      onCover: !act,
      doubled: event.detail > 1,
    });
  });
  root.addEventListener("pointerover", (event) => {
    const tile = event.target.closest(".tile");
    onHover?.(tile ? Number(tile.dataset.id) : null);
  });
  root.addEventListener("pointerleave", () => onHover?.(null));

  return {
    render,
    /** 鼠标停在某个分类上：先把别的类压暗，让人看到这一类都在哪 */
    peek(rootId) {
      for (const entry of tiles.values())
        entry.el.classList.toggle(
          "is-dim",
          rootId != null && entry.item.root !== rootId
        );
    },
    select(id) {
      for (const entry of tiles.values()) {
        const on = entry.item.id === id;
        entry.el.classList.toggle("is-selected", on);
        entry.el.setAttribute("aria-selected", String(on));
      }
      if (id == null) root.removeAttribute("aria-activedescendant");
      else root.setAttribute("aria-activedescendant", `tile-${id}`);
    },
    /** 一条收藏的内容变了（改简介、换封面、移分类）：下次画的时候重画它 */
    refresh(id) {
      const entry = tiles.get(id);
      if (!entry) return;
      entry.sig = "";
      entry.coverSig = "";
      const box = layout.boxes.get(id);
      if (!box || !view) return;
      renderText(entry, box, view.hits?.get(id));
      renderCover(entry);
    },
    /** 占位的那一块整理好了、换成正式编号：还是同一块，原地换内容 */
    adopt(from, to) {
      const entry = tiles.get(from);
      if (!entry || tiles.has(to)) return;
      tiles.delete(from);
      tiles.set(to, entry);
      entry.el.id = `tile-${to}`;
      entry.el.dataset.id = to;
      entry.sig = "";
      entry.coverSig = "";
      const box = layout.boxes.get(from);
      if (!box) return;
      layout.boxes.delete(from);
      layout.boxes.set(to, box);
      layout.order = layout.order.map((id) => (id === from ? to : id));
    },
    box: (id) => layout.boxes.get(id),
    order: () => layout.order,
  };
}
