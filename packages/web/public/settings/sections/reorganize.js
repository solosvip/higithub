// 重新整理：让 AI 把所有在用的收藏重新整理一遍。两档——全部重新整理、只重挑标签。
// 规矩：开始前写明要整理几个、调用几次；先跑 20 个样品停下给你看；满意了再跑剩下的；
// 随时能停、能继续，关掉页面不丢；没整理成的写明原因，可以单个再试。
// 到哪一步、还剩几个全由服务器说了算，这里只照着画；「先跑 20 个看看」之后那张确认卡是页面自己的。

import { icon } from "../icons.js";
import { coverThumb, escapeHtml, paintBars, toast } from "../kit.js";
import { send, store } from "../store.js";

const modes = {
  all: {
    name: "全部重新整理",
    what: "一句话、摘要、核心能力、什么时候用得上重写一遍；补上「怎么用上」和「别人会怎么叫它」；用途标签按标签表重挑，技术标签重写。",
  },
  tags: {
    name: "只重挑标签",
    what: "只按现在的标签表重挑用途标签，文字一个字不动。改了标签表、收了新标签以后跑它。",
  },
};

let picked = "all";
let confirming = false;

/** 后台走到下一步时，在页面底下说一句；没有新鲜事就不说 */
export function reorganizeNews(before, now) {
  if (!before || !now || before.phase === now.phase) return "";
  if (now.phase === "sampled")
    return `${now.target} 个样品整理好了，看过效果再决定要不要继续。`;
  if (now.phase === "stopped" && now.note) return `重新整理停下了：${now.note}`;
  if (now.phase !== "done") return "";
  const missed = now.failed.length;
  return missed
    ? `重新整理跑完了，${missed} 个没整理成。`
    : "重新整理跑完了，都换上新的了。";
}

export default {
  id: "reorganize",
  label: "重新整理",
  icon: "wand",
  lead: "让 AI 把在用的收藏重新整理一遍。在后台一个个跑，每个项目调用一次基础分析接口；随时能停，关掉页面也不丢。",
  count: () => null,
  flag: ({ reorganize: { run } }) =>
    run?.phase === "sampled" || (run?.phase === "stopped" && run.note) ? 1 : 0,
  status({ reorganize: { run } }) {
    if (!run) return "没有在跑的";
    const { phase, done, target, failed } = run;
    if (phase === "sampling") return `正在跑样品，${done} / ${target}`;
    if (phase === "sampled") return `${target} 个样品好了，等你看`;
    if (phase === "running") return `正在整理，${done} / ${target}`;
    if (phase === "stopped") return `停在 ${done} / ${target}`;
    return `跑完了，${target - failed.length} 个整理好${failed.length ? `，${failed.length} 个没成` : ""}`;
  },

  mount(host, ctx) {
    const { state } = ctx;
    const head = `<div class="sec-head"><p class="lead">${escapeHtml(this.lead)}</p></div>`;
    const act = (name, label, { primary = false, calls = 0 } = {}) =>
      `<button class="btn${primary ? " btn--primary" : ""}" type="button"\
 data-act="${name}">${label}${calls ? `<small>调用 ${calls} 次</small>` : ""}</button>`;

    // ---------- 还没开始：选哪一档，点头才跑 ----------
    function plan() {
      const { counts, sampleSize } = state.reorganize;
      const n = counts[picked];
      const first = Math.min(n, sampleSize);
      const rest = n - first;
      const cards = Object.entries(modes)
        .map(
          ([key, item]) =>
            `<button class="mode${picked === key ? " is-on" : ""}" type="button" role="radio"\
 aria-checked="${picked === key}" data-mode="${key}"><span class="mode-radio"></span>\
<span class="mode-text"><b>${item.name}</b><span>${item.what}</span></span>\
<span class="mode-cost"><b>${counts[key]}</b>\
 个项目<i>·</i>调用基础分析接口 <b>${counts[key]}</b> 次</span></button>`
        )
        .join("");
      const keeps = `<div class="keeps"><h3 class="group-title">不会动的</h3><ul class="keeps-list"><li>${icon("check")}分类、封面、归档状态</li>\
<li>${icon("check")}已归档的 ${state.counts.archived} 个，不整理</li>\
<li>${icon("check")}你手改过的简介和标签</li></ul>\
<p class="note note--warn">${icon("warning")}v0.41.0（2026 年 12 月 9 日）之前手改的简介和标签，网站当时没记下是你改的，这次会被重写。</p></div>`;
      let next;
      if (!n)
        next = `<p class="form-note">标签都是你自己改过的，没有要重挑的。</p>`;
      else if (confirming)
        next = `<div class="callout callout--ask"><p class="callout-title">${rest ? `先跑 ${first} 个样品` : `一共 ${n} 个，一次跑完`}</p><p>${
          rest
            ? `尽量挑不同分类的 ${first} 个，调用基础分析接口 <b>${first} 次</b>。跑完自己停下，你看过满意，再跑剩下的 ${rest} 个。`
            : `调用基础分析接口 <b>${n} 次</b>，跑完就好了。`
        }</p><p>偶尔有写得不合格的，会自动让 AI 重写，那一个会多调用一两次。</p>\
<div class="callout-acts">${act("start", "开始", { primary: true })}${act("cancel", "先不")}</div></div>`;
      else
        next = `<div class="form-acts"><button class="btn btn--primary btn--lg" type="button" data-act="ask">\
${rest ? `先跑 ${first} 个看看` : `整理这 ${n} 个`}</button>\
<span class="form-note">开始前会再跟你确认一次要调用几次。</span></div>`;
      return `<div class="modes" role="radiogroup" aria-label="整理哪些内容">${cards}</div>${keeps}${next}`;
    }

    // ---------- 跑起来以后 ----------
    const bar = (run) =>
      `<div class="track"><i data-run-bar data-scale="${run.target ? run.done / run.target : 1}"></i></div>`;
    const nowText = (run) =>
      run.current
        ? `现在是 <span class="repo">${escapeHtml(run.current.owner)}/${escapeHtml(run.current.name)}</span>`
        : "马上开始…";
    const sheet = (run, { title, count, middle = bar(run), foot, acts }) =>
      `<div class="sheet run"><div class="run-row"><p class="run-title${run.phase === "stopped" ? " is-paused" : ""}">\
${title}<small>${modes[run.mode].name}</small></p>\
<p class="run-count">${count}</p></div>${middle}\
<div class="run-foot"><p class="run-now" data-run-now>${foot}</p><div class="run-acts">${acts}</div></div></div>`;
    const progress = (run) =>
      `<b data-run-n>${run.done}</b><span> / ${run.target}</span>`;

    function samples(run) {
      return `<div class="sheet sampled"><div class="sampled-head"><div><p class="run-title">\
${icon("check")}${run.target} 个样品整理好了<small>${modes[run.mode].name}</small></p>\
<p class="sampled-lead">点一个去首页看它现在的样子。满意了再跑剩下的；不满意就到此为止，\
这 ${run.samples.length} 个已经换成新的了。</p></div>\
<div class="run-acts">${act("finish", "到此为止")}\
${act("continue", `继续剩下的 ${run.total - run.target} 个`, { primary: true, calls: run.total - run.target })}</div></div>
<ul class="sample-grid">${run.samples
        .map(
          (project) =>
            `<li><a class="proj proj--tile" href="/?open=${project.id}">${coverThumb(project)}\
<span class="proj-text"><b>${escapeHtml(project.name)}</b><span>${escapeHtml(project.one)}</span></span></a></li>`
        )
        .join("")}</ul></div>`;
    }

    function misses(run) {
      if (!run.failed.length) return "";
      return `<h3 class="group-title group-title--gap">没整理成的<small>${run.failed.length} 个。它们还是原来的样子，没有被改坏</small></h3>
<ul class="fail-list fail-list--paper">${run.failed
        .map(
          (item) =>
            `<li class="fail-row"><div class="fail-main"><b class="repo">${escapeHtml(item.project.owner)}/${escapeHtml(item.project.name)}</b>\
<p>${escapeHtml(item.reason)}</p></div><button class="btn" type="button" data-retry="${item.id}"${item.retrying ? " disabled" : ""}>\
${item.retrying ? '<span class="spinner"></span>正在再试' : "再试一次<small>调用 1 次</small>"}</button></li>`
        )
        .join("")}</ul>`;
    }

    function progressPage(run) {
      const { phase, done, target, left, total } = run;
      if (phase === "sampling" || phase === "running")
        return `${sheet(run, {
          title: `<span class="spinner"></span>${phase === "sampling" ? "正在整理样品" : "正在整理剩下的"}`,
          count: progress(run),
          foot: nowText(run),
          acts: act("stop", "停下"),
        })}<p class="note">可以离开这一页，也可以关掉网页，它在后台接着跑。${phase === "sampling" && total > target ? `跑完这 ${target} 个会停下等你看。` : ""}</p>${misses(run)}`;
      if (phase === "sampled") return samples(run) + misses(run);
      if (phase === "stopped")
        return `${sheet(run, {
          title: `${icon("pause")}停下了`,
          count: progress(run),
          foot: `${run.note ? `${escapeHtml(run.note)}<br>` : ""}${run.busy ? "手头那个做完就停。" : `已经整理好的 ${done - run.failed.length} 个保持新的样子，剩下的还是原来的。`}`,
          acts:
            act("finish", "到此为止") +
            act("continue", "继续", { primary: true, calls: left }),
        })}${misses(run)}`;
      return `${sheet(run, {
        title: `${icon("check")}跑完了`,
        count: `<b>${target - run.failed.length}</b><span> / ${target} 个整理好</span>`,
        middle: "",
        foot: "想再整理一遍，或者换一档",
        acts: act("finish", "再来一次"),
      })}${misses(run)}`;
    }

    // 只是数字往前走时就地改，不整块重画：转圈不跳、条是滑过去的
    let drawn = "";
    function shape(run) {
      return run
        ? JSON.stringify([
            run.phase,
            run.mode,
            run.target,
            run.failed,
            run.busy,
          ])
        : "";
    }
    function render() {
      const { run } = state.reorganize;
      const next = shape(run);
      if (run && next === drawn) {
        const number = host.querySelector("[data-run-n]");
        if (number) number.textContent = run.done;
        const track = host.querySelector("[data-run-bar]");
        if (track) track.dataset.scale = run.done / run.target;
        if (run.phase === "sampling" || run.phase === "running")
          host.querySelector("[data-run-now]").innerHTML = nowText(run);
        return paintBars(host);
      }
      drawn = next;
      const { chat } = state.interfaces;
      if (run) host.innerHTML = head + progressPage(run);
      else if (!chat.filled && !chat.fromServer)
        host.innerHTML = `${head}<div class="callout callout--ask"><p class="callout-title">要先填基础分析接口</p>\
<p>重新整理每个项目都要调用一次基础分析接口，现在还没填。</p>\
<div class="callout-acts"><button class="btn btn--primary" type="button" data-go="interfaces">去填接口</button></div></div>`;
      else if (!state.counts.active)
        host.innerHTML = `${head}<div class="quiet"><span class="quiet-ic">${icon("check")}</span>\
<p><b>还没有收藏，没有可以整理的。</b>带回星标以后，这里可以把它们重新整理一遍。</p></div>`;
      else host.innerHTML = head + plan();
      paintBars(host);
    }

    async function run(button, path, fields = []) {
      button.disabled = true;
      try {
        await send(`/settings/reorganize/${path}`, { fields });
        store.emit("reorganize");
      } catch (error) {
        toast(error.message);
        if (button.isConnected) button.disabled = false;
      }
    }

    host.addEventListener("click", (event) => {
      const go = event.target.closest("[data-go]");
      if (go) return ctx.go(go.dataset.go);
      const mode = event.target.closest("[data-mode]");
      if (mode) {
        picked = mode.dataset.mode;
        render();
        return host.querySelector(`[data-mode="${picked}"]`).focus();
      }
      const retry = event.target.closest("[data-retry]");
      if (retry) return run(retry, `items/${retry.dataset.retry}/retry`);
      const button = event.target.closest("[data-act]");
      if (!button) return;
      const name = button.dataset.act;
      if (name === "ask" || name === "cancel") {
        confirming = name === "ask";
        render();
        return host
          .querySelector(`[data-act="${confirming ? "start" : "ask"}"]`)
          .focus();
      }
      confirming = false;
      run(button, name, name === "start" ? [["mode", picked]] : []);
    });

    render();
    return {
      refresh(topics) {
        // 后台问进度时，没在跑就不重画，免得正读着、正选着的东西跳一下
        if (topics.has("background") && !state.reorganize.run && !drawn) return;
        render();
      },
    };
  },
};
