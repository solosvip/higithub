// 账号菜单：右上角头像点开的那一块，和设置页的头像菜单是同一份：
// 两个开关随手能拨（「允许新朋友加入」只有管理员有），下面是「已归档」「设置」，
// 再往下是贴链接收藏和退出登录。已归档和设置都去设置页里对应的那一块。

import { api } from "./api.js";
import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";
import { openPopover } from "./popover.js";
import { toast } from "./toast.js";

const notes = {
  share: (on) => (on ? "朋友能看到你点了哪些星" : "只有你自己看得到"),
  join: (on) =>
    on ? "朋友现在用 GitHub 登录就能加入" : "新朋友进不来；已经加入的照常使用",
};

const done = {
  share: (on) => (on ? "朋友现在能看到你的收藏" : "你的收藏现在只有自己看得到"),
  join: (on) =>
    on ? "新朋友现在可以加入" : "不再接受新朋友，已经加入的照常使用",
};

function switchRow(key, title, on) {
  return `<div class="set-row"><div class="set-text"><p id="sw-${key}">${title}</p><small>${notes[key](on)}</small></div><button class="switch" type="button" role="switch" aria-checked="${on}" aria-labelledby="sw-${key}" data-switch="${key}"></button></div>`;
}

export function createAccount({ db, archivedCount }) {
  const button = document.getElementById("me");
  let close = null;
  const { viewer } = db;
  const on = { share: db.share, join: db.join };

  function switches() {
    return `${switchRow("share", "我的收藏对朋友公开", on.share)}${
      viewer.isOwner
        ? `${switchRow("join", "允许新朋友加入", on.join)}<p class="acct-aside">已经加入的朋友：${db.friends} 位</p>`
        : ""
    }`;
  }

  function html() {
    const avatar = viewer.avatarUrl
      ? `<img src="${escapeHtml(viewer.avatarUrl)}" alt="" width="40" height="40">`
      : "";
    return `<div class="acct-head">${avatar}<div><p class="acct-name">${escapeHtml(viewer.name || viewer.login)}${viewer.isOwner ? '<span class="badge">管理员</span>' : ""}</p><p class="acct-login">@${escapeHtml(viewer.login)}</p></div></div>
<div class="acct-group" data-switches>${switches()}</div>
<div class="acct-group"><a class="acct-link" href="/settings#/archive">${icon("archive")}<span>已归档</span><b>${archivedCount()}</b>${icon("chevronRight")}</a><a class="acct-link" href="/settings">${icon("sliders")}<span>设置</span><small>分类、标签、接口、同步</small>${icon("chevronRight")}</a></div>
<form class="acct-group acct-capture" action="/repositories/preview" method="post"><label class="acct-capture-label" for="capture-url">贴一个 GitHub 链接收进来</label><div class="acct-capture-row"><input class="acct-capture-input" id="capture-url" name="repositoryUrl" type="url" inputmode="url" required placeholder="https://github.com/作者/项目"><button class="btn" type="submit">收藏</button></div></form>
<form class="acct-group" action="/logout" method="post"><button class="acct-link" type="submit">${icon("logout")}<span>退出登录</span></button></form>`;
  }

  async function flip(toggle) {
    const key = toggle.dataset.switch;
    const next = !on[key];
    toggle.disabled = true;
    try {
      await api[key](next);
      on[key] = next;
      toggle.setAttribute("aria-checked", String(next));
      const note = toggle.closest(".set-row")?.querySelector("small");
      if (note) note.textContent = notes[key](next);
      toast(done[key](next));
    } catch (error) {
      toast(error.message);
    } finally {
      toggle.disabled = false;
    }
  }

  function open() {
    if (close) return close();
    close = openPopover({
      anchor: button,
      className: "pop pop--account",
      label: "我的账号和设置",
      html: html(),
      onClose: () => (close = null),
      onClick(event) {
        const toggle = event.target.closest("[data-switch]");
        if (toggle && !toggle.disabled) flip(toggle);
      },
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
