// 「改一个分类」那一块长什么样：只管拼出来，改了以后做什么在 category-edit.js。

import { toneIcon, escapeHtml } from "./kit.js";
import {
  icon,
  categoryIcon,
  categoryIconNames,
  categoryColorNames,
} from "./icons.js";
import { state } from "./store.js";
import {
  MAX_NAME,
  MAX_NOTE,
  byId,
  childrenOf,
  total,
} from "./category-tree.js";

export function editorHtml(cat) {
  const isRoot = !cat.parent;
  const kids = childrenOf(cat.id);
  const siblings = state.categories.filter(
    (item) => item.parent === cat.parent && item.enabled
  );
  const index = siblings.indexOf(cat);
  const count = isRoot ? total(cat) : cat.count;
  const activeKids = kids.filter((kid) => kid.enabled).length;
  const swatches = Object.entries(categoryColorNames())
    .map(
      ([color, name]) =>
        `<button class="swatch tone-${color}${cat.color === color ? " is-on" : ""}" type="button" role="radio" \
aria-checked="${cat.color === color}" data-color="${color}" title="${name}" aria-label="${name}"></button>`
    )
    .join("");
  const icons = Object.entries(categoryIconNames())
    .map(
      ([name, label]) =>
        `<button class="iconpick${cat.icon === name ? " is-on" : ""}" type="button" role="radio" aria-checked="${cat.icon === name}" \
data-icon="${name}" title="${label}" aria-label="${label}">${categoryIcon(name)}</button>`
    )
    .join("");
  const danger = !cat.enabled
    ? `<div class="ed-line"><p>重新启用后，整理时 AI 又可以往这里放。${cat.parent && !byId(cat.parent).enabled ? "它的上一级还停用着，要先启用上一级。" : ""}</p>\
<button class="btn btn--primary" type="button" data-act="enable"${cat.parent && !byId(cat.parent).enabled ? " disabled" : ""}>重新启用</button></div>`
    : `<div class="ed-line"><p><b>停用</b>整理时 AI 不再往这里放。${
        activeKids
          ? `下面还有 ${activeKids} 个在用的子分类，要先停用或删掉它们。`
          : cat.count
            ? `里面的 ${cat.count} 个项目要先搬到别的分类。`
            : "里面没有项目，可以直接停用。"
      }</p>${
        activeKids
          ? '<button class="btn" type="button" disabled>停用</button>'
          : cat.count
            ? `<div class="ed-pair"><button class="btn btn--select" type="button" data-act="pick-target">\
<span data-target-label>搬到哪个分类</span>${icon("chevronDown")}</button><button class="btn" type="button" data-act="disable" disabled>搬走并停用</button></div>`
            : '<button class="btn" type="button" data-act="disable">停用</button>'
      }</div>${
        cat.id === "other"
          ? '<div class="ed-line"><p><b>删除</b>「其他」是放不进别处的项目的去处，删别的分类时项目也往这里放，所以它不能删。</p></div>'
          : `<div class="ed-line" data-delete><p><b>删除</b>${
              kids.length
                ? `下面还有 ${kids.length} 个子分类，要先删掉或停用它们。`
                : `${
                    cat.count
                      ? `里面的 \
${cat.count} 个项目会移到「其他」，收藏不会丢。`
                      : "里面没有项目。"
                  }删了不能恢复。`
            }</p><button class="btn btn--danger" type="button" \
data-act="delete"${kids.length ? " disabled" : ""}>删除…</button></div>`
      }`;
  return `<div class="ed-head"><span class="ed-ic tone-${cat.color}" data-ed-icon>${categoryIcon(cat.icon)}</span>\
<input class="ed-name" type="text" value="${escapeHtml(cat.name)}" maxlength="${MAX_NAME}" aria-label="分类名称" autocomplete="off" \
spellcheck="false" data-field="name"></div>
<p class="ed-sub">${isRoot ? "一级分类" : `子分类，在「${escapeHtml(byId(cat.parent).name)}」下面`}<span class="ed-preview">首页分类条上长这样\
<span class="chip-preview tone-${cat.color}" data-ed-chip>${categoryIcon(cat.icon)}<span>${escapeHtml(cat.name)}</span><i>${count}</i></span></span></p>
<section><h3>颜色</h3><div class="swatches" role="radiogroup" aria-label="颜色">${swatches}</div></section>
<section><h3>图标</h3><div class="iconset tone-${cat.color}" role="radiogroup" aria-label="图标" data-ed-iconset>${icons}</div></section>
<section><h3>分类说明<small>写给整理收藏的 AI 看：什么样的项目放这里</small></h3>
  <textarea class="textarea" rows="4" maxlength="${MAX_NOTE}" placeholder="比如：凡是给 AI 助手用的技能包，不管什么领域，一律放这里。" aria-label="分类说明" data-field="note">\
${escapeHtml(cat.note)}</textarea>
  <p class="field-foot"><span>写了「一律」的，优先于按领域分。</span><span class="counter" data-counter>${cat.note.length} / ${MAX_NOTE}</span></p>
</section>
${
  isRoot && cat.enabled
    ? `<section><h3>子分类<small>分类最多两级</small></h3>${
        kids.length
          ? `<ul class="kid-list">${kids
              .map(
                (
                  kid
                ) => `<li><button class="kid" type="button" data-open="${escapeHtml(kid.id)}">\
${toneIcon(kid)}<span class="cut">${escapeHtml(kid.name)}</span>${kid.enabled ? "" : '<span class="pill">已停用</span>'}<i>\
${kid.count}</i>${icon("chevronRight", "icon row-chev")}</button></li>`
              )
              .join("")}</ul>`
          : ""
      }<form class="inline-add" data-form="add-child"><input class="input" type="text" maxlength="${MAX_NAME}" \
placeholder="加一个子分类，比如「前端」" aria-label="子分类名称" autocomplete="off"><button class="btn" type="submit">添加</button></form></section>`
    : ""
}
${
  cat.enabled
    ? `<section><h3>顺序</h3><div class="order"><button class="btn btn--icon" type="button" data-act="up" aria-label="上移"${index <= 0 ? " disabled" : ""}>\
${icon("arrowUp")}</button><button class="btn btn--icon" type="button" data-act="down" aria-label="下移"${index >= siblings.length - 1 ? " disabled" : ""}>\
${icon("arrowDown")}</button><span>${isRoot ? "一级分类里" : "同级里"}排第 ${index + 1} 个，共 ${siblings.length} 个</span></div></section>`
    : ""
}
<section class="ed-danger"><h3>${cat.enabled ? "不用它了" : "已停用"}</h3>${danger}</section>`;
}
