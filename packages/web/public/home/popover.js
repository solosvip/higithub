// 小浮层：贴着某个按钮弹出来的一块（同步确认、账号菜单）。
// 点外面、按 Esc 都会关；开着的时候键盘归它，关掉后焦点回到原来的按钮。窄屏时从底部升起。

export function openPopover({
  anchor,
  html,
  className = "pop",
  label = "",
  onClick,
  onClose,
}) {
  const layer = document.getElementById("layer");
  const shade = document.createElement("div");
  shade.className = "pop-shade";
  const el = document.createElement("div");
  el.className = className;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", label);
  el.dataset.modal = "";
  el.tabIndex = -1;
  el.innerHTML = html;
  layer.append(shade, el);
  anchor.setAttribute("aria-expanded", "true");

  // 宽屏：右边对齐按钮右边，贴在按钮下面
  function place() {
    if (window.matchMedia("(width < 48rem)").matches) {
      el.style.removeProperty("top");
      el.style.removeProperty("right");
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const token = (name) =>
      Number.parseFloat(
        window
          .getComputedStyle(document.documentElement)
          .getPropertyValue(`--components-paper-pop-${name}`)
      ) || 0;
    el.style.top = `${Math.round(rect.bottom + token("offset"))}px`;
    el.style.right = `${Math.max(token("edge"), Math.round(document.documentElement.clientWidth - rect.right))}px`;
  }
  place();
  void el.offsetWidth;
  shade.classList.add("is-in");
  el.classList.add("is-in");
  el.focus({ preventScroll: true });

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", place);
    shade.classList.remove("is-in");
    el.classList.remove("is-in");
    // 退场动画期间不再挡住下面的点击
    shade.style.pointerEvents = "none";
    el.style.pointerEvents = "none";
    delete el.dataset.modal;
    anchor.setAttribute("aria-expanded", "false");
    if (el.contains(document.activeElement))
      anchor.focus({ preventScroll: true });
    window.setTimeout(() => {
      shade.remove();
      el.remove();
    }, 240);
    onClose?.();
  }
  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key !== "Tab") return;
    // 焦点只在浮层里转
    const focusable = [
      ...el.querySelectorAll("button, a[href], input, [tabindex='0']"),
    ].filter((node) => !node.disabled && node.offsetParent !== null);
    if (!focusable.length) return event.preventDefault();
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (
      event.shiftKey &&
      (document.activeElement === first || document.activeElement === el)
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", place);
  shade.addEventListener("click", close);
  el.addEventListener("click", (event) => onClick?.(event, close));
  return close;
}
