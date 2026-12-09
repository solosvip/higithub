// 封面：图片封面盖在兜底封面上面。兜底封面是分类色块（分类色、分类图标、项目名），不依赖外部图片；
// 图片打不开时自动藏起来，露出下面的色块。墙、预览栏、相近项目都用这一份。
// 星图兜底在 ⑨ 里换上，到时只改这里。

import { escapeHtml } from "./search.js";

/**
 * @param item  收藏
 * @param size  "s" 墙上和缩略图（小字）| "l" 预览栏（大字）
 */
export function coverHtml(item, { size = "s", lazy = true } = {}) {
  const tone = item.category?.color ?? "gray";
  const mark = item.category?.mark ?? "";
  const photo = item.cover
    ? `<img class="cover-photo" src="${escapeHtml(item.cover)}" alt=""${lazy ? ' loading="lazy"' : ""} decoding="async" draggable="false" data-cover-photo>`
    : "";
  return `<div class="cover-generated cover-generated--${size} tone-${tone}" aria-hidden="true">${mark}<div class="cover-text"><span class="cover-name">${escapeHtml(item.name)}</span><span class="cover-owner">${escapeHtml(item.owner)}</span></div>${photo}</div>`;
}

/** 图片封面打不开：藏起来，露出下面的色块。在 document 上捕获一次就够，墙和预览栏都管到 */
export function watchBrokenCovers(root = document) {
  root.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLImageElement &&
        target.hasAttribute("data-cover-photo")
      ) {
        target.hidden = true;
      }
    },
    true
  );
  root.addEventListener(
    "load",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLImageElement &&
        target.hasAttribute("data-cover-photo")
      ) {
        target.classList.add("is-loaded");
      }
    },
    true
  );
}
