// 首页的「带回来」：打开时看一眼 GitHub 有没有新星标（只读，不调用 AI），右上角用一个提示
// 说清现在是哪回事；点头以后跟着后台的进度，把结果交给页面去摆。页面怎么摆在 main.js。

import { api } from "./api.js";
import { chipState } from "./arrivals.js";
import { dateLabel } from "./data.js";
import { icon } from "./icons.js";
import { openPopover } from "./popover.js";
import { escapeHtml } from "./search.js";
import { toast } from "./toast.js";

const POLL_MS = 2500;

/**
 * @param button      顶栏里的提示
 * @param initial     页面里带的进度（SyncState）
 * @param rids        页面手上已经有的仓库编号
 * @param quiet       () => 页面正中已经在说这件事时，提示不出声
 * @param onState     进度变了
 * @param onArchived  看一眼时发现取消了星标、已经归档的；返回从墙上撤下了几个
 * @param onNews      看到新星标的情况了（或者没看成）
 */
export function createSync({
  button,
  initial,
  rids,
  today,
  aiReady,
  quiet,
  onState,
  onArchived,
  onNews,
}) {
  let state = initial;
  let ready = aiReady;
  let news = null;
  let archived = [];
  let unavailable = 0;
  let checkError = "";
  let checking = false;
  let busy = false;
  let timer = 0;
  let closePopover = null;
  let openKind = "";
  let closeNotice = null;
  const known = new Set(rids);
  /** 封面还在找的先不记下，下次接着要 */
  const remember = (entries) => {
    for (const entry of entries) {
      if (!entry.item) continue;
      if (entry.coverPending) known.delete(entry.rid);
      else known.add(entry.rid);
    }
  };
  remember(state.entries);

  // 第一次同步的横幅还挂着时，它带回来的哪些没整理成、哪些停下了由它说，提示不重复
  const apart = () =>
    state.entries.filter((entry) => !state.firstRun || !entry.firstRun);
  // 收进墙里又试满了次数的，提示不再一直挂着；卡片上照样写着原因
  const failedEntries = () =>
    apart().filter(
      (entry) =>
        entry.status === "failed" &&
        !(entry.onWall && !entry.pending.retriesLeft)
    );
  const pausedCount = () =>
    apart().filter((entry) => entry.pending?.paused).length;

  const kindNow = () =>
    chipState({
      working: state.working,
      news,
      failed: failedEntries().length,
      paused: pausedCount(),
      archived: archived.length,
      checkError,
      firstRun: firstRunPhase(),
    });
  const firstRunPhase = () => {
    const run = state.firstRun;
    if (!run || run.done >= run.total) return null;
    return run.running ? "running" : "paused";
  };

  // ---------- 提示 ----------
  function paint() {
    const chip = quiet() ? { kind: "hidden" } : kindNow();
    button.hidden = chip.kind === "hidden";
    button.className = `sync sync--${chip.kind}`;
    const html = {
      working: () =>
        `${icon("sync")}<span>正在整理</span><b>${chip.done} / ${chip.total}</b>`,
      new: () =>
        `<i class="sync-dot" aria-hidden="true"></i><span>GitHub 上有</span><b>${chip.count}</b><span>个新星标</span>`,
      failed: () =>
        `${icon("warning")}<b>${chip.count}</b><span>个没整理成</span>`,
      paused: () =>
        `${icon("sync")}<span>还有</span><b>${chip.count}</b><span>个没整理</span>`,
      archived: () =>
        `${icon("archive")}<span>归档了</span><b>${chip.count}</b><span>个</span>`,
      error: () => `${icon("warning")}<span>没看成 GitHub</span>`,
      idle: () => `${icon("check")}<span>已经是最新</span>`,
    }[chip.kind];
    const next = html ? html() : "";
    if (button.dataset.html !== next) {
      button.dataset.html = next;
      button.innerHTML = next;
    }
    const label = {
      working: `正在整理 ${chip.done} / ${chip.total}`,
      new: `GitHub 上有 ${chip.count} 个新星标`,
      failed: `${chip.count} 个没整理成`,
      paused: `还有 ${chip.count} 个没整理`,
      archived: `归档了 ${chip.count} 个取消星标的`,
      error: "没看成 GitHub",
      idle: "已经是最新",
    }[chip.kind];
    if (label) button.setAttribute("aria-label", label);
    // 开着的进度浮层跟着走
    if (openKind === "working") {
      const title = document.querySelector(".pop--sync .pop-title");
      if (title && chip.kind === "working")
        title.textContent = `正在整理 ${chip.done} / ${chip.total}`;
      else closePopover?.();
    }
  }

  // ---------- 浮层 ----------
  const day = (iso) => {
    if (!iso) return "";
    const date = new Date(iso);
    const label = dateLabel(date);
    return date.getFullYear() === today.getFullYear()
      ? label.slice(5)
      : label.slice(0, 7);
  };
  const repoName = (full) => {
    const [owner = "", name = ""] = full.split("/");
    return `<span class="pop-repo"><i>${escapeHtml(owner)}/</i>${escapeHtml(name)}</span>`;
  };
  // 每个仓库名连着后面的标点是一整块，换行时整块挪，不从名字中间折开
  const archivedHtml = () => {
    if (!archived.length) return "";
    const names = archived.slice(0, 5).map((item) => escapeHtml(item.full));
    const end = `${archived.length > 5 ? " 等" : ""}。`;
    return `<p class="pop-aside">取消了星标的 ${archived.length} 个已经自动归档：${names
      .map(
        (name, index) =>
          `<span class="pop-name">${name}${index < names.length - 1 ? "、" : end}</span>`
      )
      .join("")}<a href="/settings#/archive">去已归档看看</a></p>`;
  };
  const unavailableHtml = () =>
    unavailable
      ? `<p class="pop-aside">另有 ${unavailable} 个星标的仓库是私有的或已经从 GitHub 上消失，带不回来。</p>`
      : "";
  // 打头的按钮一律带边框：无边框的打头时，字会比上面的正文缩进一截
  const actions = (first, ...rest) =>
    `<div class="pop-actions">${[first.replace(" btn--ghost", ""), ...rest].join("")}</div>`;
  const act = (name, text, primary = false) =>
    `<button class="btn ${primary ? "btn--primary" : "btn--ghost"}" type="button" data-act="${name}">${text}</button>`;
  const toInterfaces = `<a class="btn btn--primary" href="/settings#/interfaces">先填 AI 接口</a>`;

  const popovers = {
    new: () => ({
      label: "带回新星标",
      html: `<h2 class="pop-title">带回 ${news.length} 个新星标</h2><ul class="pop-repos pop-list">${news
        .map(
          (item) =>
            `<li>${item.face ? `<img src="${escapeHtml(item.face)}" alt="" width="20" height="20" loading="lazy">` : `<i class="pop-face"></i>`}${repoName(item.full)}<time>${day(item.at)}</time></li>`
        )
        .join(
          ""
        )}</ul><p class="pop-cost">整理它们要调用你的 <span class="clause">AI 接口 <b>${news.length} 次</b></span>：读 README，<span class="clause">写中文简介、</span>分类、打标签。封面不调用生图接口。</p><p class="pop-aside">${ready ? "每个项目 1 次；AI 返回出错时会自动重试，那样会多几次。" : "还没填 AI 接口，填好才能整理。"}</p>${unavailableHtml()}${archivedHtml()}${actions(ready ? act("bring", "带回并整理", true) : toInterfaces, act("close", "先不"))}`,
    }),
    working: () => ({
      label: "整理进度",
      html: `<h2 class="pop-title">正在整理 ${state.working.done} / ${state.working.total}</h2><p class="pop-cost">整理好一个，墙上就落一个。关掉页面也会接着做。</p>${actions(act("stop", "先停下"), `<a class="btn btn--ghost" href="/settings#/sync">同步记录</a>`)}`,
    }),
    failed: () => ({
      label: "没整理成的项目",
      html: `<h2 class="pop-title">${failedEntries().length} 个没整理成</h2><ul class="pop-list pop-failed">${failedEntries()
        .map(
          (entry) =>
            `<li><div>${repoName(`${entry.pending.owner}/${entry.pending.name}`)}<p>${escapeHtml(entry.pending.error ?? "原因不明")}</p></div>${entry.pending.retriesLeft ? `<button class="btn" type="button" data-retry="${entry.itemId}">再试一次</button>` : `<small>已试 3 次</small>`}</li>`
        )
        .join(
          ""
        )}</ul><p class="pop-aside">再试一次调用 AI 接口 1 次。</p>${actions(`<a class="btn btn--ghost" href="/settings#/sync">同步记录</a>`)}`,
    }),
    paused: () => ({
      label: "停下的整理",
      html: `<h2 class="pop-title">还有 ${pausedCount()} 个没整理</h2><p class="pop-cost">上次停下了。接着整理要调用你的 <span class="clause">AI 接口 <b>${pausedCount()} 次</b></span>。</p>${actions(ready ? act("continue", "接着整理", true) : toInterfaces, `<a class="btn btn--ghost" href="/settings#/sync">同步记录</a>`)}`,
    }),
    archived: () => ({
      label: "自动归档的项目",
      html: `<h2 class="pop-title">归档了 ${archived.length} 个取消星标的</h2><ul class="pop-repos pop-list">${archived
        .map((item) => `<li>${repoName(item.full)}</li>`)
        .join(
          ""
        )}</ul><p class="pop-aside">它们不再出现在墙上，在「已归档」里随时能恢复。</p>${actions(`<a class="btn btn--primary" href="/settings#/archive">去已归档看看</a>`, act("close", "知道了"))}`,
    }),
    error: () => ({
      label: "没看成 GitHub",
      html: `<h2 class="pop-title">没看成 GitHub</h2><p class="pop-cost">${escapeHtml(checkError)}</p>${actions(act("recheck", "再看一次", true))}`,
    }),
    idle: () => ({
      label: "同步状态",
      html: `<h2 class="pop-title">已经是最新</h2><p class="pop-cost">打开首页时会自动看一眼 GitHub 有没有新星标，只看不调用 AI。要带回来时会先说要调用几次。</p>${unavailableHtml()}${actions(act("recheck", "再看一次"))}`,
    }),
  };

  function open() {
    if (closePopover) return closePopover();
    const { kind } = kindNow();
    const content = popovers[kind]?.();
    if (!content) return;
    openKind = kind;
    // 手机上浮层贴底，归档那条气泡会盖住它的按钮
    closeNotice?.();
    closePopover = openPopover({
      anchor: button,
      className: `pop pop--sync pop--${kind}`,
      label: content.label,
      html: content.html,
      onClose() {
        closePopover = null;
        openKind = "";
      },
      onClick(event, close) {
        const retrying = event.target.closest("[data-retry]");
        if (retrying) {
          close();
          return retry(Number(retrying.dataset.retry));
        }
        const name = event.target.closest("[data-act]")?.dataset.act;
        if (!name) return;
        close();
        if (name === "bring") bring();
        else if (name === "stop") stop();
        // 第一次同步的横幅还挂着时，这里写的次数不含它那几批
        else if (name === "continue") resume(state.firstRun ? "group" : "");
        else if (name === "recheck") check({ force: true });
        else if (kind === "archived") {
          // 看过了，提示就不用再挂着
          archived = [];
          paint();
        }
      },
    });
  }
  button.addEventListener("click", open);

  // ---------- 进度 ----------
  function apply(data) {
    ready = data.aiReady ?? ready;
    if (!data.state) return;
    state = data.state;
    remember(state.entries);
    onState(state);
    paint();
    schedule();
  }

  const live = () =>
    Boolean(state.working) || state.entries.some((entry) => entry.coverPending);

  function schedule() {
    window.clearTimeout(timer);
    if (live() && !document.hidden) timer = window.setTimeout(refresh, POLL_MS);
  }

  async function refresh() {
    window.clearTimeout(timer);
    try {
      apply(await api.importState([...known]));
    } catch {
      // 一时连不上就过一会儿再问
      timer = window.setTimeout(refresh, POLL_MS * 4);
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && live()) refresh();
    else window.clearTimeout(timer);
  });

  /** 一次只办一件，办不成就把原因说出来 */
  async function run(work) {
    if (busy) return false;
    busy = true;
    try {
      await work();
      return true;
    } catch (error) {
      toast(error.message, { hold: 6000 });
      return false;
    } finally {
      busy = false;
    }
  }

  async function check({ force = false } = {}) {
    if (checking) return;
    checking = true;
    try {
      const data = await api.checkStars(force);
      ready = data.aiReady;
      news = data.news.items;
      unavailable = data.news.unavailable;
      checkError = "";
      if (data.news.archived.length) {
        archived = data.news.archived;
        const removed = onArchived(archived);
        // 提示自己正写着「归档了」时不再弹第二遍
        if (removed && (quiet() || kindNow().kind !== "archived"))
          closeNotice = toast(
            `GitHub 上取消了星标的 ${removed} 个，已经自动归档`,
            {
              action: "去看看",
              onAction: () => window.location.assign("/settings#/archive"),
              hold: 6000,
            }
          );
      }
      if (force && !news.length) toast("已经是最新");
    } catch (error) {
      checkError = error.message;
      if (force) toast(error.message, { hold: 6000 });
    } finally {
      checking = false;
    }
    paint();
    onNews();
    // 这一眼可能把墙上取消了星标的占位撤掉了，问一次进度让页面跟上
    if (state.entries.some((entry) => entry.onWall && entry.pending)) refresh();
  }

  function bring() {
    return run(async () => {
      const ids = news.map((item) => item.rid);
      apply(await api.bringStars(ids, [...known]));
      news = [];
      paint();
      onNews();
    });
  }
  function stop() {
    return run(async () => {
      await api.stopImport();
      await refresh();
    });
  }
  /** scope 和「收起」同一套：横幅传 banner、提示传 group，卡片上的不传（全接着） */
  function resume(scope = "") {
    return run(async () => apply(await api.continueImports([...known], scope)));
  }
  function retry(itemId) {
    return run(async () => {
      await api.retryImport(itemId);
      await refresh();
    });
  }
  /** 「收进墙里」：只收起墙顶那一组，没整理成的照样留在墙上 */
  function shelve() {
    return run(async () => apply(await api.shelveImports([...known], "group")));
  }

  /** 收起第一次同步的横幅 */
  function dismiss() {
    return run(async () =>
      apply(await api.shelveImports([...known], "banner"))
    );
  }

  return {
    start() {
      paint();
      schedule();
      check();
    },
    paint,
    bring,
    stop,
    resume,
    retry,
    shelve,
    dismiss,
    recheck: () => check({ force: true }),
    /** 看一眼的结果：news 是 null 表示还没看完 */
    news: () => ({ items: news, error: checkError, aiReady: ready }),
  };
}
