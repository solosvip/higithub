// 同步记录：带回 GitHub 上的新星标，和每次带回的底账。
// 原来「同步 Stars」页能做的一样不少：去 GitHub 看一眼（只看，不调用 AI）、带回前先说清数量和要调用几次 AI、
// 后台跑的进度、随时停下和继续、没整理成的写明原因并单个重试（最多 3 次）、每次带回的记录。

import { icon } from "../icons.js";
import { escapeHtml, toast, dayLabel, paintBars } from "../kit.js";
import { state, store, send } from "../store.js";

const stageLabel = {
  github: "读取 GitHub 失败",
  ai: "AI 整理失败",
  save: "保存收藏失败",
};

// 看过一眼、还没决定带不带回的那一份（换块再回来还在）
let found = null;
let checking = false;

export default {
  id: "sync",
  label: "同步记录",
  icon: "sync",
  lead: "去 GitHub 看一眼有没有新星标，带回前会先告诉你要调用几次 AI。这里留着每次带回的记录，没整理成的可以再试。",
  count: () => null,
  flag: (data) => data.sync.failed.filter((item) => item.retries < 3).length,
  status(data) {
    const task = data.sync.task;
    if (task?.phase === "running")
      return `正在带回，${task.progress.succeeded + task.progress.failed} / ${task.progress.total}`;
    if (task?.phase === "stopped")
      return `停在 ${task.progress.succeeded + task.progress.failed} / ${task.progress.total}`;
    const last = data.sync.runs[0];
    if (!last) return "还没同步过";
    const left = data.sync.failed.length;
    return `上次 ${dayLabel(last.day)}，带回 ${last.total} 个${left ? `，${left} 个还没整理成` : ""}`;
  },

  mount(host) {
    const lead = this.lead;
    const stat = (label, value) =>
      `<div><dt>${label}</dt><dd>${value}</dd></div>`;

    function nowBlock() {
      const task = state.sync.task;
      if (checking)
        return `<div class="sheet now"><p class="run-title"><span class="spinner"></span>正在看 GitHub 上的星标…</p><p class="now-text">只是看一眼，不调用 AI。</p></div>`;
      if (task?.phase === "running" || task?.phase === "stopped") {
        const stopped = task.phase === "stopped";
        const { total, waiting, processing, succeeded, failed } = task.progress;
        return `<div class="sheet now"><div class="now-head"><p class="run-title${stopped ? " is-paused" : ""}">${stopped ? icon("pause") : '<span class="spinner"></span>'}${stopped ? "停下了" : "正在带回并整理"}</p><div class="run-acts">${stopped ? '<button class="btn btn--primary" type="button" data-act="resume">继续</button>' : '<button class="btn" type="button" data-act="stop">停下</button>'}</div></div>
<dl class="stats">${stat("一共", total)}${stat("等着", waiting)}${stat("正在整理", processing)}${stat("整理好", succeeded)}${stat("没成", failed)}</dl>
<div class="track"><i data-scale="${total ? (succeeded + failed) / total : 0}"></i></div>
<p class="note">${stopped ? "已经整理好的留在墙上，剩下的随时可以继续。" : "关掉页面也会接着跑；整理好一个，墙上就多一个。"}</p></div>`;
      }
      if (found) {
        const n = found.pendingCount;
        if (!n) {
          return `<div class="sheet now"><div class="now-head"><div><p class="run-title">${icon("check")}没有新星标</p><p class="now-text">GitHub 上的 ${found.totalCount} 个星标都已经在这里了。${found.archived.length ? `另有 ${found.archived.length} 个在 GitHub 取消了星标，已经自动归档。` : ""}</p></div><div class="run-acts"><button class="btn" type="button" data-act="dismiss">好的</button></div></div></div>`;
        }
        return `<div class="sheet now"><div class="now-head"><p class="run-title">GitHub 上有 ${n} 个新星标</p><div class="run-acts"><button class="btn" type="button" data-act="dismiss">先不</button><button class="btn btn--primary" type="button" data-act="start">带回并整理<small>调用 AI ${found.estimatedAiCalls} 次</small></button></div></div>
<dl class="stats">${stat("星标一共", found.totalCount)}${stat("已经在这里", found.existingCount)}${stat("要带回的", n)}${stat("带不回来的", found.unavailableCount)}${stat("要调用 AI", `${found.estimatedAiCalls} 次`)}</dl>
<ul class="incoming">${found.incoming.map((item) => `<li><span class="repo"><i>${escapeHtml(item.full.split("/")[0])}/</i>${escapeHtml(item.full.split("/").slice(1).join("/"))}</span>${item.at ? `<time>${item.at.slice(5, 7)}.${item.at.slice(8, 10)}</time>` : ""}</li>`).join("")}</ul>
<p class="note">已经在这里的不会重复带回，也不会再调用 AI。${found.unavailableCount ? `另有 ${found.unavailableCount} 个星标的仓库已经从 GitHub 上消失，带不回来。` : ""}${found.archived.length ? `在 GitHub 取消了星标的 ${found.archived.length} 个，已经自动归档，列在「已归档」里。` : "在 GitHub 取消了星标的，会自动归档，列在「已归档」里。"}</p></div>`;
      }
      const last = state.sync.runs[0];
      const finished = task?.phase === "finished";
      return `<div class="sheet now"><div class="now-head"><div><p class="run-title">${last ? "想现在就去看看有没有新星标？" : "还没同步过"}</p><p class="now-text">${
        finished && last
          ? `上次带回 ${last.total} 个，整理好 ${last.done} 个。`
          : ""
      }去 GitHub 看一眼只是看，不调用 AI；有新的会先告诉你要调用几次，你点头才开始。</p></div><div class="run-acts"><button class="btn${last ? "" : " btn--primary"}" type="button" data-act="check">${icon("sync")}现在去看一眼</button></div></div></div>`;
    }

    function failedBlock() {
      const failed = state.sync.failed;
      if (!failed.length) return "";
      return `<h3 class="group-title group-title--gap">没整理成的<small>${failed.length} 个。它们还没进墙，可以单个再试，最多试 3 次</small></h3>
<ul class="fail-list fail-list--paper">${failed
        .map(
          (item) =>
            `<li class="fail-row"><div class="fail-main"><b class="repo">${escapeHtml(item.full)}</b><p><span class="fail-stage">${stageLabel[item.stage] ?? "处理失败"}</span>${escapeHtml(item.reason)}</p><small>已经重试 ${item.retries} / 3 次${item.retries >= 3 ? "，试满了。可以到首页把它的链接贴进输入框单独收。" : ""}</small></div><button class="btn" type="button" data-act="retry" data-id="${item.id}"${item.retries >= 3 ? " disabled" : ""}>再试一次<small>调用 AI 1 次</small></button></li>`
        )
        .join("")}</ul>`;
    }

    function runsBlock() {
      const runs = state.sync.runs;
      if (!runs.length) {
        return `<h3 class="group-title group-title--gap">带回的记录</h3><div class="quiet"><span class="quiet-ic">${icon("sync")}</span><p><b>还没有记录。</b>第一次带回星标以后，每一次带回了几个、几个没整理成，都记在这里。</p></div>`;
      }
      const max = Math.max(1, ...runs.map((run) => run.total));
      return `<h3 class="group-title group-title--gap">带回的记录<small>${runs.length} 次，一共整理好 ${runs.reduce((sum, run) => sum + run.done, 0)} 个</small></h3>
<div class="table run-table"><div class="thead" aria-hidden="true"><span>哪天</span><span>带回并整理好</span><span>没整理成</span></div><ul class="rows">${runs
        .map(
          (item) =>
            `<li class="row run-rec"><time>${dayLabel(item.day)}</time><span class="cat-count"><span class="bar"><i data-bar="${Math.max(item.done ? 2 : 0, Math.round((item.done / max) * 100))}"></i></span><b>${item.done}</b></span><span class="${item.failed ? "run-bad" : "run-none"}">${item.failed ? `${item.failed} 个` : "没有"}</span></li>`
        )
        .join("")}</ul></div>`;
    }

    function render() {
      host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(lead)}</p></div>${nowBlock()}${failedBlock()}${runsBlock()}`;
      paintBars(host);
    }

    async function run(button, path, fields = []) {
      button.disabled = true;
      try {
        return await send(path, { fields });
      } catch (error) {
        toast(error.message);
        return null;
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    }

    host.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-act]");
      if (!button) return;
      const act = button.dataset.act;
      if (act === "check") {
        checking = true;
        render();
        const data = await run(button, "/imports/preview");
        checking = false;
        if (data) found = { ...data.preview, archived: data.archived };
        store.emit("sync", "archive");
        return;
      }
      if (act === "dismiss") {
        found = null;
        return render();
      }
      if (act === "start") {
        if (!(await run(button, "/imports/start", [["previewId", found.id]])))
          return;
        found = null;
        store.emit("sync");
        return toast("开始带回了。关掉页面也会接着跑。");
      }
      if (act === "stop" || act === "resume") {
        if (await run(button, `/imports/${act}`)) store.emit("sync");
        return;
      }
      if (act === "retry") {
        if (await run(button, `/imports/items/${button.dataset.id}/retry`)) {
          store.emit("sync");
          toast("排上了，整理好就会出现在墙上。");
        }
      }
    });

    render();
    return {
      refresh(topics) {
        if (topics.has("sync") || topics.has("background")) render();
      },
    };
  },
};
