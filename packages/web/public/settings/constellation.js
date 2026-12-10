// 星图封面：项目没有图片封面时，按它的 GitHub 编号算出一组只属于它的星点和连线，
// 配上分类颜色、分类图标和项目名。同一个项目每次画出来都一样，不存图片。
// 样子是「印在纸上的星图」：白纸上晕开一点分类色，星和连线用分类色印上去。

import { categoryShape } from "./icons.js";
import { escapeHtml } from "./kit.js";

/** 用编号做种子的随机数，保证同一个项目每次结果一样 */
function seeded(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 400;
const H = 200;
const fix = (n) => Math.round(n * 10) / 10;

function starPoints(random) {
  const count = 5 + Math.floor(random() * 4);
  const points = [];
  let guard = 0;
  while (points.length < count && guard < 400) {
    guard += 1;
    const point = { x: 168 + random() * 204, y: 26 + random() * 112 };
    if (
      points.every(
        (other) => Math.hypot(other.x - point.x, other.y - point.y) > 36
      )
    )
      points.push(point);
  }
  // 从最左边的星出发，每次连到最近的、还没连过的星
  points.sort((a, b) => a.x - b.x);
  const chain = [points.shift()];
  while (points.length) {
    const last = chain[chain.length - 1];
    let nearest = 0;
    points.forEach((point, index) => {
      if (
        Math.hypot(point.x - last.x, point.y - last.y) <
        Math.hypot(points[nearest].x - last.x, points[nearest].y - last.y)
      )
        nearest = index;
    });
    chain.push(points.splice(nearest, 1)[0]);
  }
  return chain;
}

/**
 * @param item  收藏项目
 * @param tone  分类色的色值变量名，比如 "var(--colors-category-violet)"
 */
export function constellation(
  item,
  {
    tone = "var(--colors-category-gray)",
    icon = "folder",
    showIcon = true,
    bare = false,
  } = {}
) {
  const random = seeded(item.id);
  const uid = `c${Math.abs(item.id)}${item.id < 0 ? "n" : ""}`;
  const chain = starPoints(random);
  const glowX = fix(58 + random() * 30);
  const glowY = fix(8 + random() * 44);

  let dust = "";
  for (let i = 0; i < 28; i += 1) {
    dust += `<circle cx="${fix(random() * W)}" cy="${fix(random() * H)}" r="${fix(0.6 + random() * 0.7)}" opacity="${fix(0.16 + random() * 0.3)}"/>`;
  }

  const path = chain
    .map(
      (point, index) => `${index ? "L" : "M"}${fix(point.x)} ${fix(point.y)}`
    )
    .join("");
  // 多数星图再加一条分叉，形状更不容易撞
  let branch = "";
  if (chain.length > 5) {
    const from = chain[1 + Math.floor(random() * (chain.length - 3))];
    const to = {
      x: Math.min(384, from.x + 22 + random() * 30),
      y: Math.max(
        16,
        Math.min(150, from.y + (random() > 0.5 ? 1 : -1) * (26 + random() * 22))
      ),
    };
    branch = `<path d="M${fix(from.x)} ${fix(from.y)}L${fix(to.x)} ${fix(to.y)}"/>`;
    chain.push({ ...to, extra: true });
  }
  const main = Math.floor(random() * (chain.length - 1));
  const stars = chain
    .map((point, index) => {
      const radius = index === main ? 4 : fix(1.8 + random() * 1.4);
      // 最亮的那颗：实心圆里留一个白点
      const core =
        index === main
          ? `<circle cx="${fix(point.x)}" cy="${fix(point.y)}" r="1.4" fill="var(--colors-paper-raised)"/>`
          : "";
      return `<circle cx="${fix(point.x)}" cy="${fix(point.y)}" r="${fix(radius * 3.2)}" fill="${tone}" opacity="${index === main ? 0.16 : 0.1}"/><circle cx="${fix(point.x)}" cy="${fix(point.y)}" r="${radius}" fill="${tone}"/>${core}`;
    })
    .join("");

  const name = item.name ?? "";
  const size = Math.max(
    15,
    Math.min(30, Math.floor(352 / (Math.max(1, name.length) * 0.62)))
  );
  const mark =
    showIcon && !bare
      ? `<g transform="translate(24 22) scale(0.82)" fill="none" stroke="${tone}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${categoryShape(icon)}</g>`
      : "";

  return `<svg class="constellation" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<defs><radialGradient id="${uid}" cx="${glowX}%" cy="${glowY}%" r="80%"><stop offset="0" stop-color="${tone}" stop-opacity="0.2"/><stop offset="0.55" stop-color="${tone}" stop-opacity="0.09"/><stop offset="1" stop-color="${tone}" stop-opacity="0.04"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="var(--colors-paper-raised)"/><rect width="${W}" height="${H}" fill="url(#${uid})"/>
<g fill="${tone}">${dust}</g>
<g fill="none" stroke="${tone}" stroke-width="1.2" opacity="0.72" vector-effect="non-scaling-stroke"><path d="${path}"/>${branch}</g>
${stars}${mark}${
    bare
      ? ""
      : `<text class="constellation-owner" x="24" y="${176 - size - 5}">${escapeHtml(item.owner)}</text><text class="constellation-name" x="24" y="176" font-size="${size}">${escapeHtml(name)}</text>`
  }
</svg>`;
}
