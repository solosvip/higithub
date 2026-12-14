// 朋友页墙空着时说什么：分清「还没有朋友公开」「朋友还没收藏什么」「朋友的你都有了」。

import { kicker, openOnGitHub, repoName, ways } from "./empty.js";
import { icon } from "./icons.js";
import { escapeHtml } from "./search.js";

const mine = '<a class="btn btn--lg" href="/">回到我的星标</a>';

/** people 是公开了收藏的朋友；joinOpen 只有管理员知道（别人是 null） */
export function friendsWords({ people, joinOpen }) {
  const named = (login) => people.find((person) => person.login === login);

  /** 贴了仓库网址，朋友的星标里没有 */
  function link(repo, { friend }) {
    const whose = friend ? escapeHtml(named(friend).name) : "朋友";
    return `${kicker(`${whose}的星标里没有它`)}${repoName(repo)}<p>这一页只列你还没收藏的。也许你早就收进来了，去自己的星标里找找看。</p>${ways(
      `<a class="btn btn--primary btn--lg" href="/?q=${encodeURIComponent(repo.url)}">${icon("search")}<span>去我的星标里找</span></a>`,
      openOnGitHub(repo.url)
    )}`;
  }

  function none({ friend }) {
    if (!people.length) {
      const how =
        joinOpen === false
          ? "这里现在不接受新朋友加入：点右上角头像，打开「允许新朋友加入」，再把网址发给他。"
          : "朋友用 GitHub 登录过这里，他的星标就会出现在这一页；他在头像菜单里关掉「我的收藏对朋友公开」，这里就看不到了。";
      return `<h2>还没有朋友公开收藏</h2><p>${how}</p>${ways(mine)}`;
    }
    const whose = friend ? [named(friend)] : people;
    const name = friend ? escapeHtml(whose[0].name) : "朋友";
    if (whose.every((person) => !person.total))
      return `<h2>${name}还没收藏什么</h2><p>他点的星带回来、整理好以后，会出现在这里。</p>${ways(mine)}`;
    return `<h2>${name}的星标，你都有了</h2><p>这一页只列你还没收藏的。${name}点了新的星，整理好以后会出现在这里。</p>${ways(mine)}`;
  }

  return { link, none };
}
