// 总览：一进设置先看到的。上面是等你定的事（每一件都能一步过去处理），下面是每一块现在什么样。

import { icon } from "../icons.js";
import { escapeHtml } from "../kit.js";
import { dueItems } from "../store.js";

export default {
  id: "overview",
  label: "总览",
  icon: "compass",
  lead: "",
  count: () => null,
  flag: () => 0,
  status: () => "",

  mount(host, ctx) {
    const { state } = ctx;

    function render() {
      const due = dueItems();
      const rest = ctx.sections.filter((section) => section.id !== "overview");
      host.innerHTML = `${
        due.length
          ? `<div class="sheet due"><h3 class="group-title">等你定的<small>${due.length} 件</small></h3><ul class="due-list">${due
              .map(
                (item) =>
                  `<li><button class="due-row" type="button" data-go="${item.go}"><span class="due-dot"></span><span class="due-text"><b>${escapeHtml(item.title)}</b><span>${escapeHtml(item.text)}</span></span><span class="due-act">${item.action}${icon("chevronRight")}</span></button></li>`
              )
              .join("")}</ul></div>`
          : `<div class="quiet"><span class="quiet-ic">${icon("check")}</span><p><b>没有等你定的事。</b>有待收的标签、分类建议、没整理成的项目、备份出问题时，会先出现在这里。</p></div>`
      }
<h3 class="group-title group-title--gap">现在什么样</h3>
<ul class="rows ov-rows">${rest
        .map(
          (section) =>
            `<li><button class="row ov-row" type="button" data-go="${section.id}"><span class="ov-ic">${icon(section.icon)}</span><span class="ov-name">${section.label}</span><span class="ov-text" data-status="${section.id}">${escapeHtml(section.status(state))}</span>${icon("chevronRight", "icon row-chev")}</button></li>`
        )
        .join("")}</ul>`;
    }

    host.addEventListener("click", (event) => {
      const go = event.target.closest("[data-go]");
      if (go) ctx.go(go.dataset.go);
    });

    render();
    return {
      refresh() {
        render();
      },
    };
  },
};
