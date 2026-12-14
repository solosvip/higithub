// 改一样东西时打开的那一块。同一份内容，三种摆法：
//   dock   「一次一块」宽屏：停在右边，清单让出位置（和首页的预览栏同一个手势）
//   sheet  「一次一块」窄屏：从下面升起来盖住整页
//   inline 「一页到底」：就地在那一行下面展开
// 里面的东西改了就存，不用找保存按钮；右上角那句话告诉你存没存。

import { icon } from "./icons.js";
import { hasOpenLayer, narrow, toast } from "./kit.js";
import { watchOutside } from "../home/outside.js";

export function createEditor({ layout }) {
  const dock = document.getElementById("dock");
  let current = null;
  let stateTimer = 0;

  const mode = () =>
    layout === "scroll" ? "inline" : narrow() ? "sheet" : "dock";

  const topHtml = (opts, inline) =>
    `<div class="${inline ? "inline-top" : "dock-top"}">
      <div class="dock-nav">${
        opts.onPrev
          ? `<button class="icon-btn" type="button" data-ed="prev" aria-label="上一个"${opts.onPrev === "off" ? " disabled" : ""}>${icon("chevronLeft")}</button><button class="icon-btn" type="button" data-ed="next" aria-label="下一个"${opts.onNext === "off" ? " disabled" : ""}>${icon("chevronRight")}</button>`
          : ""
      }${opts.pos ? `<span class="dock-pos">${opts.pos}</span>` : ""}${inline && opts.label ? `<span class="inline-label">${opts.label}</span>` : ""}</div>
      <span class="dock-state" data-ed-state aria-live="polite">${opts.stateText ?? "改了就存"}</span>
      <button class="icon-btn" type="button" data-ed="close" aria-label="收起">${icon("close")}</button>
    </div>`;

  function wire(root, opts) {
    root.addEventListener("click", (event) => {
      const act = event.target.closest("[data-ed]")?.dataset.ed;
      if (act === "close") close();
      else if (act === "prev" && typeof opts.onPrev === "function")
        opts.onPrev();
      else if (act === "next" && typeof opts.onNext === "function")
        opts.onNext();
    });
  }

  function open(opts) {
    const first = !current;
    const swap =
      current && current.mode === mode() && current.mode !== "inline";
    if (current && !swap) close({ focus: false, silent: true });
    const now = mode();
    let root;
    let content;
    let foot;

    if (now === "inline") {
      root = document.createElement("div");
      root.className = "inline-editor";
      root.innerHTML = `${topHtml(opts, true)}<div class="dock-content"></div><div class="inline-foot"></div>`;
      opts.anchor.after(root);
      wire(root, opts);
      void root.offsetWidth;
      root.classList.add("is-open");
      // 刚展开的这一块要是落在屏幕下面看不到，带它进来；已经开着、只是换内容时不动，免得页面乱跳
      if (first) {
        window.requestAnimationFrame(() => {
          const top = root.getBoundingClientRect().top;
          if (top > window.innerHeight - 160)
            window.scrollBy({
              top: top - window.innerHeight * 0.4,
              behavior: "smooth",
            });
        });
      }
    } else {
      root = dock;
      dock.hidden = false;
      dock.setAttribute("aria-label", opts.label ?? "");
      // 键盘用的人：焦点原来在右栏的「上一个 / 下一个 / 关」上，换内容后还留在那个按钮上；
      // 从列表按回车第一次打开时，把焦点带进右栏（不然要按 Tab 走完整张列表才进得来）。整屏的一页盖住了列表，焦点一律进来。
      const heldEd = dock.contains(document.activeElement)
        ? document.activeElement.closest("[data-ed]")?.dataset.ed
        : null;
      const byKeyboard =
        !dock.contains(document.activeElement) &&
        Boolean(document.activeElement?.matches?.(":focus-visible"));
      dock.innerHTML = `${topHtml(opts, false)}<div class="dock-scroll" tabindex="-1"><div class="dock-content${swap ? " is-swap" : ""}"></div></div><div class="dock-foot"></div>`;
      if (!swap) {
        dock.onclick = null;
        void dock.offsetWidth;
        dock.classList.add("is-open");
        document.body.classList.toggle("has-dock", now === "dock");
        document.body.classList.toggle("has-sheet", now === "sheet");
      }
      if (heldEd)
        dock
          .querySelector(`[data-ed="${heldEd}"]`)
          ?.focus({ preventScroll: true });
      else if (!swap && (byKeyboard || now === "sheet"))
        dock.querySelector(".dock-scroll").focus({ preventScroll: true });
      // 每次内容都是新写的，点击只认现在这一份
      dock.onclick = (event) => {
        const act = event.target.closest("[data-ed]")?.dataset.ed;
        if (act === "close") close();
        else if (act === "prev" && typeof opts.onPrev === "function")
          opts.onPrev();
        else if (act === "next" && typeof opts.onNext === "function")
          opts.onNext();
      };
    }
    content = root.querySelector(".dock-content");
    foot = root.querySelector(now === "inline" ? ".inline-foot" : ".dock-foot");
    current = {
      key: opts.key,
      mode: now,
      root,
      onClose: opts.onClose,
      // 有填了一半、要点按钮才算数的东西时，回一句提醒；没有就回空
      unsaved: opts.unsaved,
      returnTo: opts.returnTo ?? opts.anchor,
    };
    opts.render(content, foot);
    if (!foot.childElementCount) foot.hidden = true;
    if (now === "inline") {
      // 展开的那一块如果有一部分在屏幕外，轻轻滚到看得见
      const rect = root.getBoundingClientRect();
      if (rect.bottom > window.innerHeight - 24)
        window.scrollBy({
          top: Math.min(rect.bottom - window.innerHeight + 24, rect.top - 96),
          behavior: "smooth",
        });
    }
    return api;
  }

  function close({ focus = true, silent = false } = {}) {
    if (!current) return;
    const closing = current;
    current = null;
    window.clearTimeout(stateTimer);
    if (closing.mode === "inline") {
      closing.root.remove();
    } else {
      dock.classList.remove("is-open");
      document.body.classList.remove("has-dock", "has-sheet");
      window.setTimeout(() => {
        if (!current || current.mode === "inline") {
          dock.hidden = true;
          dock.innerHTML = "";
        }
      }, 480);
    }
    if (focus && closing.returnTo?.isConnected)
      closing.returnTo.focus?.({ preventScroll: true });
    if (!silent) closing.onClose?.();
    else closing.onClose?.({ silent: true });
  }

  /** 右上角闪一下「已保存」，过一会儿变回「改了就存」 */
  function saved(text = "已保存") {
    const el = current?.root.querySelector("[data-ed-state]");
    if (!el) return;
    el.innerHTML = `${icon("check")}${text}`;
    el.classList.add("is-saved");
    window.clearTimeout(stateTimer);
    stateTimer = window.setTimeout(() => {
      el.textContent = "改了就存";
      el.classList.remove("is-saved");
    }, 1800);
  }

  // 窗口宽窄变了（比如从宽屏拖到窄屏），停靠和盖住整页之间跟着换
  window.addEventListener("resize", () => {
    if (!current || current.mode === "inline") return;
    const now = mode();
    if (now === current.mode) return;
    current.mode = now;
    document.body.classList.toggle("has-dock", now === "dock");
    document.body.classList.toggle("has-sheet", now === "sheet");
  });

  // 点右栏外面的空白处收起；填了一半没提交的，提醒一句，不关
  watchOutside(dock, {
    isOpen: () => current?.mode === "dock" && !hasOpenLayer(),
    onBlank() {
      const warning = current.unsaved?.();
      if (warning) toast(warning);
      else close();
    },
  });

  document.addEventListener("keydown", (event) => {
    if (!current || hasOpenLayer() || event.defaultPrevented) return;
    const typing = event.target.matches?.("input, textarea, select");
    if (event.key === "Escape") {
      event.preventDefault();
      // 正在改字时，第一下 Esc 是「不改了」，第二下才收起
      if (typing) return event.target.blur();
      return close();
    }
    if (typing || current.mode === "inline") return;
    if (event.key === "ArrowLeft")
      current.root.querySelector('[data-ed="prev"]:not(:disabled)')?.click();
    if (event.key === "ArrowRight")
      current.root.querySelector('[data-ed="next"]:not(:disabled)')?.click();
  });

  const api = {
    open,
    close,
    saved,
    mode,
    isOpen: () => Boolean(current),
    key: () => current?.key ?? null,
  };
  return api;
}
