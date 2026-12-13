// 整页的键盘：方向键在墙上走、空格预览、⌘↵ 去 GitHub、Esc 一层层退回来；直接打字就是在找。

import { isEnter } from "./keys.js";

/**
 * @param results  () => 最近一次算出来的结果
 * @param onClear  清空全部条件
 */
export function createKeyboard({
  state,
  library,
  wall,
  wallEl,
  finder,
  inspector,
  dock,
  results,
  onClear,
}) {
  function enterWall() {
    const order = wall.order();
    if (!order.length) return;
    wallEl.focus({ preventScroll: true });
    dock.select(
      state.sel != null && wall.box(state.sel) ? state.sel : order[0]
    );
  }

  function move(dx, dy) {
    const order = wall.order();
    if (!order.length) return;
    state.pinned = null;
    const current = state.sel != null ? wall.box(state.sel) : null;
    if (!current) return dock.select(order[0]);
    if (dx) {
      const next = order[order.indexOf(state.sel) + dx];
      if (next != null) dock.select(next);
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
    if (best) dock.select(best.id);
    else if (dy < 0 && !state.dock) {
      // 已经在第一排，再往上就回到输入框
      dock.select(null);
      finder.focus();
    }
  }

  function openGithub(id) {
    const latest = results();
    const item = id != null ? library.byId(id) : null;
    const url = item?.url ?? (latest?.link?.kind === "repo" && latest.link.url);
    if (url) window.open(url, "_blank", "noopener");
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

    if (mod && isEnter(event) && !inForm) {
      event.preventDefault();
      return openGithub(state.sel ?? wall.order()[0]);
    }
    if (event.key === "Escape") {
      if (inForm || inspector.isEditing()) return;
      if (state.dock) {
        event.preventDefault();
        return dock.close();
      }
      if (state.sel != null) {
        event.preventDefault();
        dock.select(null);
        return finder.focus();
      }
      if (state.q || state.brush || state.cat) {
        event.preventDefault();
        onClear();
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
        return state.dock && event.key === " " ? dock.close() : dock.open();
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

  return { enterWall, move };
}
