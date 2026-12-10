// 界面图标：24×24、1.5 粗细的线条图标，颜色跟随文字颜色。
// 分类图标不在这里：服务器按分类的图标名画好放进数据（cat.svg），和别的页面同一套形状。

const uiShapes = {
  all: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrowOut: '<path d="M8 16L16 8M9.5 8H16v6.5"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.7l1-1"/>',
  more: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>',
  calendar:
    '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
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
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  chevronDown: '<path d="M6 9.5l6 6 6-6"/>',
  chevronLeft: '<path d="M14.5 6l-6 6 6 6"/>',
  chevronRight: '<path d="M9.5 6l6 6-6 6"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V7A2.5 2.5 0 0013 4.5H7A2.5 2.5 0 004.5 7v6A2.5 2.5 0 007 15.5h1.5"/>',
  starOutline:
    '<path d="M12 3.3l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.6l6-.8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  warning: '<path d="M12 4.5l8.5 14.5h-17z"/><path d="M12 10.5v4M12 17.2v.1"/>',
  edit: '<path d="M16.9 4.5l1.7-1.7a1.9 1.9 0 112.6 2.6L10.6 16.1a4.6 4.6 0 01-1.9 1.1L6 18l.8-2.7a4.6 4.6 0 011.1-1.9z"/><path d="M15 6.5l2.5 2.5"/>',
  tag: '<path d="M9.6 3H5.3A2.3 2.3 0 003 5.3v4.3c0 .6.2 1.2.7 1.6l9.6 9.6c.7.7 1.8.9 2.6.3a18 18 0 005.2-5.2c.5-.8.4-1.9-.3-2.6L11.2 3.7A2.3 2.3 0 009.6 3z"/><path d="M6.5 6.5h.01"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  folder:
    '<path d="M3 7.5A2.5 2.5 0 015.5 5H9l2 2h7.5A2.5 2.5 0 0121 9.5v7a2.5 2.5 0 01-2.5 2.5h-13A2.5 2.5 0 013 16.5z"/>',
  logout:
    '<path d="M15.8 9V5.3A2.3 2.3 0 0013.5 3h-6a2.3 2.3 0 00-2.3 2.3v13.4A2.3 2.3 0 007.5 21h6a2.3 2.3 0 002.3-2.3V15M12 9l-3 3 3 3M9 12h12.8"/>',
  github:
    '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 00-1.3-3.2 4.2 4.2 0 00-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 00-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 00-.1 3.2A4.6 4.6 0 004 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
};

const wrap = (shape, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;

/** 界面图标 */
export function icon(name, cls = "icon") {
  return wrap(uiShapes[name], cls);
}

/** 分类图标：服务器画好的 svg（只含固定形状，不含用户输入）；没有分类时用文件夹 */
export function categoryIcon(category) {
  return category?.svg ?? icon("folder");
}

/** 品牌的星：实心五角星，尖角略圆 */
export const brandStar =
  '<svg class="brand-star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6c.4 0 .8.2 1 .6l2.3 4.9 5.3.7c.9.1 1.3 1.2.6 1.9l-3.9 3.7 1 5.3c.2.9-.8 1.6-1.6 1.2L12 18.3l-4.7 2.6c-.8.4-1.8-.3-1.6-1.2l1-5.3-3.9-3.7c-.7-.7-.3-1.8.6-1.9l5.3-.7L11 3.2c.2-.4.6-.6 1-.6z"/></svg>';
