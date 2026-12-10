// 小工具：转义、底部提示、贴着按钮弹出来的浮层和菜单、几个常用的片段。
// 浮层和提示的做法、样子都照首页原型（popover.js、toast.js），这里合成一个文件。

import { icon, categoryIcon } from "./icons.js";
import { dateLabel } from "../home/data.js";

export function escapeHtml(text) {
  return String(text ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]
  );
}

/** 比较两个名字是不是「同一个」：不分大小写、全半角，也不管中间有没有空格（「AI助手」和「AI 助手」算同一个） */
export function sameKey(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s　]+/g, "");
}

// 宽窄的分界和样式表里的一样（56.25rem 以下右栏改成整屏，48rem 以下浮层从底部升起）
export const narrow = () => window.matchMedia("(width < 56.25rem)").matches;
export const phone = () => window.matchMedia("(width < 48rem)").matches;
export const pad2 = (n) => String(n).padStart(2, "0");
// 库里存的是世界时；给人看的日期按浏览器本地时间，和首页同一个写法
export const dayLabel = (iso) => dateLabel(new Date(iso));

/** 分类的小图标（带分类色） */
export const toneIcon = (cat, cls = "icon") =>
  `<span class="tone-${cat.color} tone-ic">${categoryIcon(cat.icon, cls)}</span>`;

/** 项目的封面小图；没有图片封面的给一个中性的占位 */
export function coverThumb(project, cls = "thumb") {
  return project.cover
    ? `<span class="${cls}"><img src="${escapeHtml(project.cover)}" alt="" loading="lazy" decoding="async"></span>`
    : `<span class="${cls} ${cls}--blank">${icon("image")}</span>`;
}

/**
 * 条形的长短：页面里不写行内样式，画好以后按 data-bar（0 到 100）设上宽度，
 * 或按 data-scale（0 到 1）设上横向缩放
 */
export function paintBars(root) {
  for (const el of root.querySelectorAll("[data-bar]"))
    el.style.width = `${el.dataset.bar}%`;
  for (const el of root.querySelectorAll("[data-scale]"))
    el.style.transform = `scaleX(${el.dataset.scale})`;
}

// ---------- 底部的一句话提示 ----------
export function toast(
  text,
  { action = "", onAction = null, hold = 3600 } = {}
) {
  const host = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast";
  const label = document.createElement("span");
  label.textContent = text;
  el.append(label);
  let timer = 0;
  const close = () => {
    window.clearTimeout(timer);
    el.classList.remove("is-in");
    window.setTimeout(() => el.remove(), 240);
  };
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toast-act";
    button.textContent = action;
    button.addEventListener("click", () => {
      onAction?.();
      close();
    });
    el.append(button);
  }
  for (const old of host.children) old.classList.remove("is-in");
  window.setTimeout(
    () => [...host.children].forEach((old) => old !== el && old.remove()),
    240
  );
  host.append(el);
  void el.offsetWidth;
  el.classList.add("is-in");
  timer = window.setTimeout(close, action ? hold + 2400 : hold);
  return close;
}

// ---------- 浮层：贴着某个按钮弹出来的一块 ----------
// 点外面、按 Esc 都会关；开着的时候键盘归它，关掉后焦点回到原来的按钮。窄屏时从底部升起。
const openLayers = [];
export const hasOpenLayer = () => openLayers.length > 0;
// 换到别的一块时，开着的浮层一起收掉（比如用浏览器的后退键换块）
export const closeLayers = () =>
  [...openLayers].reverse().forEach((close) => close());

export function openPopover({
  anchor,
  html,
  className = "pop",
  label = "",
  align = "right",
  onClick,
  onInput,
  onClose,
  onOpen,
}) {
  const layer = document.getElementById("layer");
  const shade = document.createElement("div");
  shade.className = "pop-shade";
  const el = document.createElement("div");
  el.className = className;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", label);
  el.tabIndex = -1;
  el.innerHTML = html;
  layer.append(shade, el);
  anchor?.setAttribute("aria-expanded", "true");

  function place() {
    el.style.removeProperty("top");
    el.style.removeProperty("right");
    el.style.removeProperty("left");
    el.style.removeProperty("bottom");
    if (phone() || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const view = document.documentElement;
    const height = el.offsetHeight;
    // 下面放不下就往上翻
    const below = rect.bottom + 8 + height <= view.clientHeight - 12;
    const above = rect.top - 8 - height >= 12;
    if (below || !above)
      el.style.top = `${Math.round(Math.max(12, Math.min(rect.bottom + 8, view.clientHeight - height - 12)))}px`;
    else el.style.top = `${Math.round(rect.top - 8 - height)}px`;
    if (align === "left")
      el.style.left = `${Math.round(Math.max(12, Math.min(rect.left, view.clientWidth - el.offsetWidth - 12)))}px`;
    else
      el.style.right = `${Math.max(12, Math.round(view.clientWidth - rect.right))}px`;
    el.style.transformOrigin = `${align === "left" ? "0" : "100%"} ${below || !above ? "0" : "100%"}`;
  }
  place();
  void el.offsetWidth;
  shade.classList.add("is-in");
  el.classList.add("is-in");
  const first = el.querySelector("[data-autofocus]");
  (first ?? el).focus({ preventScroll: true });

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    openLayers.splice(openLayers.indexOf(close), 1);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", place);
    shade.classList.remove("is-in");
    el.classList.remove("is-in");
    shade.style.pointerEvents = "none";
    el.style.pointerEvents = "none";
    anchor?.setAttribute("aria-expanded", "false");
    if (el.contains(document.activeElement))
      anchor?.focus({ preventScroll: true });
    window.setTimeout(() => {
      shade.remove();
      el.remove();
    }, 240);
    onClose?.();
  }
  function onKey(event) {
    if (openLayers[openLayers.length - 1] !== close) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key !== "Tab") return;
    const focusable = [
      ...el.querySelectorAll(
        "button, a[href], input, textarea, [tabindex='0']"
      ),
    ].filter((node) => !node.disabled && node.offsetParent !== null);
    if (!focusable.length) return event.preventDefault();
    const head = focusable[0];
    const tail = focusable[focusable.length - 1];
    if (
      event.shiftKey &&
      (document.activeElement === head || document.activeElement === el)
    ) {
      event.preventDefault();
      tail.focus();
    } else if (!event.shiftKey && document.activeElement === tail) {
      event.preventDefault();
      head.focus();
    }
  }
  openLayers.push(close);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", place);
  shade.addEventListener("click", close);
  el.addEventListener("click", (event) => onClick?.(event, close));
  if (onInput)
    el.addEventListener("input", (event) => onInput(event, el, place));
  onOpen?.(el, close);
  return close;
}

/**
 * 菜单：一竖排可以点的项。
 * items: [{ label, icon?, cat?, note?, value, danger?, checked?, disabled? } | "sep" | { title }]
 * filter: true 时顶上多一个输入框，打字缩小范围（标签有四五十个时用）
 */
export function openMenu({
  anchor,
  items,
  label = "",
  align = "right",
  filter = false,
  filterHint = "找一个",
  width = 264,
  note = "",
  onPick,
}) {
  const body = (list) =>
    list
      .map((item, index) => {
        if (item === "sep") return '<div class="menu-sep"></div>';
        if (item.title)
          return `<p class="menu-title">${escapeHtml(item.title)}</p>`;
        const lead = item.cat
          ? toneIcon(item.cat)
          : item.icon
            ? icon(item.icon)
            : "";
        return `<button class="menu-item${item.danger ? " is-danger" : ""}" type="button" role="menuitem" data-index="${index}"${item.disabled ? " disabled" : ""}>${lead}<span>${escapeHtml(item.label)}</span>${item.note ? `<small>${escapeHtml(item.note)}</small>` : ""}${item.checked ? icon("check") : ""}</button>`;
      })
      .join("");
  const html = `${filter ? `<label class="menu-filter">${icon("search")}<input type="text" data-autofocus autocomplete="off" spellcheck="false" placeholder="${escapeHtml(filterHint)}" aria-label="${escapeHtml(filterHint)}"></label>` : ""}<div class="menu-list" role="menu">${body(items)}</div>${note ? `<p class="menu-note">${note}</p>` : ""}`;
  return openPopover({
    anchor,
    html,
    className: "pop pop--menu",
    label,
    align,
    onOpen(el) {
      el.style.width = `${width}px`;
    },
    onInput(event, el) {
      if (!event.target.matches(".menu-filter input")) return;
      const key = sameKey(event.target.value);
      let shown = 0;
      el.querySelectorAll(".menu-item").forEach((node) => {
        const hit =
          !key || sameKey(node.querySelector("span").textContent).includes(key);
        node.hidden = !hit;
        if (hit) shown += 1;
      });
      let empty = el.querySelector(".menu-empty");
      if (!shown && !empty) {
        empty = document.createElement("p");
        empty.className = "menu-empty";
        empty.textContent = "没有对得上的";
        el.querySelector(".menu-list").append(empty);
      } else if (shown && empty) empty.remove();
    },
    onClick(event, close) {
      const node = event.target.closest(".menu-item");
      if (!node || node.disabled) return;
      close();
      onPick?.(items[Number(node.dataset.index)]);
    },
  });
}

/** 开关那一行（和首页头像菜单里的是同一个样子） */
export function switchRow(key, title, note, on) {
  return `<div class="set-row"><div class="set-text"><p id="sw-${key}">${title}</p><small>${note}</small></div><button class="switch" type="button" role="switch" aria-checked="${on}" aria-labelledby="sw-${key}" data-switch="${key}"></button></div>`;
}
