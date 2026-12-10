// 登录页：背景是一面慢慢漂移的星图墙（随机画的，不含任何人的收藏）。
import { constellation } from "./constellation.js";

const TONES = [
  "violet",
  "blue",
  "pink",
  "orange",
  "cyan",
  "emerald",
  "amber",
  "indigo",
  "teal",
  "slate",
];
const COLS = 6;
const ROWS = 7;
const sky = document.getElementById("sky");

// 两份一样的内容上下接起来，漂到一半时回到起点，看不出接缝
const sheet = () => {
  let html = "";
  for (let i = 0; i < COLS * ROWS; i += 1) {
    const tone = TONES[(i * 7 + Math.floor(i / COLS) * 3) % TONES.length];
    html += `<div class="sky-tile tone-${tone}">${constellation(7919 * (i + 3))}</div>`;
  }
  return `<div class="sky-sheet">${html}</div>`;
};
if (sky)
  sky.innerHTML = `<div class="sky-plane"><div class="sky-drift">${sheet()}${sheet()}</div></div>`;
