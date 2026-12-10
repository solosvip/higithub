// 第一次同步的进度横幅：摆在分类条上面。带回多少就能找多少，跑着可以停，停了接着带。

import { icon } from "./icons.js";

export function createFirstRun(host, { onStop, onContinue, onDismiss }) {
  const bar = document.createElement("div");
  bar.className = "first-run";
  bar.hidden = true;
  bar.setAttribute("role", "status");
  bar.innerHTML = `<div class="first-run-row"><p class="first-run-title"></p><p class="first-run-count"><b></b><span></span></p></div><div class="first-run-track"><i></i></div><div class="first-run-foot"><p class="first-run-tip"></p><button class="btn first-run-act" type="button"></button></div>`;
  host.prepend(bar);
  const title = bar.querySelector(".first-run-title");
  const done = bar.querySelector(".first-run-count b");
  const total = bar.querySelector(".first-run-count span");
  const fill = bar.querySelector(".first-run-track i");
  const tip = bar.querySelector(".first-run-tip");
  const act = bar.querySelector(".first-run-act");
  let action = null;
  act.addEventListener("click", () => action?.());

  // 只有换了说法才重写，转圈不会每次刷新都从头转
  let said = "";
  function say(key, titleHtml, tipHtml, label, run) {
    action = run;
    if (said === key) return;
    said = key;
    title.innerHTML = titleHtml;
    tip.innerHTML = tipHtml;
    act.textContent = label;
  }

  return {
    /** progress：{ done, total, failed, running, busy }；没有就收起 */
    show(progress) {
      bar.hidden = !progress;
      if (!progress) return;
      const left = progress.total - progress.done - progress.busy;
      const got = progress.done - progress.failed;
      done.textContent = progress.done;
      total.textContent = `/ ${progress.total}`;
      fill.style.transform = `scaleX(${progress.total ? progress.done / progress.total : 0})`;
      const running = progress.running || (!left && progress.busy > 0);
      bar.classList.toggle("is-done", !left && !running);
      if (running) {
        say(
          "running",
          `<i class="spinner" aria-hidden="true"></i><span>第一次同步：正在把你的星标带回来</span>`,
          // 后半句不拆开：窄屏上只在逗号后面折行
          '不用等它跑完——带回来多少，<span class="clause">现在就能找多少。</span>',
          "先停下",
          onStop
        );
      } else if (left) {
        say(
          `paused:${left}:${got}`,
          `<span>第一次同步停下了</span>`,
          `带回来的 ${got} 个已经能找了。接着带剩下的 ${left} 个，<span class="clause">要调用 AI 接口 ${left} 次。</span>`,
          "接着带回",
          onContinue
        );
      } else if (progress.failed) {
        say(
          `failed:${got}:${progress.failed}`,
          `<span>带回来 ${got} 个，${progress.failed} 个没整理成</span>`,
          '没整理成的也摆在墙上，<span class="clause">点开能看原因、一个个再试。</span>',
          "知道了",
          onDismiss
        );
      } else {
        say(
          `done:${got}`,
          `${icon("check")}<span>${got} 个星标都带回来了</span>`,
          '以后在 GitHub 上新点的星，<span class="clause">打开这里时会提醒你带回来。</span>',
          "知道了",
          onDismiss
        );
      }
    },
  };
}
