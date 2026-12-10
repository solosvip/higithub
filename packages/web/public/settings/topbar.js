// 顶栏和头像菜单。顶栏和首页是同一条：星标、名字、「我的 / 朋友」、头像，位置一个像素不动，
// 从首页点进设置时只有下面的内容在换。顶栏本身由服务器画好，这里只装上头像和菜单。
// 菜单里两个开关随手能拨（「允许新朋友加入」只有管理员有），下面是「已归档」「设置」「退出登录」。

import { icon } from "./icons.js";
import { escapeHtml, openPopover, switchRow, toast } from "./kit.js";
import { state, store, send } from "./store.js";

export const HOME = "/";

/** 首页按一个词找：标签名、项目名都行 */
export const homeSearch = (text) => `/?q=${encodeURIComponent(text)}`;

export const switchNotes = {
  share: (on) => (on ? "朋友能看到你点了哪些星" : "只有你自己看得到"),
  join: (on) =>
    on ? "朋友现在用 GitHub 登录就能加入" : "新朋友进不来；已经加入的照常使用",
};

const switchPaths = {
  share: ["/settings/sharing", "shared"],
  join: ["/settings/registration", "open"],
};

/** 拨开关：菜单里和「账号和朋友」里是同一个，拨哪边另一边都跟着变 */
export async function flipSwitch(toggle) {
  const key = toggle.dataset.switch;
  const on = toggle.getAttribute("aria-checked") !== "true";
  const [path, field] = switchPaths[key];
  toggle.disabled = true;
  try {
    await send(path, { fields: [[field, on ? "1" : "0"]] });
    store.emit("account");
    toast(
      key === "share"
        ? on
          ? "朋友现在能看到你的收藏"
          : "你的收藏现在只有自己看得到"
        : on
          ? "新朋友现在可以加入"
          : "不再接受新朋友，已经加入的照常使用"
    );
  } catch (error) {
    toast(error.message);
  } finally {
    toggle.disabled = false;
  }
}

export const logout = () => document.getElementById("logout").submit();

export function avatarHtml(size) {
  const { viewer } = state;
  return viewer.avatarUrl
    ? `<img src="${escapeHtml(viewer.avatarUrl)}" alt="" width="${size}" height="${size}">`
    : `<span class="me-letter">${escapeHtml(viewer.login.slice(0, 1).toUpperCase())}</span>`;
}

export function mountTopbar({ go }) {
  const button = document.getElementById("me");
  button.innerHTML = avatarHtml(32);
  let close = null;

  const switches = () =>
    `${switchRow("share", "我的收藏对朋友公开", switchNotes.share(state.share), state.share)}${
      state.isOwner
        ? `${switchRow("join", "允许新朋友加入", switchNotes.join(state.join), state.join)}<p class="acct-aside">已经加入的朋友：${state.friends} 位</p>`
        : ""
    }`;

  const html =
    () => `<div class="acct-head">${avatarHtml(40)}<div><p class="acct-name">${escapeHtml(state.viewer.name || state.viewer.login)}${state.isOwner ? '<span class="badge">管理员</span>' : ""}</p><p class="acct-login">@${escapeHtml(state.viewer.login)}</p></div></div>
<div class="acct-group" data-switches>${switches()}</div>
<div class="acct-group"><button class="acct-link" type="button" data-go="archive">${icon("archive")}<span>已归档</span><b>${state.archived.length}</b>${icon("chevronRight")}</button><button class="acct-link is-here" type="button" data-go="overview">${icon("sliders")}<span>设置</span><small>你在这里</small></button><button class="acct-link" type="button" data-act="logout">${icon("logout")}<span>退出登录</span></button></div>`;

  // 开关在别处拨了，菜单开着的话跟着变
  store.on((topics) => {
    if (!close || !topics.has("account")) return;
    const group = document.querySelector(".pop--account [data-switches]");
    if (group) group.innerHTML = switches();
  });

  button.addEventListener("click", () => {
    if (close) return close();
    close = openPopover({
      anchor: button,
      className: "pop pop--account",
      label: "我的账号和设置",
      html: html(),
      onClose: () => (close = null),
      onClick(event, closeNow) {
        const toggle = event.target.closest("[data-switch]");
        if (toggle) return flipSwitch(toggle);
        const link = event.target.closest("[data-go]");
        if (link) {
          closeNow();
          return go(link.dataset.go);
        }
        if (event.target.closest('[data-act="logout"]')) logout();
      },
    });
  });
}
