// 标签旁边那一栏长什么样：改一个标签，或者把几个并成一个。只管拼出来，点了做什么在 tag-edit.js。

import { icon } from "./icons.js";
import { escapeHtml, coverThumb } from "./kit.js";
import { state } from "./store.js";
import { homeSearch } from "./topbar.js";

const MAX_NAME = state.limits.tagName;
const MAX_NOTE = state.limits.tagNote;

export function singleHtml(tag) {
  return `<div class="ed-head"><span class="ed-ic ed-ic--plain">${icon("tag")}</span>\
<input class="ed-name" type="text" value="${escapeHtml(tag.name)}" maxlength="${MAX_NAME}" aria-label="标签名称" autocomplete="off" \
spellcheck="false" data-field="name"></div>
<p class="ed-sub">用途标签，现在贴在 ${tag.count} 个项目上</p>
<section><h3>写给 AI 的说明<small>整理收藏的 AI 照着判断：什么样的项目贴它</small></h3>
  <textarea class="textarea" rows="3" maxlength="${MAX_NOTE}" placeholder="比如：能直接装进 AI 助手、给它加新本事的，贴这个。" aria-label="写给 AI 的说明" data-field="note">\
${escapeHtml(tag.note)}</textarea>
  <p class="field-foot"><span>不写也行，AI 就只看名字。</span><span class="counter" data-counter>${tag.note.length} / ${MAX_NOTE}</span></p>
</section>
<section><h3>贴着它的项目${tag.count > tag.samples.length ? `<small>先看 ${tag.samples.length} 个</small>` : ""}</h3>${
    tag.samples.length
      ? `<ul class="proj-list">${tag.samples
          .map(
            (
              project
            ) => `<li><a class="proj" href="${homeSearch(project.name)}">\
${coverThumb(project)}<span class="proj-text"><b>${escapeHtml(project.name)}</b><span>${escapeHtml(project.one)}</span></span></a></li>`
          )
          .join("")}</ul>`
      : '<p class="ed-text">还没有项目贴它。整理新收藏时 AI 会把它当成可以挑的一个；想让老收藏也挑一遍，跑一次「只重挑标签」。</p>'
  }</section>
<section class="ed-danger"><h3>不要它了</h3>
  <div class="ed-line"><p><b>并入另一个</b>它从表里消失，贴着它的 ${tag.count} 个项目改贴你选的那个标签。</p><div class="ed-pair">\
<button class="btn btn--select" type="button" data-act="pick-target"><span data-target-label>并到哪个标签</span>${icon("chevronDown")}\
</button><button class="btn" type="button" data-act="fold-into" disabled>并入</button></div></div>
  <div class="ed-line" data-delete><p><b>删除</b>从表里拿掉，${tag.count ? `${tag.count} 个项目上的这个标签一起去掉，这些项目别的标签不动。` : "没有项目受影响。"}</p>\
<button class="btn btn--danger" type="button" data-act="delete">删除…</button></div>
</section>`;
}

/** @param mode  这一栏现在怎么摆：dock / inline / 别的 */
export function mergeHtml(tags, keep, custom, mode) {
  const sum = tags.reduce((total, tag) => total + tag.count, 0);
  const final = custom.trim() || keep;
  const gone = tags
    .filter((tag) => tag.name !== final)
    .map((tag) => `「${escapeHtml(tag.name)}」`);
  // 表在哪边跟着排法走：右栏开着时表在左边，就地展开时表在上面；手机上整屏盖住了表，就不提
  const where = { dock: "左边", inline: "上面" }[mode] ?? "";
  return `<div class="ed-head"><span class="ed-ic ed-ic--plain">${icon("merge")}</span><p class="ed-title">把 ${tags.length} 个标签并成一个</p></div>
<p class="ed-sub">它们现在一共贴了 ${sum} 次</p>
<section><h3>留哪个名字</h3><div class="keep" role="radiogroup" aria-label="留哪个名字">${tags
    .map(
      (tag) =>
        `<button class="tagchip tagchip--pick${!custom.trim() && keep === tag.name ? " is-on" : ""}" type="button" \
role="radio" aria-checked="${!custom.trim() && keep === tag.name}" data-keep="${escapeHtml(tag.name)}"><span>\
${escapeHtml(tag.name)}</span><i>${tag.count}</i></button>`
    )
    .join("")}</div>
  <label class="field"><span class="field-label">或者起一个新名字</span><input class="input" type="text" maxlength="${MAX_NAME}" \
value="${escapeHtml(custom)}" placeholder="不填就用上面选中的那个" autocomplete="off" spellcheck="false" data-field="custom"></label>
</section>
<section><h3>并了以后</h3><p class="ed-text" data-result>${gone.join("")}从表里消失，贴着它们的项目改贴「${escapeHtml(final)}」。同一个项目原来同时贴着其中几个的，只留一个。</p></section>
${where ? `<p class="ed-hint">想少并一个：在${where}的表里再点它一下。</p>` : ""}`;
}
