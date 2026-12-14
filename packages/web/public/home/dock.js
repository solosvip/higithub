// 选中墙上的一块，和开着收着的预览栏。宽屏停在右边、墙让出位置；窄屏升起来盖住整页。

import { watchOutside } from "./outside.js";
import { related } from "./related.js";
import { tokenPx } from "./sizes.js";

const overlayQuery = window.matchMedia("(width < 56.25rem)");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * @param state    现在的条件：选中了谁（sel）、预览开没开（dock）、额外留着谁（pinned）
 * @param results  () => 最近一次算出来的结果
 * @param redraw   整页重画一遍
 * @param onMove   选中的、开着的变了
 */
export function createDock({
  state,
  library,
  wall,
  wallEl,
  inspector,
  results,
  redraw,
  onMove,
}) {
  function select(id, { scroll = true } = {}) {
    state.sel = id;
    wall.select(id);
    if (id != null && scroll) reveal(id);
    if (state.dock && id != null) show();
    onMove();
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
      delta = Math.min(
        top - headroom,
        bottom - (window.innerHeight - footroom)
      );
    if (delta)
      window.scrollBy({
        top: delta,
        behavior: reduceMotion.matches ? "auto" : "smooth",
      });
  }

  function show() {
    const item = library.byId(state.sel);
    const latest = results();
    if (!item || !latest) return;
    const order = wall.order();
    inspector.show(item, {
      // 贴网址对上的不算「搜索命中」
      hit: latest.link ? null : (latest.hits?.get(item.id) ?? null),
      index: order.indexOf(item.id),
      total: order.length,
      related: related(item, latest.items),
    });
  }

  function open() {
    if (state.sel == null) return;
    const wasOpen = state.dock;
    const overlay = overlayQuery.matches;
    state.dock = true;
    document.body.classList.toggle("has-dock", !overlay);
    document.body.classList.toggle("has-sheet", overlay);
    if (!wasOpen && !overlay) redraw({ animate: true });
    else show();
    if (!wasOpen) {
      // 窄屏上预览盖住整页：手机的「返回」应该是收起它，而不是离开网站
      if (overlay)
        window.history.pushState({ sheet: true }, "", window.location.href);
      window.requestAnimationFrame(
        () => state.sel != null && !overlay && reveal(state.sel)
      );
    }
    onMove();
  }

  function close({ rerender = true, fromHistory = false } = {}) {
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
    if (rerender && wasDocked) redraw({ animate: true });
    onMove();
  }
  window.addEventListener("popstate", () => close({ fromHistory: true }));
  watchOutside(inspector.root, {
    isOpen: () => state.dock && !overlayQuery.matches,
    onBlank: () => inspector.dismiss(),
  });

  /** 被拿走之后，选谁：下一个，没有就上一个 */
  function neighbour(id) {
    const order = wall.order();
    const index = order.indexOf(id);
    return order[index + 1] ?? order[index - 1] ?? null;
  }
  overlayQuery.addEventListener("change", () => {
    if (!state.dock) return;
    document.body.classList.toggle("has-dock", !overlayQuery.matches);
    document.body.classList.toggle("has-sheet", overlayQuery.matches);
    redraw({ animate: false });
  });

  return { select, show, open, close, neighbour };
}
