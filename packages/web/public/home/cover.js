// 封面：星图打底（见 constellation.js），有图片封面就盖在上面；图片打不开时自动藏起来，露出下面的星图。
// 墙、预览栏、相近项目都用这一份。

import { starCover } from "./constellation.js";
import { escapeHtml } from "./search.js";

/**
 * @param item  收藏
 * @param lazy  墙上滚到跟前才下载图片；预览栏马上下载
 */
export function coverHtml(item, { lazy = true } = {}) {
  const photo = item.cover
    ? `<img class="cover-photo" src="${escapeHtml(item.cover)}" alt=""${lazy ? ' loading="lazy"' : ""} decoding="async" draggable="false" data-cover-photo>`
    : "";
  return starCover(
    {
      seed: item.rid ?? item.id,
      name: item.name,
      owner: item.owner,
      tone: item.category?.color,
      mark: item.category?.svg,
    },
    { className: "cover-fill", photo }
  );
}

/** 图片封面、朋友的头像打不开：藏起来，露出下面的星图（或名字第一个字）。在 document 上捕获一次就够，墙和预览栏都管到 */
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
