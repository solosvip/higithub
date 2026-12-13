// 尺寸来自设计令牌：读 CSS 变量里的像素数。

import { readTiers } from "./layout.js";

const rootStyle = window.getComputedStyle(document.documentElement);

export const tokenPx = (name) =>
  Number.parseFloat(rootStyle.getPropertyValue(name)) || 0;

/** 墙上的块分几档大小 */
export const tiers = readTiers((name) => tokenPx(`--components-wall-${name}`));

/** 页面左右留多宽 */
export const pagePad = () =>
  tokenPx(
    window.innerWidth >= 1280
      ? "--components-paper-page-pad-wide"
      : window.innerWidth >= 768
        ? "--components-paper-page-pad-mid"
        : "--components-paper-page-pad-narrow"
  );
