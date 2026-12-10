// 时间轴：把「每个月点了多少星」画成一排柱子（没有点星时间的按收藏时间算）。可以点一个月，也可以按住拖一段，墙就只留那一段。
// 有搜索词或选了分类时，柱子里亮起来的部分是「对得上的」，一眼看出它们是哪段时间点的。

import { monthFromKey } from "./data.js";

/**
 * @param sizes { barMax, barMin }：柱子最高、最矮多少像素，来自设计令牌（components.timeline.*）
 */
export function createTimeline(
  root,
  { firstMonth, lastMonth, sizes, onSelect, onPreview }
) {
  let count = lastMonth - firstMonth + 1;
  root.innerHTML = `<div class="tl-plot" role="slider" tabindex="0" aria-label="按点星时间筛选" aria-valuemin="0"><div class="tl-cols"></div><div class="tl-sel" hidden></div><div class="tl-tip" hidden></div></div><div class="tl-axis" aria-hidden="true"></div>`;
  const plot = root.querySelector(".tl-plot");
  const colsEl = root.querySelector(".tl-cols");
  const sel = root.querySelector(".tl-sel");
  const tip = root.querySelector(".tl-tip");
  const axis = root.querySelector(".tl-axis");

  const cols = [];
  /** 一个月一根柱子；带回来更早的星标时月份会变多 */
  function build() {
    count = lastMonth - firstMonth + 1;
    plot.setAttribute("aria-valuemax", String(count - 1));
    while (cols.length < count) {
      const col = document.createElement("div");
      col.className = "tl-col";
      col.innerHTML =
        '<i class="tl-bar tl-bar--all"></i><i class="tl-bar tl-bar--hit"></i>';
      colsEl.append(col);
      cols.push({ el: col, all: col.firstChild, hit: col.lastChild });
    }
    while (cols.length > count) cols.pop().el.remove();
  }

  // 每根柱子的左边位置和宽度。第一根贴齐左边、最后一根贴齐右边，和墙、输入框的两边对齐；
  // 除不尽剩下的几个像素摊进柱子之间的空隙里。
  let geometry = { xs: [], bar: 0, gap: 0 };
  let data = { totals: new Map(), hits: null, selection: null, mark: null };
  let max = 1;

  function measure() {
    const width = plot.clientWidth;
    const pitch = width / count;
    const gap = pitch >= 22 ? 6 : pitch >= 12 ? 4 : pitch >= 8 ? 2 : 1;
    const bar = Math.max(2, Math.floor((width - (count - 1) * gap) / count));
    const spare = Math.max(0, width - count * bar - (count - 1) * gap);
    const xs = [];
    for (let i = 0, x = 0; i < count; i += 1) {
      xs.push(x);
      x +=
        bar +
        gap +
        Math.floor(spare / (count - 1)) +
        (i < spare % (count - 1) ? 1 : 0);
    }
    geometry = { xs, bar, gap };
    cols.forEach((col, index) => {
      col.el.style.transform = `translate3d(${xs[index]}px,0,0)`;
      col.el.style.width = `${bar}px`;
    });
    // 年份刻度：每年 1 月一个；最左边不是 1 月时，离下一个 1 月够远才标
    const years = [];
    for (let i = 0; i < count; i += 1) {
      const month = monthFromKey(firstMonth + i);
      const isJanuary = month.getMonth() === 0;
      const isFirst =
        i === 0 &&
        12 - month.getMonth() >= 3 &&
        pitch * (12 - month.getMonth()) > 44;
      if (!isJanuary && !isFirst) continue;
      const label = document.createElement("span");
      label.className = "tl-year";
      label.textContent = String(month.getFullYear());
      label.style.transform = `translate3d(${xs[i]}px, 0, 0)`;
      years.push(label);
    }
    axis.replaceChildren(...years);
  }

  const barHeight = (n) =>
    n > 0
      ? Math.max(sizes.barMin, Math.round(Math.sqrt(n / max) * sizes.barMax))
      : 0;

  function paint() {
    const { totals, hits, selection, mark } = data;
    max = Math.max(1, ...totals.values());
    root.classList.toggle("is-filtered", Boolean(hits));
    cols.forEach((col, index) => {
      const key = firstMonth + index;
      const total = totals.get(key) ?? 0;
      const hit = hits ? (hits.get(key) ?? 0) : 0;
      col.all.style.height = `${barHeight(total)}px`;
      col.hit.style.height = `${hits ? barHeight(hit) : 0}px`;
      col.el.classList.toggle("is-empty", total === 0);
      col.el.classList.toggle(
        "is-out",
        Boolean(selection) && (key < selection[0] || key > selection[1])
      );
      col.el.classList.toggle("is-mark", mark === key);
    });
    if (selection) {
      const a = Math.max(0, selection[0] - firstMonth);
      const b = Math.min(count - 1, selection[1] - firstMonth);
      sel.hidden = false;
      // 选框左右各比柱子多出 4 像素；到了最边上就贴边，不伸到版心外面
      const from = Math.max(0, geometry.xs[a] - 4);
      const to = Math.min(plot.clientWidth, geometry.xs[b] + geometry.bar + 4);
      sel.style.transform = `translate3d(${from}px,0,0)`;
      sel.style.width = `${to - from}px`;
      plot.setAttribute(
        "aria-valuetext",
        `${monthText(selection[0])} 到 ${monthText(selection[1])}`
      );
    } else {
      sel.hidden = true;
      plot.setAttribute("aria-valuetext", "全部时间");
    }
  }

  const monthText = (key) => {
    const month = monthFromKey(key);
    return `${month.getFullYear()} 年 ${month.getMonth() + 1} 月`;
  };

  function showTip(index) {
    if (index == null) {
      tip.hidden = true;
      cols.forEach((col) => col.el.classList.remove("is-hover"));
      return;
    }
    const key = firstMonth + index;
    const total = data.totals.get(key) ?? 0;
    const hit = data.hits ? (data.hits.get(key) ?? 0) : null;
    tip.innerHTML = `<b>${monthText(key)}</b><span>${hit == null ? `${total} 个` : `对上 ${hit} 个 · 共 ${total} 个`}</span>`;
    tip.hidden = false;
    const center = geometry.xs[index] + geometry.bar / 2;
    const half = tip.offsetWidth / 2;
    const x = Math.round(
      Math.max(half, Math.min(plot.clientWidth - half, center)) - half
    );
    tip.style.transform = `translate3d(${x}px,0,0)`;
    cols.forEach((col, i) => col.el.classList.toggle("is-hover", i === index));
  }

  // 鼠标落在哪根柱子上：柱子之间的空隙归离得近的那一根
  const indexAt = (clientX) => {
    const x = clientX - plot.getBoundingClientRect().left;
    const { xs, bar } = geometry;
    let best = 0;
    for (let i = 1; i < count; i += 1)
      if (Math.abs(xs[i] + bar / 2 - x) < Math.abs(xs[best] + bar / 2 - x))
        best = i;
    return best;
  };

  // 点一下选一个月；按住拖是一段；再点一次已经选中的那个月是取消
  let drag = null;
  plot.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const index = indexAt(event.clientX);
    drag = { start: index, moved: false, last: index, id: event.pointerId };
    plot.setPointerCapture(event.pointerId);
    plot.classList.add("is-dragging");
    event.preventDefault();
  });
  plot.addEventListener("pointermove", (event) => {
    const index = indexAt(event.clientX);
    if (!drag) return showTip(index);
    showTip(index);
    if (index === drag.last) return;
    drag.last = index;
    drag.moved = true;
    onPreview([
      firstMonth + Math.min(drag.start, index),
      firstMonth + Math.max(drag.start, index),
    ]);
  });
  const finish = (event) => {
    if (!drag) return;
    const { start, last, moved } = drag;
    drag = null;
    plot.classList.remove("is-dragging");
    if (event.type === "pointercancel") return;
    const key = firstMonth + start;
    const current = data.selection;
    if (!moved && current && current[0] === key && current[1] === key)
      onSelect(null);
    else
      onSelect([
        firstMonth + Math.min(start, last),
        firstMonth + Math.max(start, last),
      ]);
  };
  plot.addEventListener("pointerup", finish);
  plot.addEventListener("pointercancel", finish);
  plot.addEventListener("pointerleave", () => !drag && showTip(null));

  // 键盘：左右键移动选中的月份，按住 Shift 是加长，Esc 取消
  plot.addEventListener("keydown", (event) => {
    const current = data.selection;
    if (event.key === "Escape" && current) {
      event.stopPropagation();
      return onSelect(null);
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowLeft" ? -1 : 1;
    if (!current) return onSelect([lastMonth, lastMonth]);
    const clamp = (key) => Math.max(firstMonth, Math.min(lastMonth, key));
    if (event.shiftKey)
      onSelect(
        step < 0
          ? [clamp(current[0] - 1), current[1]]
          : [current[0], clamp(current[1] + 1)]
      );
    else onSelect([clamp(current[0] + step), clamp(current[0] + step)]);
  });

  build();
  measure();
  return {
    setRange(first, last) {
      if (first === firstMonth && last === lastMonth) return;
      firstMonth = first;
      lastMonth = last;
      build();
      measure();
      paint();
    },
    update(next) {
      data = { ...data, ...next };
      paint();
    },
    resize() {
      measure();
      paint();
    },
    /** 鼠标停在墙上的某一块时，在时间轴上点亮它所在的那个月 */
    mark(key) {
      if (data.mark === key) return;
      data.mark = key;
      cols.forEach((col, index) =>
        col.el.classList.toggle("is-mark", key === firstMonth + index)
      );
    },
  };
}
