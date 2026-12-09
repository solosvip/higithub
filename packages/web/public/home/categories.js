// 分类条：一排一级分类，带图标和数量。点一下只看这一类；鼠标停上去先「预看」——墙上别的类暂时压暗。
// 选中的一级分类下面有子分类时，第二行列出它的子分类。
// 数量跟着当前的搜索词和时间变，一眼看出对得上的都在哪几类。

import { categoryIcon, icon } from "./icons.js";
import { escapeHtml } from "./search.js";

const PEEK_DELAY = 110;

/**
 * @param roots    一级分类，已按在用项目数从多到少排好
 * @param children 一级分类 id → 它的子分类（按设置里的顺序）
 */
export function createCategories(
  root,
  subRoot,
  { roots, children, onSelect, onPeek }
) {
  const scroll = document.createElement("div");
  scroll.className = "cats-scroll";
  scroll.innerHTML =
    `<button class="cat is-on" type="button" data-id="" aria-pressed="true">${icon("all")}<span>全部</span><span class="cat-n"></span></button>` +
    roots
      .map(
        (cat) =>
          `<button class="cat tone-${escapeHtml(cat.color)}" type="button" data-id="${escapeHtml(cat.id)}" aria-pressed="false">${categoryIcon(cat)}<span>${escapeHtml(cat.name)}</span><span class="cat-n"></span></button>`
      )
      .join("");
  // 一行放不下时，两头各有一个小箭头；能往哪边滚，哪边才淡出
  const arrow = (dir) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `cats-more cats-more--${dir}`;
    button.tabIndex = -1;
    button.setAttribute("aria-hidden", "true");
    button.innerHTML = icon(dir === "left" ? "chevronLeft" : "chevronRight");
    button.addEventListener("click", () =>
      scroll.scrollBy({
        left: (dir === "left" ? -1 : 1) * Math.round(scroll.clientWidth * 0.6),
        behavior: "smooth",
      })
    );
    return button;
  };
  root.replaceChildren(scroll, arrow("left"), arrow("right"));
  const edges = () => {
    root.classList.toggle("can-left", scroll.scrollLeft > 2);
    root.classList.toggle(
      "can-right",
      scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 2
    );
  };
  scroll.addEventListener("scroll", edges, { passive: true });
  new ResizeObserver(edges).observe(scroll);
  const buttons = [...scroll.querySelectorAll(".cat")];
  const rootOf = new Map();
  for (const cat of roots) {
    rootOf.set(cat.id, cat.id);
    for (const child of children.get(cat.id) ?? [])
      rootOf.set(child.id, cat.id);
  }
  let selected = null;
  let subFor = null;

  scroll.addEventListener("click", (event) => {
    const button = event.target.closest(".cat");
    if (!button) return;
    const id = button.dataset.id || null;
    // 再点一次已经选中的一级分类是取消；选着它的子分类时点它，回到整个一级分类
    onSelect(id === selected ? null : id);
  });
  subRoot.addEventListener("click", (event) => {
    const button = event.target.closest(".cat");
    if (!button) return;
    const id = button.dataset.id;
    onSelect(id === selected ? (rootOf.get(id) ?? null) : id);
  });

  // 预看只给有鼠标的设备
  if (window.matchMedia("(hover: hover)").matches) {
    let timer = 0;
    scroll.addEventListener("pointerover", (event) => {
      const button = event.target.closest(".cat");
      window.clearTimeout(timer);
      if (!button || !button.dataset.id || button.classList.contains("is-zero"))
        return onPeek(null);
      timer = window.setTimeout(() => onPeek(button.dataset.id), PEEK_DELAY);
    });
    scroll.addEventListener("pointerleave", () => {
      window.clearTimeout(timer);
      onPeek(null);
    });
  }

  function renderSub(rootId, counts) {
    const list = rootId ? (children.get(rootId) ?? []) : [];
    subRoot.hidden = list.length === 0;
    if (!list.length) {
      subFor = null;
      subRoot.replaceChildren();
      return;
    }
    if (subFor !== rootId) {
      subFor = rootId;
      subRoot.innerHTML = `<div class="cats-scroll">${list
        .map(
          (cat) =>
            `<button class="cat tone-${escapeHtml(cat.color)}" type="button" data-id="${escapeHtml(cat.id)}" aria-pressed="false">${categoryIcon(cat)}<span>${escapeHtml(cat.name)}</span><span class="cat-n"></span></button>`
        )
        .join("")}</div>`;
    }
    for (const button of subRoot.querySelectorAll(".cat")) {
      const id = button.dataset.id;
      const n = counts.get(id) ?? 0;
      const on = id === selected;
      button.lastElementChild.textContent = n;
      button.classList.toggle("is-on", on);
      button.classList.toggle("is-zero", n === 0);
      button.setAttribute("aria-pressed", String(on));
    }
  }

  return {
    /**
     * counts：分类 id → 数量（一级分类的数字含子分类）；
     * counts 里另有 `all:分类 id` 表示这一类在整个收藏里有没有项目，没有的不占地方。
     * total：「全部」的数量
     */
    update({ counts, total, selected: next }) {
      selected = next ?? null;
      const activeRoot = selected ? (rootOf.get(selected) ?? null) : null;
      for (const button of buttons) {
        const id = button.dataset.id || null;
        const n = id ? (counts.get(id) ?? 0) : total;
        const on = id === activeRoot;
        button.lastElementChild.textContent = n;
        button.classList.toggle("is-on", on);
        button.classList.toggle("is-zero", n === 0);
        button.setAttribute("aria-pressed", String(on));
        button.hidden =
          Boolean(id) && n === 0 && !on && (counts.get(`all:${id}`) ?? 0) === 0;
      }
      renderSub(activeRoot, counts);
      edges();
      const active = buttons.find((button) =>
        button.classList.contains("is-on")
      );
      if (
        active &&
        (active.offsetLeft < scroll.scrollLeft ||
          active.offsetLeft + active.offsetWidth >
            scroll.scrollLeft + scroll.clientWidth)
      ) {
        scroll.scrollTo({ left: active.offsetLeft - 40, behavior: "smooth" });
      }
    },
  };
}
