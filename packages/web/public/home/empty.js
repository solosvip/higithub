// 墙空着的时候：几样条件放在一起对不上时，逐个试试放宽哪一样就有结果。
// 贴的网址墙上没有、一个能看的都没有，这两种说什么由各页自己定（empty-home.js、empty-friends.js）。

import { icon } from "./icons.js";
import { derive } from "./results.js";
import { escapeHtml } from "./search.js";

export const openOnGitHub = (url) =>
  `<a class="btn btn--lg" href="${escapeHtml(url)}" target="_blank" rel="noopener">${icon("github")}<span>去 GitHub 看看</span></a>`;
export const kicker = (text) => `<p class="empty-kicker">${text}</p>`;
export const ways = (...items) =>
  `<div class="empty-ways">${items.join("")}</div>`;
export const repoName = (link) =>
  `<h2 class="empty-repo">${escapeHtml(link.owner)}/${escapeHtml(link.name)}</h2>`;

/** 贴的是网址，但不是 GitHub 仓库的 */
export function badLink(link) {
  const why = link.account
    ? `这是 ${escapeHtml(link.account)} 的主页，不是某个项目。点进具体的项目，把那个网址贴过来。`
    : "样子是 https://github.com/作者/项目。别的网址收不进来。";
  return `${kicker("这个网址收不进来")}<h2>只认 GitHub 仓库的网址</h2><p>${why}</p>`;
}

/**
 * @param words     { link(link, state), none(state) }：贴的仓库网址墙上没有、一个能看的都没有时说什么
 * @param onWay     点了哪条出路：time / cat / all，或者这一页自己的
 * @param onReturn  从下一页退回来了，要重画
 */
export function createEmpty(root, { library, words, onWay, onReturn }) {
  const { db } = library;

  // 内容没变就不重写，按钮上的焦点不会被后台的刷新打断
  function setEmpty(html) {
    if (root.dataset.html === html) return;
    root.dataset.html = html;
    root.innerHTML = html;
  }

  function render(d, state, { similarFailed = false } = {}) {
    if (d.link)
      return setEmpty(
        d.link.kind === "repo" ? words.link(d.link, state) : badLink(d.link)
      );
    if (!d.items.length) return setEmpty(words.none(state));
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
    const failed = similarFailed
      ? `<p class="empty-aside">意思相近的这次也没找成：向量接口没接通。<a href="/settings?open=if:vector#/interfaces">去看看</a></p>`
      : "";
    const said = [
      d.rest && `「${escapeHtml(d.rest)}」`,
      d.time && `「${escapeHtml(d.time.label)}」`,
      state.cat &&
        `「${escapeHtml(db.categoryPath(db.categoryById.get(state.cat)))}」`,
    ].filter(Boolean);
    setEmpty(
      said.length > 1
        ? `<h2>这几样放在一起，一个都没有</h2><p>${said.join(" + ")} 同时对上的没有。放宽一样试试：</p>${ways(...relax)}${failed}`
        : `<h2>没找到</h2><p>${said[0] ?? "这里"} 没有对得上的。换个说法试试——用途、名字里的几个字母、大概什么时候点的星，都可以。</p>${ways(...relax)}${failed}`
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
