// 备份和导出：自动备份的校验结果（没过时逐行列出原因）、手动导出。
// 恢复备份是高风险的事，照现在的规矩不在网页里做，这里只说明去哪里做。

import { icon } from "../icons.js";
import { escapeHtml, dayLabel } from "../kit.js";

export default {
  id: "backup",
  label: "备份和导出",
  icon: "database",
  lead: "网站每天自己备份一次。想自己留一份、或者搬到别处，用导出。",
  count: () => null,
  flag: (state) => (state.backup.state === "fail" ? 1 : 0),
  status(state) {
    if (state.backup.state === "none") return "还没有备份";
    return state.backup.state === "ok"
      ? `最近一份 ${state.backup.name}，校验通过`
      : "最近一份校验没过";
  },

  mount(host, ctx) {
    const { state } = ctx;
    const backup = state.backup;
    // 浏览器本地的今天：页面上写的文件名和实际下载到的用同一个
    const today = dayLabel(new Date().toISOString()).replaceAll(".", "-");
    const auto =
      backup.state === "ok"
        ? `<div class="fact"><p class="fact-state"><span class="dot dot--ok"></span>校验通过</p><p class="fact-file">${escapeHtml(backup.name)}</p><p class="fact-note">最近的一份。能打开、数据表齐全、没有损坏。</p></div>`
        : backup.state === "none"
          ? `<div class="fact"><p class="fact-state"><span class="dot dot--none"></span>还没有备份</p><p class="fact-note">网站跑起来以后会自动备第一份，备好了这里显示它的校验结果。</p></div>`
          : `<div class="fact"><p class="fact-state is-bad"><span class="dot dot--fail"></span>校验没过</p><p class="fact-file">${escapeHtml(backup.name)}</p><div class="callout callout--failed"><p class="callout-title">${icon("warning")}这份备份不能用，原因 ${backup.lines.length} 条</p><ul class="reason-list">${backup.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul><p>更早的备份还在。先别动服务器上的备份文件夹，照 README 里「恢复备份」一节查。</p></div></div>`;

    host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(this.lead)}</p></div>
<div class="duo">
  <section class="duo-item"><div class="duo-text"><h3 class="duo-title">自动备份</h3><p>每天自动备一份完整的数据库（收藏、分类、标签、封面图片、接口配置都在里面），留最近 30 天，更早的自动清掉。备份放在服务器上和数据分开的文件夹里。</p></div>${auto}</section>
  <section class="duo-item"><div class="duo-text"><h3 class="duo-title">手动导出</h3><p>下载一份 JSON：收藏和整理结果、分类、标签表、每个封面的来源、同步记录。<b>不含</b>任何 API 密钥，也不含封面图片（图片跟着数据库备份走）。</p></div><div class="fact"><a class="btn btn--primary" href="/exports/data.json?day=${today}" download>${icon("download")}下载完整导出</a><p class="fact-note">文件名 <span class="repo">higithub-export-${escapeHtml(today)}.json</span></p></div></section>
  <section class="duo-item"><div class="duo-text"><h3 class="duo-title">恢复备份</h3><p>恢复会把现在的数据整个换掉，所以不在网页里做。要恢复时，在服务器上照 README 里的命令手动来，恢复前先另存一份现在的数据。</p></div><div class="fact"><p class="fact-note">网页里没有恢复按钮，是有意的。</p></div></section>
</div>`;
    return { refresh() {} };
  },
};
