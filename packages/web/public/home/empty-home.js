// 首页墙空着时说什么：贴的项目还没收藏、归档了；一个收藏都没有时从这里开始第一次同步。

import { kicker, openOnGitHub, repoName, ways } from "./empty.js";
import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";

/**
 * @param news      () => 看 GitHub 看到了什么（sync.news）
 * @param firstRun  () => 第一次同步的进度
 */
export function homeWords({ news, firstRun }) {
  /** 贴了网址、墙上又没有它 */
  function linkEmpty(link) {
    if (link.archived) {
      return `${kicker("收藏过，已归档")}${repoName(link)}<p>归档了的不出现在墙上。在「已归档」里点「恢复」就回来了。</p>${ways(
        `<a class="btn btn--primary btn--lg" href="/settings#/archive">\
${icon("archive")}<span>去已归档看看</span></a>`,
        openOnGitHub(link.url)
      )}`;
    }
    const cost = news().aiReady
      ? "调用 AI 接口 1 次"
      : "没填 AI 接口，简介要自己写";
    return `${kicker("这个项目还没收藏")}${repoName(link)}<p>在 GitHub 上给它点个星，下次打开这里就会提醒你带回来；也可以现在直接收进来。</p>${ways(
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

  return { link: linkEmpty, none: emptyLibrary };
}
