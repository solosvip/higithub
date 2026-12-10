// 图标：界面图标和首页同一种画法：24×24、1.5 粗细的线条，颜色跟随文字颜色。
// 分类图标的形状只在服务器那一份（和首页、分类条同一套），页面数据里带着画好的线稿。

import { state } from "./store.js";

const uiShapes = {
  all: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrowOut: '<path d="M8 16L16 8M9.5 8H16v6.5"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  more: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>',
  sync: '<path d="M20 11a8 8 0 00-14.3-4.5M4 13a8 8 0 0014.3 4.5"/><path d="M5 3v4h4M19 21v-4h-4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  archive:
    '<rect x="3" y="4.5" width="18" height="4.5" rx="1.5"/><path d="M5 9v8.5A2 2 0 007 19.5h10a2 2 0 002-2V9M10 13h4"/>',
  restore:
    '<path d="M4 12a8 8 0 108-8 8.3 8.3 0 00-6 2.7"/><path d="M4 4v4.5h4.5"/>',
  friends:
    '<circle cx="9" cy="9" r="3.5"/><path d="M2.5 19.5c.6-3.2 3.2-5 6.5-5s5.9 1.8 6.5 5"/><circle cx="17" cy="8" r="2.7"/><path d="M17.5 13.5c2.2.3 3.7 1.7 4.2 4"/>',
  sliders:
    '<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/>',
  chevronDown: '<path d="M6 9.5l6 6 6-6"/>',
  chevronLeft: '<path d="M14.5 6l-6 6 6 6"/>',
  chevronRight: '<path d="M9.5 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  warning: '<path d="M12 4.5l8.5 14.5h-17z"/><path d="M12 10.5v4M12 17.2v.1"/>',
  tag: '<path d="M3.5 12.6V5.5a2 2 0 012-2h7.1a2 2 0 011.4.6l6 6a2 2 0 010 2.8l-7.1 7.1a2 2 0 01-2.8 0l-6-6a2 2 0 01-.6-1.4z"/><circle cx="8.2" cy="8.2" r="1.3"/>',
  wand: '<path d="M5 19L15.5 8.5M14 4.5v3M12.5 6h3M19.5 10v3M18 11.5h3M18.5 4.5l1 1"/><path d="M4 20l1-1"/>',
  plug: '<path d="M9 3.5v4M15 3.5v4M6.5 7.5h11v4a5.5 5.5 0 01-11 0zM12 17v3.5"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/>',
  database:
    '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-3.6 3.8-5.6 7.5-5.6s6.700 2 7.500 5.600"/>',
  logout:
    '<path d="M14 4.500h3.500a2 2 0 012 2v11a2 2 0 01-2 2H14M10 8l-4 4 4 4M6 12h10"/>',
  trash:
    '<path d="M4.5 7h15M9.5 7V5a1 1 0 011-1h3a1 1 0 011 1v2M6.5 7l.8 11.200a2 2 0 002 1.800h5.400a2 2 0 002-1.800L17.500 7M10 11v5M14 11v5"/>',
  merge:
    '<path d="M6 4.500v4.500a5 5 0 005 5h7M18 4.500v3M14.500 10.500l3.500 3.500-3.500 3.500"/><circle cx="6" cy="19" r="1.300" fill="currentColor"/>',
  grip: '<circle cx="9" cy="6.500" r="1.200" fill="currentColor"/><circle cx="15" cy="6.500" r="1.200" fill="currentColor"/><circle cx="9" cy="12" r="1.200" fill="currentColor"/><circle cx="15" cy="12" r="1.200" fill="currentColor"/><circle cx="9" cy="17.500" r="1.200" fill="currentColor"/><circle cx="15" cy="17.500" r="1.200" fill="currentColor"/>',
  pause: '<path d="M9 5.500v13M15 5.500v13"/>',
  play: '<path d="M8 5.500l10.500 6.500L8 18.500z"/>',
  eyeOff:
    '<path d="M4 4l16 16M9.900 5.900A9.600 9.600 0 0112 5.500C18.400 5.500 22 12 22 12a17 17 0 01-3.300 3.900M6.200 7.700A16.500 16.500 0 002 12s3.600 6.500 10 6.500a9.500 9.500 0 003.600-.700"/><path d="M9.900 9.900a2.800 2.800 0 004 4"/>',
  list: '<path d="M8.500 6.500h11M8.500 12h11M8.500 17.500h11M4.500 6.500h.01M4.500 12h.01M4.500 17.500h.01"/>',
  home: '<path d="M4 11l8-6.500 8 6.500v7.500a1.500 1.500 0 01-1.500 1.500H5.500A1.500 1.500 0 014 18.500z"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  text: '<path d="M5 6.500h14M5 11h14M5 15.500h9"/>',
  compass:
    '<circle cx="12" cy="12" r="8.500"/><path d="M15.500 8.500l-2 5-5 2 2-5z"/>',
};

const wrap = (shape, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;

const glyph = (name) =>
  (
    state.appearance.icons.find((item) => item.id === name) ??
    state.appearance.icons.find((item) => item.id === "folder")
  ).svg;

/** 分类图标；不认识的图标名一律用文件夹 */
export function categoryIcon(name, cls = "icon") {
  return glyph(name).replace('class="icon"', `class="${cls}"`);
}

/** 只要分类图标的线条（星图封面里自己摆位置用） */
export function categoryShape(name) {
  return glyph(name).replace(/^<svg[^>]*>|<\/svg>$/gu, "");
}

/** 分类色板和图标集：名字给人看，编号存进数据 */
export const categoryColorNames = () =>
  Object.fromEntries(
    state.appearance.colors.map((item) => [item.id, item.name])
  );
export const categoryIconNames = () =>
  Object.fromEntries(
    state.appearance.icons.map((item) => [item.id, item.name])
  );

/** 界面图标 */
export function icon(name, cls = "icon") {
  return wrap(uiShapes[name] ?? "", cls);
}

/** 品牌的星：实心五角星，尖角略圆 */
export const brandStar =
  '<svg class="brand-star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6c.4 0 .8.2 1 .6l2.3 4.9 5.3.7c.9.1 1.3 1.2.6 1.9l-3.9 3.7 1 5.3c.2.9-.8 1.6-1.6 1.2L12 18.3l-4.7 2.6c-.8.4-1.8-.3-1.6-1.2l1-5.3-3.9-3.7c-.7-.7-.3-1.8.6-1.9l5.3-.7L11 3.2c.2-.4.6-.6 1-.6z"/></svg>';
