// 重新整理：让 AI 把所有在用的收藏重新整理一遍。两档——全部重新整理、只重挑标签。
// 规矩：开始前写明要整理几个、调用几次；先跑 20 个样品停下给你看；满意了再跑剩下的；
// 随时能停、能继续，关掉页面不丢；没整理成的写明原因，可以单个再试。
// 这一块现在只摆好位置、写清会做什么，按钮标「即将提供」；真的跑起来在下一步接上。

import { icon } from "../icons.js";
import { escapeHtml } from "../kit.js";

const SAMPLE = 20;

const modes = {
  all: {
    name: "全部重新整理",
    what: "一句话、摘要、核心能力、什么时候用得上重写一遍；用途标签按标签表重挑，技术标签重写。",
  },
  tags: {
    name: "只重挑标签",
    what: "只按现在的标签表重挑用途标签，文字一个字不动。改了标签表、收了新标签以后跑它。",
  },
};

let picked = "all";

export default {
  id: "reorganize",
  label: "重新整理",
  icon: "wand",
  lead: "让 AI 把在用的收藏重新整理一遍。在后台一个个跑，每个项目调用一次基础分析接口；随时能停，关掉页面也不丢。",
  count: () => null,
  flag: () => 0,
  status: () => "即将提供",

  mount(host, ctx) {
    const { state } = ctx;
    const lead = this.lead;

    function render() {
      const n = state.counts.active;
      host.innerHTML = `<div class="sec-head"><p class="lead">${escapeHtml(lead)}</p></div>
<div class="modes" role="radiogroup" aria-label="整理哪些内容">${Object.entries(
        modes
      )
        .map(
          ([key, item]) =>
            `<button class="mode${picked === key ? " is-on" : ""}" type="button" role="radio" aria-checked="${picked === key}" data-mode="${key}"><span class="mode-radio"></span><span class="mode-text"><b>${item.name}</b><span>${item.what}</span></span><span class="mode-cost"><b>${n}</b> 个项目<i>·</i>调用基础分析接口 <b>${n}</b> 次</span></button>`
        )
        .join("")}</div>
<div class="keeps"><h3 class="group-title">不会动的</h3><ul class="keeps-list"><li>${icon("check")}分类、封面、归档状态</li><li>${icon("check")}已归档的 ${state.counts.archived} 个，不整理</li><li>${icon("check")}从这一版起你手改过的简介和标签</li></ul><p class="note note--warn">${icon("warning")}这一版之前手改的简介和标签，网站当时没记下是你改的，这次会被重写。</p></div>
<div class="form-acts"><button class="btn btn--primary btn--lg" type="button" disabled>先跑 ${SAMPLE} 个看看</button><span class="pill">即将提供</span><span class="form-note">开始前会再跟你确认一次要调用几次。</span></div>`;
    }

    host.addEventListener("click", (event) => {
      const mode = event.target.closest("[data-mode]");
      if (!mode) return;
      picked = mode.dataset.mode;
      render();
    });

    render();
    return {
      refresh(topics) {
        if (!topics.has("background")) render();
      },
    };
  },
};
