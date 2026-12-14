// 预览栏里的内容长什么样：只管拼出来，点了以后做什么在 inspector.js。

import { coverHtml } from "./cover.js";
import { ago, dateLabel, previewTags, starsLabel } from "./data.js";
import { categoryIcon, icon } from "./icons.js";
import { faceHtml } from "./people.js";
import { escapeHtml, highlight } from "./search.js";

const list = (items, pieces) =>
  `<ul class="insp-list">${items.map((text) => `<li>${highlight(text, pieces)}</li>`).join("")}</ul>`;

function ownerLine(item) {
  const bits = [
    `<span class="insp-who">${item.face ? `<img src="${escapeHtml(item.face)}" alt="" width="18" height="18" loading="lazy">` : ""}${escapeHtml(item.owner)}\
</span>`,
    `<span class="insp-stars">${icon("starOutline")}${starsLabel(item.stars ?? 0)}</span>`,
    item.lang ? `<span>${escapeHtml(item.lang)}</span>` : "",
    item.license ? `<span>${escapeHtml(item.license)}</span>` : "",
  ].filter(Boolean);
  return `<p class="insp-owner">${bits.join("<i>·</i>")}</p>`;
}

function coverStatusHtml(item, coverState) {
  const task = coverState?.task;
  if (!task || coverState.id !== item.id) return "";
  if (task.status === "processing")
    return `<p class="insp-note" role="status"><i class="spinner" aria-hidden="true"></i>${task.regenerate ? "正在让 AI 画封面，好了会自动换上" : "正在找封面，好了会自动换上"}</p>`;
  if (task.status === "waiting")
    return `<p class="insp-note" role="status">封面在排队，轮到了会自动画好。</p>`;
  if (task.status === "failed")
    return `<p class="insp-note insp-note--error" role="status">封面没生成成功：${escapeHtml(task.errorMessage ?? "原因不明")}</p>`;
  return "";
}

function tagButtons(tags, pieces) {
  return tags
    .map(
      (tag) =>
        `<button class="tag" type="button" data-tag="${escapeHtml(tag)}">${highlight(tag, pieces)}</button>`
    )
    .join("");
}

function usageHtml({ forms, selfHost, needsKey }, pieces) {
  const row = (label, text) =>
    `<div><dt>${label}</dt><dd>${highlight(text, pieces)}</dd></div>`;
  return `<section><h3>怎么用上</h3><dl class="insp-facts">${row("是什么", forms.join("、"))}\
${row("部署", selfHost ? "要自己部署" : "不用")}${row("密钥", needsKey ? "要填密钥" : "不用")}</dl></section>`;
}

/** 朋友页：是谁收藏的；几位都有时，下面的内容和日期是打头那一位的 */
function friendsLine(item) {
  if (!item.by) return "";
  const [first, ...others] = item.by;
  const also = others.length
    ? `<i>·</i><span>${escapeHtml(others.map(({ name }) => name).join("、"))}也有</span>`
    : "";
  return `<p class="insp-meta insp-friend">${faceHtml(first)}<b>${escapeHtml(first.name)}</b>收藏的${also}</p>`;
}

/** 一个整理好的项目：是什么、能做什么、标签、相近的 */
export function bodyHtml(item, { db, context, coverState }) {
  const pieces = context.hit?.pieces ?? null;
  const starred = `<time datetime="${escapeHtml(item.at)}">${dateLabel(item.date)}</time>${item.atKind === "star" ? " 点的星" : " 收进来"}\
<i>·</i>${ago(item.date, db.today)}`;
  const cat = item.category;
  const tags = previewTags(item);
  const snippet = context.hit?.snippet;
  const matched = snippet
    ? `<p class="insp-hit"><b>对上了${snippet.label ? `「${escapeHtml(snippet.label)}」` : ""}</b>${highlight(snippet.text, pieces)}</p>`
    : "";
  const archived = item.archivedOnGitHub
    ? "<div><dt>状态</dt><dd>作者已在 GitHub 上归档</dd></div>"
    : "";
  const pasted =
    item.source === "manual" ? "<div><dt>来源</dt><dd>手动收藏</dd></div>" : "";
  const sections = [
    item.sum
      ? `<section><h3>是什么</h3><p>${highlight(item.sum, pieces)}</p></section>`
      : "",
    item.caps?.length
      ? `<section><h3>能做什么</h3>${list(item.caps, pieces)}</section>`
      : "",
    item.scenes?.length
      ? `<section><h3>什么时候用得上</h3>${list(item.scenes, pieces)}</section>`
      : "",
    // 「怎么用上」「别人会怎么叫它」v0.43.0 之前整理的没有，没有时不显示
    item.usage ? usageHtml(item.usage, pieces) : "",
    item.aliases?.length
      ? `<section><h3>别人会怎么叫它</h3><p>${highlight(item.aliases.join("、"), pieces)}</p></section>`
      : "",
    // 用途和技术标签放进同一组，靠同一个间距换行（分两组时两排之间会贴在一起）
    tags.length
      ? `<section><h3>标签<small>点一个，找同样标签的</small></h3><div class="insp-tags">${tagButtons(tags, pieces)}</div></section>`
      : "",
    `<section><h3>GitHub 上的原话</h3><p class="insp-desc">${highlight(item.desc || "没有写简介", pieces)}</p><dl class="insp-facts">\
${
  item.pushed
    ? `<div><dt>最近更新</dt><dd>${dateLabel(new Date(item.pushed))}\
</dd></div>`
    : ""
}${archived}${pasted}</dl></section>`,
    context.related?.length
      ? `<section><h3>和它相近的</h3><div class="insp-related">${context.related
          .map(
            ({ item: other, why }) =>
              `<button class="rel" type="button" data-pick="${other.id}"><span class="rel-cover">${coverHtml(other)}</span>\
<span class="rel-text"><b>${escapeHtml(other.name)}</b><span>${escapeHtml(other.one ?? "")}</span><small>${escapeHtml(why)}</small></span></button>`
          )
          .join("")}</div></section>`
      : "",
  ];
  return `${friendsLine(item)}<p class="insp-meta"><span class="tile-cat tone-${escapeHtml(cat?.color ?? "gray")}"><i class="dot"></i>\
${escapeHtml(db.categoryPath(cat))}</span><i>·</i>${starred}</p><h2 class="insp-name">${highlight(item.name, pieces)}</h2>\
${ownerLine(item)}<p class="insp-one">${highlight(item.one ?? "", pieces)}</p>${coverStatusHtml(item, coverState)}${matched}${sections.join("")}`;
}

/** 底下那排按钮 */
export function footHtml(item) {
  const github = `<a class="btn btn--primary btn--lg insp-go" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">\
${icon("github")}<span>打开 GitHub</span><kbd>⌘↵</kbd></a>`;
  const copy = `<button class="btn btn--lg btn--icon" type="button" data-act="copy" aria-label="复制链接" title="复制链接">${icon("link")}</button>`;
  // 朋友的收藏：看上了就照搬一份，别的不能改
  if (item.by) {
    const collect = item.mine
      ? `<a class="btn btn--lg insp-collect" href="/?open=${item.mine}" title="去我的星标里看它">${icon("check")}<span>已收藏</span></a>`
      : `<button class="btn btn--lg insp-collect" type="button" data-act="collect" title="直接用朋友整理好的，不调用 AI">${icon("plus")}<span>我也收藏</span></button>`;
    return `${github}${collect}${copy}`;
  }
  // 还没入库的没有简介、封面、分类可改
  if (item.pending) return `${github}${copy}`;
  return `${github}${copy}<button class="btn btn--lg btn--icon" type="button" data-act="more" aria-label="更多操作" \
aria-haspopup="menu" aria-expanded="false" title="改简介、换封面、移分类、归档">${icon("more")}</button>`;
}

/** 「⋯」菜单 */
export function menuHtml(item, { db, coverState }) {
  const sources = coverState?.id === item.id ? coverState.sources : null;
  const task = coverState?.id === item.id ? coverState.task : null;
  const pending = task?.status === "processing" || task?.status === "waiting";
  const uploaded = sources?.[0] === "upload";
  const coverItems = [];
  coverItems.push(
    `<button class="menu-item" type="button" role="menuitem" data-act="upload">${icon("image")}<span>上传封面</span></button>`
  );
  if (sources == null) {
    coverItems.push(`<p class="menu-note">正在看封面的情况…</p>`);
  } else {
    if (uploaded)
      coverItems.push(
        `<button class="menu-item" type="button" role="menuitem" data-act="remove-upload">${icon("restore")}<span>恢复默认封面</span></button>`
      );
    if (!uploaded && !pending) {
      coverItems.push(
        coverState.canGenerate
          ? `<button class="menu-item" type="button" role="menuitem" data-act="regenerate">${icon("sync")}<span>重新生成封面</span><small>调用生图接口 1 次</small></button>`
          : `<a class="menu-item" role="menuitem" href="/settings/data#cover-generation">${icon("sync")}<span>重新生成封面要先填好生图接口</span></a>`
      );
    }
    if (sources[0] === "ai" && sources.length > 1)
      coverItems.push(
        `<button class="menu-item" type="button" role="menuitem" data-act="use-original">${icon("restore")}<span>换回原来的封面</span></button>`
      );
  }
  const categories = db.menuCategories
    .map(
      (cat) =>
        `<button class="menu-item tone-${escapeHtml(cat.color)}${cat.id === item.cat ? " is-on" : ""}${cat.parent ? " menu-item--child" : ""}" \
type="button" role="menuitemradio" aria-checked="${cat.id === item.cat}" data-cat="${escapeHtml(cat.id)}">${categoryIcon(cat)}\
<span>${escapeHtml(cat.name)}</span>${cat.id === item.cat ? icon("check") : ""}</button>`
    )
    .join("");
  return `<div role="menu" aria-label="更多操作"><button class="menu-item" type="button" role="menuitem" data-act="edit">\
${icon("edit")}<span>改简介和标签</span></button><div class="menu-sep"></div>${coverItems.join("")}<div class="menu-sep"></div>\
<p class="menu-title">移到别的分类</p>${categories}<div class="menu-sep"></div><form action="/collections/${item.id}/reorganize" method="post">\
<button class="menu-item" type="submit" role="menuitem">${icon("sync")}<span>让 AI 重新整理</span><small>先出预览，确认了才替换</small></button></form>\
<button class="menu-item" type="button" role="menuitem" data-act="archive">${icon("archive")}<span>归档：不再出现在墙上</span></button></div>`;
}

// 还没整理好（或没整理成）的：只有 GitHub 上的原话，说清到哪了、能做什么
export function pendingHtml(item, db) {
  const starred = `<time datetime="${escapeHtml(item.at)}">${dateLabel(item.date)}</time> 点的星<i>·</i>${ago(item.date, db.today)}`;
  const retry = item.retriesLeft
    ? `<button class="btn" type="button" data-act="retry">${icon("sync")}<span>再试一次</span><small>调用 AI 接口 1 次</small></button>`
    : `<p>已经试过 3 次，先放着。它会一直留在墙上。</p>`;
  const box = {
    waiting: `<p>排着队，轮到它就开始整理。</p>`,
    processing: `<p class="insp-wait"><i class="spinner" aria-hidden="true"></i>正在让 AI 整理，好了会自动换上。</p>`,
    paused: `<p>整理停下了，还没轮到它。</p><button class="btn" type="button" data-act="continue">${icon("sync")}<span>接着整理</span></button>`,
    failed: `<p class="insp-state-head">${icon("warning")}没整理成</p><p>${escapeHtml(item.error ?? "原因不明")}</p>\
<p class="insp-state-aside">项目已经带回来了，只是还没有中文简介和分类，现在只能按名字和 GitHub 上的原简介搜到它。</p>${retry}`,
  }[item.pending];
  return `<p class="insp-meta"><span>还没整理</span><i>·</i>${starred}</p><h2 class="insp-name">${escapeHtml(item.name)}</h2>\
${ownerLine(item)}<p class="insp-one insp-one--original">${escapeHtml(item.one)}</p><div class="insp-state" role="status">${box}</div>`;
}
