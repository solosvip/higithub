// 账号菜单：右上角头像点开的那一块。放「和找东西无关、但偶尔要用」的入口：
// 同步星标、已归档、设置、贴链接收藏、退出登录。

import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";
import { openPopover } from "./popover.js";

export function createAccount({ db, archivedCount }) {
  const button = document.getElementById("me");
  let close = null;
  const { viewer } = db;

  function html() {
    const avatar = viewer.avatarUrl
      ? `<img src="${escapeHtml(viewer.avatarUrl)}" alt="" width="40" height="40">`
      : "";
    return `<div class="acct-head">${avatar}<div><p class="acct-name">${escapeHtml(viewer.name || viewer.login)}${viewer.isOwner ? '<span class="acct-badge">站主</span>' : ""}</p><p class="acct-login">@${escapeHtml(viewer.login)}</p></div></div>
<div class="acct-group"><a class="acct-link" href="/imports">${icon("sync")}<span>同步 GitHub 星标</span>${icon("chevronRight")}</a><a class="acct-link" href="/archive">${icon("archive")}<span>已归档</span><b>${archivedCount()}</b>${icon("chevronRight")}</a><a class="acct-link" href="/settings/data">${icon("sliders")}<span>设置</span><small>接口、备份、分享</small>${icon("chevronRight")}</a><a class="acct-link" href="/settings/categories">${icon("folder")}<span>分类管理</span>${icon("chevronRight")}</a></div>
<form class="acct-group acct-capture" action="/repositories/preview" method="post"><label class="acct-capture-label" for="capture-url">贴一个 GitHub 链接收进来</label><div class="acct-capture-row"><input id="capture-url" name="repositoryUrl" type="url" inputmode="url" required placeholder="https://github.com/作者/项目"><button class="btn" type="submit">收藏</button></div></form>
<form class="acct-group" action="/logout" method="post"><button class="acct-link" type="submit">${icon("logout")}<span>退出登录</span></button></form>`;
  }

  function open() {
    if (close) return close();
    close = openPopover({
      anchor: button,
      className: "pop pop--account",
      label: "我的账号和设置",
      html: html(),
      onClose: () => (close = null),
    });
  }

  return {
    mount() {
      button.innerHTML = viewer.avatarUrl
        ? `<img src="${escapeHtml(viewer.avatarUrl)}" alt="">`
        : `<span>${escapeHtml(viewer.login.slice(0, 1).toUpperCase())}</span>`;
      button.addEventListener("click", open);
    },
  };
}
