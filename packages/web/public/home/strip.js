// 一行横着滑的小块：一行放不下时两头各有一个小箭头，能往哪边滚哪边才淡出。分类条和朋友那一排共用。

import { icon } from "./icons.js";

const FADE = 64;

/**
 * 在 root 里摆好一行。scroll 是放小块的那一层；
 * 数字改了、藏了几个、换了选中的，叫一声 refresh：重算两头的渐隐，选中的那块滚进看得见的地方。
 */
export function createStrip(root, html) {
  const scroll = document.createElement("div");
  scroll.className = "cats-scroll";
  scroll.innerHTML = html;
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
  const refresh = () => {
    edges();
    const active = scroll.querySelector(".is-on");
    if (!active) return;
    const { offsetLeft: left, offsetWidth: width } = active;
    const { scrollLeft, clientWidth } = scroll;
    // 靠边的也算看不清：两头有渐隐和箭头盖着。挪到中间，到头了浏览器自己会停
    if (
      left < scrollLeft + FADE ||
      left + width > scrollLeft + clientWidth - FADE
    )
      scroll.scrollTo({
        left: left - (clientWidth - width) / 2,
        behavior: "smooth",
      });
  };
  return { scroll, refresh };
}
