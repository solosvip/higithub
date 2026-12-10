import {
  categoryColors,
  categoryIcons,
  type CategoryAppearance,
  type CategoryColor,
  type CategoryIcon,
} from "../../catalog/index.ts";

/**
 * 分类的颜色和图标在页面上怎么画。
 * 色值只在设计令牌里，这里只输出色板名字对应的 tone- 类。
 */

const colorNames: Record<CategoryColor, string> = {
  violet: "紫",
  blue: "蓝",
  pink: "粉",
  orange: "橙",
  cyan: "青",
  emerald: "翠绿",
  slate: "石板灰",
  red: "红",
  amber: "琥珀",
  indigo: "靛蓝",
  teal: "蓝绿",
  gray: "灰",
};

const iconNames: Record<CategoryIcon, string> = {
  sparkles: "闪光",
  code: "代码",
  palette: "调色板",
  play: "播放",
  chart: "图表",
  bolt: "闪电",
  server: "服务器",
  shield: "盾牌",
  book: "书本",
  puzzle: "拼图",
  chat: "对话",
  folder: "文件夹",
  terminal: "终端",
  globe: "地球",
  image: "图片",
  music: "音乐",
};

const iconShapes: Record<CategoryIcon, string> = {
  sparkles:
    '<path d="M9.8 15.9L9 18.8l-.8-2.9a4.5 4.5 0 00-3.1-3.1L2.2 12l2.9-.8a4.5 4.5 0 003.1-3.1L9 5.2l.8 2.9a4.5 4.5 0 003.1 3.1l2.9.8-2.9.8a4.5 4.5 0 00-3.1 3.1zM18.3 8.7L18 9.8l-.3-1.1a3.4 3.4 0 00-2.4-2.4L14.2 6l1.1-.3a3.4 3.4 0 002.4-2.4L18 2.2l.3 1.1a3.4 3.4 0 002.4 2.4l1.1.3-1.1.3a3.4 3.4 0 00-2.4 2.4z"/>',
  code: '<path d="M17.3 6.8L22.5 12l-5.2 5.2m-10.6 0L1.5 12l5.2-5.2m7.6-3l-4.6 16.5"/>',
  palette:
    '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/><circle cx="16" cy="10" r="1.2"/><path d="M12 21a2.5 2.5 0 010-5h2"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/>',
  chart: '<path d="M5 20V11M12 20V5M19 20v-7"/>',
  bolt: '<path d="M3.8 13.5l10.5-11.3L12 10.5h8.3L9.8 21.8l2.2-8.3H3.8z"/>',
  server:
    '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  shield:
    '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  book: '<path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5c-3-.5-6 0-8 1.5z"/><path d="M12 6v14.5"/>',
  puzzle:
    '<path d="M14 4a2 2 0 00-4 0v2H5v5h2a2 2 0 010 4H5v5h5v-2a2 2 0 014 0v2h5v-5h-2a2 2 0 010-4h2V6h-5z"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  folder:
    '<path d="M2.3 12.8V12a2.3 2.3 0 012.2-2.3h15a2.3 2.3 0 012.3 2.3v.8M13 6.3l-2.1-2.1a1.5 1.5 0 00-1-.4H4.5A2.3 2.3 0 002.3 6v12a2.3 2.3 0 002.2 2.3h15a2.3 2.3 0 002.3-2.3V9a2.3 2.3 0 00-2.3-2.3h-5.4a1.5 1.5 0 01-1-.4z"/>',
  terminal:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  music:
    '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
};

// 「全部收藏」不是分类，用中性色和四宫格，跟分类行对齐
const allCollectionsShape =
  '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>';

function svg(shape: string, className = "icon"): string {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
}

/** 浅色底 + 分类色图标的小方块 */
export function renderCategoryIcon(appearance: CategoryAppearance): string {
  return `<span class="category-icon ${toneClass(appearance.color)}" data-icon="${appearance.icon}">${svg(iconShapes[appearance.icon])}</span>`;
}

/** 色块封面右下角那个放大、淡化的分类图标 */
export function renderCoverMark(icon: CategoryIcon): string {
  return svg(iconShapes[icon], "cover-mark");
}

/** 只要分类图标的线稿本身（不带底色小方块），首页的分类条和预览栏菜单用 */
export function renderCategoryGlyph(icon: CategoryIcon): string {
  return svg(iconShapes[icon]);
}

/** 设置页挑颜色、图标用的全套选项：色板名字、图标名字和画好的线稿 */
export function categoryAppearanceOptions() {
  return {
    colors: categoryColors.map((id) => ({ id, name: colorNames[id] })),
    icons: categoryIcons.map((id) => ({
      id,
      name: iconNames[id],
      svg: svg(iconShapes[id]),
    })),
  };
}

export function renderAllCollectionsIcon(): string {
  return `<span class="category-icon category-icon-all">${svg(allCollectionsShape)}</span>`;
}

/** 色板名字对应的样式类，由它给出 --tone；选中行的整块淡底也用它 */
export function toneClass(color: CategoryColor): string {
  return `tone-${color}`;
}

/**
 * 颜色、图标两组单选。current 不传时颜色多一个「自动」并默认选中，图标默认文件夹，
 * 跟不指定时系统自动分配的结果一致。
 */
export function renderAppearancePicker(current?: CategoryAppearance): string {
  const colorOptions = categoryColors
    .map(
      (color) =>
        `<label class="appearance-option" title="${colorNames[color]}"><input type="radio" name="color" value="${color}"${current?.color === color ? " checked" : ""}><span class="category-swatch ${toneClass(color)}"></span><span class="visually-hidden">${colorNames[color]}</span></label>`
    )
    .join("");
  const autoColor = current
    ? ""
    : '<label class="appearance-option"><input type="radio" name="color" value="" checked><span class="appearance-auto">自动</span></label>';
  const chosenIcon = current?.icon ?? "folder";
  const previewColor = current?.color ?? "gray";
  const iconOptions = categoryIcons
    .map(
      (icon) =>
        `<label class="appearance-option" title="${iconNames[icon]}"><input type="radio" name="icon" value="${icon}"${chosenIcon === icon ? " checked" : ""}>${renderCategoryIcon({ color: previewColor, icon })}<span class="visually-hidden">${iconNames[icon]}</span></label>`
    )
    .join("");
  return `<fieldset class="appearance-picker"><legend>颜色</legend><div class="appearance-options">${autoColor}${colorOptions}</div></fieldset>
    <fieldset class="appearance-picker"><legend>图标</legend><div class="appearance-options">${iconOptions}</div></fieldset>`;
}
