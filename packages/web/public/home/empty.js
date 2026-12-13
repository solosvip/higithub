// 墙空着的时候说什么：贴的网址收不进来、一个收藏都没有、几样条件放在一起对不上。

import { icon } from "./icons.js";
import { derive } from "./results.js";
import { escapeHtml } from "./search.js";

const openOnGitHub = (url) =>
  `<a class="btn btn--lg" href="${escapeHtml(url)}" target="_blank" rel="noopener">${icon("github")}<span>去 GitHub 看看</span></a>`;
const kicker = (text) => `<p class="empty-kicker">${text}</p>`;
const ways = (...items) => `<div class="empty-ways">${items.join("")}</div>`;

/**
 * @param news      () => 看 GitHub 看到了什么（sync.news）
 * @param firstRun  () => 第一次同步的进度
 * @param onWay     点了哪条出路：time / cat / all / bring / recheck
 * @param onReturn  从下一页退回来了，要重画
 */
export function createEmpty(
  root,
  { library, news, firstRun, onWay, onReturn }
) {
  const { db } = library;

  // 内容没变就不重写，按钮上的焦点不会被后台的刷新打断
  function setEmpty(html) {
    if (root.dataset.html === html) return;
    root.dataset.html = html;
    root.innerHTML = html;
  }

  /** 贴了网址、墙上又没有它 */
  function linkEmpty(link) {
    if (link.kind !== "repo") {
      const why = link.account
        ? `这是 ${escapeHtml(link.account)} 的主页，不是某个项目。点进具体的项目，把那个网址贴过来。`
        : "样子是 https://github.com/作者/项目。别的网址收不进来。";
      return `${kicker("这个网址收不进来")}<h2>只认 GitHub 仓库的网址</h2><p>${why}</p>`;
    }
    const name = `<h2 class="empty-repo">${escapeHtml(link.owner)}/${escapeHtml(link.name)}</h2>`;
    if (link.archived) {
      return `${kicker("收藏过，已归档")}${name}<p>归档了的不出现在墙上。在「已归档」里点「恢复」就回来了。</p>${ways(
        `<a class="btn btn--primary btn--lg" href="/settings#/archive">\
${icon("archive")}<span>去已归档看看</span></a>`,
        openOnGitHub(link.url)
      )}`;
    }
    const cost = news().aiReady
      ? "调用 AI 接口 1 次"
      : "没填 AI 接口，简介要自己写";
    return `${kicker("这个项目还没收藏")}${name}<p>在 GitHub 上给它点个星，下次打开这里就会提醒你带回来；也可以现在直接收进来。</p>${ways(
      `\
<form method="post" action="/repositories/preview"><input type="hidden" name="repositoryUrl" value="${escapeHtml(link.url)}">\
<button class="btn btn--primary btn--lg" type="submit">${icon("plus")}<span>现在收进来</span><small>${cost}</small></button></form>`,
      openOnGitHub(link.url)
    )}`;
  }

  /** 一个收藏都没有：新用户从这里开始第一次同步 */
  function emptyLibrary() {
    const { items: stars, error, aiReady } = news();
    const progress = firstRun();
    if (progress && progress.done < progress.total) {
      return `${kicker("第一次同步")}<h2>整理好的会落在这里</h2><p>不用守着：整理好一个落一个，从最近点的星开始。</p>`;
    }
    if (error) {
      return `<h2>没看成 GitHub</h2><p>${escapeHtml(error)}</p>${ways(`<button class="btn btn--primary btn--lg" type="button" data-way="recheck">再看一次</button>`)}`;
    }
    if (!stars) {
      return `<p class="empty-wait" role="status"><i class="spinner" aria-hidden="true"></i>正在看你在 GitHub 上点过的星…</p>`;
    }
    if (stars.length) {
      const go = aiReady
        ? `<button class="btn btn--primary btn--lg" type="button" data-way="bring">${icon("sync")}<span>带回并整理</span>\
<small>调用 AI 接口 ${stars.length} 次</small></button>`
        : `<a class="btn btn--primary btn--lg" href="/settings#/interfaces"><span>先填 AI 接口</span></a>`;
      return `${kicker("第一次同步")}<h2>你在 GitHub 上点过 ${stars.length} 个星</h2><p>带回来以后，凭你还记得的一句话就能找到。整理要调用你的 \
<span class="clause">AI 接口 ${stars.length} 次</span>：读 README，<span class="clause">写中文简介、</span>分类、打标签。从最近点的开始，\
<span class="clause">带回来多少，</span><span class="clause">现在就能找多少。</span></p>${ways(go)}`;
    }
    return `<h2>还没有收藏</h2><p>在 GitHub 上给喜欢的项目点个星，下次打开这里就会提醒你带回来；也可以直接把项目网址贴进上面的输入框。</p>`;
  }

  function render(d, state) {
    if (d.link) return setEmpty(linkEmpty(d.link));
    if (!d.items.length) return setEmpty(emptyLibrary());
    // 逐个试：去掉哪一条线索就有结果了
    const relax = [];
    const without = (patch) => {
      const result = derive(library, { ...state, ...patch });
      return result.main.length + result.extra.length;
    };
    if (d.time) {
      const n = without(state.brush ? { brush: null } : { q: d.rest });
      if (n)
        relax.push(
          `<button class="btn" type="button" data-way="time">${icon("calendar")}不限时间<b>${n}</b></button>`
        );
    }
    if (state.cat) {
      const n = without({ cat: null });
      if (n)
        relax.push(
          `<button class="btn" type="button" data-way="cat">${icon("all")}不限分类<b>${n}</b></button>`
        );
    }
    relax.push(
      `<button class="btn btn--ghost" type="button" data-way="all">全部清空，从头找</button>`
    );
    const said = [
      d.rest && `「${escapeHtml(d.rest)}」`,
      d.time && `「${escapeHtml(d.time.label)}」`,
      state.cat &&
        `「${escapeHtml(db.categoryPath(db.categoryById.get(state.cat)))}」`,
    ].filter(Boolean);
    setEmpty(
      said.length > 1
        ? `<h2>这几样放在一起，一个都没有</h2><p>${said.join(" + ")} 同时对上的没有。放宽一样试试：</p>${ways(...relax)}`
        : `<h2>没找到</h2><p>${said[0] ?? "这里"} 没有对得上的。换个说法试试——用途、名字里的几个字母、大概什么时候点的星，都可以。</p>${ways(...relax)}`
    );
  }

  root.addEventListener("click", (event) => {
    const way = event.target.closest("[data-way]")?.dataset.way;
    if (way) onWay(way);
  });
  // 收进来要读仓库、跳整理页，要等一下：先锁住按钮，免得点两次
  root.addEventListener("submit", (event) => {
    const button = event.target.querySelector("button[type=submit]");
    if (!button) return;
    button.disabled = true;
    button.innerHTML = `<i class="spinner" aria-hidden="true"></i><span>正在读这个项目…</span>`;
  });
  // 从下一页退回来时按钮不能还停在「正在读」
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    delete root.dataset.html;
    onReturn();
  });

  return {
    render,
    show: (on) => (root.hidden = !on),
    /** 把焦点交给最要紧的那个按钮 */
    focus: () => root.querySelector(".btn--primary")?.focus(),
  };
}
