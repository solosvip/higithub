// 账号和朋友：我是谁、退出登录，加上两个开关——
//   我的收藏对朋友公开（现在的「分享我的收藏」，一个开关管整份收藏）
//   允许新朋友加入（现在的「注册开关」，只有站主看得到）
// 这两个开关和右上角头像菜单里的是同一个：菜单里随手拨，这里有完整的说明。

import { icon } from "../icons.js";
import { escapeHtml, switchRow } from "../kit.js";
import { flipSwitch, switchNotes, logout, avatarHtml } from "../topbar.js";

export default {
  id: "account",
  label: "账号和朋友",
  icon: "user",
  lead: "HiGitHub 可以一套部署几个朋友一起用，每人一份自己的收藏、分类、标签表和接口。",
  count: () => null,
  flag: () => 0,
  status: (state) =>
    `${state.share ? "收藏对朋友公开" : "收藏只有自己看得到"}${state.isOwner ? ` · ${state.join ? "新朋友可以加入" : "不再接受新朋友"}` : ""}`,

  mount(host, ctx) {
    const { state } = ctx;
    const lead = this.lead;

    function render() {
      host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(lead)}</p></div>
<div class="me-card">${avatarHtml(56)}<div class="me-text"><p class="me-name">${escapeHtml(state.viewer.name || state.viewer.login)}${state.isOwner ? '<span class="badge">管理员</span>' : ""}</p><p class="me-sub"><span class="repo">@${escapeHtml(state.viewer.login)}</span><i>·</i>用 GitHub 账号登录</p></div><button class="btn" type="button" data-act="logout">${icon("logout")}退出登录</button></div>
<h3 class="group-title group-title--gap">${state.isOwner ? "谁能看，谁能进" : "谁能看"}</h3>
<div class="switches">
  ${switchRow("share", "我的收藏对朋友公开", switchNotes.share(state.share), state.share)}
  <p class="switch-more">一个开关管整份收藏：开着，同一套部署里的朋友都能在「朋友」里看到你点了哪些星（已归档的除外）；关了，谁都看不到。不能单独指定给谁看，也不能单独藏某一条。</p>
  ${
    state.isOwner
      ? `${switchRow("join", "允许新朋友加入", switchNotes.join(state.join), state.join)}
  <p class="switch-more">只有你（管理员）看得到这个开关。开着，朋友用 GitHub 登录就自动加入，各有一份自己的收藏；关了，新账号会看到「这里不再接受新朋友」，已经加入的 ${state.friends} 位照常用。</p>`
      : ""
  }
</div>
<p class="note">${
        state.isOwner
          ? "这两个开关在右上角头像菜单里也有，是同一个，拨哪边都一样。"
          : "这个开关在右上角头像菜单里也有，是同一个，拨哪边都一样。要不要接受新朋友，由这套 HiGitHub 的管理员决定，你这里没有那个开关。"
      }</p>`;
    }

    host.addEventListener("click", (event) => {
      const toggle = event.target.closest("[data-switch]");
      if (toggle) return flipSwitch(toggle);
      if (event.target.closest('[data-act="logout"]')) logout();
    });

    render();
    return {
      refresh(topics) {
        if (topics.has("account")) render();
      },
    };
  },
};
