// 星图：项目没有图片封面（或图片打不开）时的兜底封面。按项目的 GitHub 编号算出一组只属于它的星点和连线，
// 像印在白纸上的星图，晕开一点分类色，左下角写项目名和作者。同一个项目每次画出来都一样，不存图、不花钱。
// 首页的墙、预览栏、登录页的星图墙，和服务器画的朋友页、归档页都用这一份（服务器直接 import 这个文件）。
// 颜色不写在这里：外面套着的 .tone-* 给出 --tone，constellation.css 按类名上色。

const W = 400;
const H = 200;
const fix = (n) => Math.round(n * 10) / 10;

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

/**
 * 星图的形状：只由 seed 决定。星点在右边三分之二（左下角留给项目名），
 * 从最左边的星出发，每次连到最近的、还没连过的星；多数再加一条分叉，形状更不容易撞。
 */
export function constellationShape(seed) {
  const random = seeded(seed);
  const count = 5 + Math.floor(random() * 4);
  const points = [];
  for (let guard = 0; points.length < count && guard < 400; guard += 1) {
    const point = { x: 168 + random() * 204, y: 26 + random() * 112 };
    if (
      points.every(
        (other) => Math.hypot(other.x - point.x, other.y - point.y) > 36
      )
    )
      points.push(point);
  }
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
  const glow = { x: fix(58 + random() * 30), y: fix(8 + random() * 44) };
  const dust = Array.from({ length: 28 }, () => ({
    x: fix(random() * W),
    y: fix(random() * H),
    r: fix(0.6 + random() * 0.7),
    opacity: fix(0.16 + random() * 0.3),
  }));
  let branch = null;
  if (chain.length > 5) {
    const from = chain[1 + Math.floor(random() * (chain.length - 3))];
    branch = {
      from,
      to: {
        x: Math.min(384, from.x + 22 + random() * 30),
        y: Math.max(
          16,
          Math.min(
            150,
            from.y + (random() > 0.5 ? 1 : -1) * (26 + random() * 22)
          )
        ),
      },
    };
  }
  const stars = branch ? [...chain, branch.to] : [...chain];
  const brightest = Math.floor(random() * (stars.length - 1));
  return {
    glow,
    dust,
    line: chain.map((point) => ({ x: fix(point.x), y: fix(point.y) })),
    branch: branch && {
      from: { x: fix(branch.from.x), y: fix(branch.from.y) },
      to: { x: fix(branch.to.x), y: fix(branch.to.y) },
    },
    stars: stars.map((point, index) => ({
      x: fix(point.x),
      y: fix(point.y),
      r: index === brightest ? 4 : fix(1.8 + random() * 1.4),
      brightest: index === brightest,
    })),
  };
}

// 渐变要一个页面里不重复的编号：同一个项目可能同时出现在墙上和预览栏里
let drawn = 0;

const escapeText = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]
  );

/**
 * 画一张星图（svg 字符串）。
 * @param seed  项目的 GitHub 编号；登录页的装饰星图随便给一个数
 * @param name  项目名；不给就只画星星（登录页）
 * @param owner 作者
 */
export function constellation(seed, { name = "", owner = "" } = {}) {
  const shape = constellationShape(seed);
  drawn += 1;
  const id = `cst${drawn}`;
  const path = shape.line
    .map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`)
    .join("");
  const branch = shape.branch
    ? `<path d="M${shape.branch.from.x} ${shape.branch.from.y}L${shape.branch.to.x} ${shape.branch.to.y}"/>`
    : "";
  const dust = shape.dust
    .map(
      (point) =>
        `<circle cx="${point.x}" cy="${point.y}" r="${point.r}" opacity="${point.opacity}"/>`
    )
    .join("");
  const stars = shape.stars
    .map(
      (star) =>
        `<circle class="cst-tone" cx="${star.x}" cy="${star.y}" r="${fix(star.r * 3.2)}" opacity="${star.brightest ? 0.16 : 0.1}"/><circle class="cst-tone" cx="${star.x}" cy="${star.y}" r="${star.r}"/>${star.brightest ? `<circle class="cst-paper" cx="${star.x}" cy="${star.y}" r="1.4"/>` : ""}`
    )
    .join("");
  // 名字越长字越小，最长的也放得进左下角那一行
  const size = Math.max(
    15,
    Math.min(30, Math.floor(352 / (Math.max(1, name.length) * 0.62)))
  );
  const label = name
    ? `<text class="cst-owner" x="24" y="${176 - size - 5}">${escapeText(owner)}</text><text class="cst-name" x="24" y="176" font-size="${size}">${escapeText(name)}</text>`
    : "";
  return `<svg class="constellation" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><defs><radialGradient id="${id}" cx="${shape.glow.x}%" cy="${shape.glow.y}%" r="80%"><stop class="cst-stop" offset="0" stop-opacity="0.2"/><stop class="cst-stop" offset="0.55" stop-opacity="0.09"/><stop class="cst-stop" offset="1" stop-opacity="0.04"/></radialGradient></defs><rect class="cst-paper" width="${W}" height="${H}"/><rect width="${W}" height="${H}" fill="url(#${id})"/><g class="cst-tone">${dust}</g><g class="cst-line" stroke-width="1.2" opacity="0.72"><path d="${path}"/>${branch}</g>${stars}${label}</svg>`;
}

/**
 * 封面：星图打底，左上角描着分类图标；有图片封面就盖在上面，图片打不开时会被藏起来，露出星图。
 * @param item   { seed（GitHub 编号）, name, owner, tone（分类色板名）, mark（分类图标 svg，只含固定形状） }
 * @param extra  { className（外层另加的类）, photo（盖在上面的图片 html，调用方拼好） }
 */
export function starCover(item, { className = "", photo = "" } = {}) {
  const tone = /^[a-z]+$/.test(item.tone ?? "") ? item.tone : "gray";
  const mark = item.mark ? `<span class="cst-mark">${item.mark}</span>` : "";
  return `<div class="cover-star tone-${tone}${className ? ` ${className}` : ""}" aria-hidden="true">${constellation(item.seed, { name: item.name, owner: item.owner })}${mark}${photo}</div>`;
}
