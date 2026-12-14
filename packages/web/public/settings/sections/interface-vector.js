// 接口 → 向量：老收藏的向量算到哪了。要花他的额度，所以先说清要算几个，点了头才开始。
// 只管画这一格；点了按钮做什么在 interfaces.js。

import { icon } from "../icons.js";
import { escapeHtml } from "../kit.js";

const act = (name, label, primary = false) =>
  `<button class="btn${primary ? " btn--primary" : ""}" type="button" data-act="${name}">${label}</button>`;

/** 头上那一行的状态，没什么要说的返回空 */
export function vectorState({ progress }) {
  if (progress?.phase === "running")
    return `正在补算 ${progress.ready} / ${progress.total}`;
  if (progress?.phase === "stopped") return "补算停下了";
  if (progress?.phase === "ask") return "已填，老收藏还没算";
  return "";
}

/** @param later 他点了「以后再说」：这一格收成一句话，想算的时候再点 */
export function vectorPanel({ filled, progress }, later) {
  if (!filled)
    return `<div class="callout callout--idle"><p class="callout-title">填了会怎样</p>\
<p>新收的、同步进来的、重新整理过的，各算一次向量，存在网站自己的数据库里，不另装别的东西。\
老收藏会先告诉你要算几个，你点头才开始。</p>\
<p>花费很少：每个项目只算一次，之后每搜一次只算你打的那一句。</p></div>`;

  const { phase, total, ready, rejected, calls, reason, changedModel } =
    progress;
  const left = total - ready;
  const raw = reason ? `<p class="callout-raw">${escapeHtml(reason)}</p>` : "";

  if (phase === "ask" && later)
    return `<div class="callout callout--idle"><p class="callout-title">老收藏还没补算</p>\
<p>${left} 个收藏还没有向量，「意思相近的」里暂时不会有它们。</p>\
<div class="callout-acts">${act("backfill", "现在补算")}</div></div>`;
  if (phase === "ask")
    return `<div class="callout callout--ask"><p class="callout-title">${
      changedModel
        ? `换了模型，${left} 个收藏要重新算`
        : `有 ${left} 个老收藏还没算向量`
    }</p>\
<p>大约要调用向量接口 <b>${calls} 次</b>，在后台一批批算，关掉页面也不会丢。算完之前，搜索照常用拆词去对。</p>${raw}\
<div class="callout-acts">${act("backfill", "开始补算", true)}${act("backfill-later", "以后再说")}</div></div>`;
  if (phase === "running")
    return `<div class="callout"><p class="callout-title"><span class="spinner"></span>正在补算向量\
<span class="callout-n"><b data-backfill-ready>${ready}</b> / ${total}</span></p>\
<div class="track"><i data-backfill-bar data-scale="${ready / total}"></i></div><p>关掉页面也会接着算。</p></div>`;
  if (phase === "stopped")
    return `<div class="callout callout--failed"><p class="callout-title">${icon("warning")}算到 ${ready} / ${total} 停下了</p>\
${raw}<div class="callout-acts">${act("backfill", "接着算")}</div></div>`;
  if (!total)
    return `<div class="callout callout--idle"><p class="callout-title">现在还没有收藏</p>\
<p>以后收进来的，会各算一次向量。</p></div>`;
  return `<div class="callout callout--ok"><p class="callout-title">${icon("check")}${total - rejected} 个收藏都有向量了</p>\
<p>搜索时先出拆词对上的，意思相近的随后补在后面。以后换了模型，要全部重算一遍，会先问你。</p>${
    rejected
      ? `<p>另外 ${rejected} 个接口不收（多半是文字太长），它们只能按字面找到。</p>`
      : ""
  }</div>`;
}

/** 只是数字往前走的，原地改数字和进度条，不整格重画，条子才会顺着滑过去 */
export function advance(panel, { progress }) {
  const ready = panel.querySelector("[data-backfill-ready]");
  if (progress?.phase !== "running" || !ready) return false;
  ready.textContent = progress.ready;
  panel.querySelector("[data-backfill-bar]").dataset.scale =
    progress.ready / progress.total;
  return true;
}
