import type { AuthenticatedUser } from "../../auth/index.ts";
import {
  maxCollectionOneLineLength,
  maxTechTagLength,
  maxUsageTagLength,
  type Category,
  type Collection,
  type User,
} from "../../catalog/index.ts";
import {
  coverUpload,
  type CoverInfo,
  type CoverSource,
  type CoverTask,
} from "../../covers/index.ts";
import type { Usage } from "../../organizer/index.ts";
import { renderCategoryGlyph } from "./category-appearance.ts";
import type { SyncState } from "./home-sync.ts";
import { escapeHtml } from "./html.ts";

/**
 * 首页「找」：一个输入框加一面封面墙。页面只是个架子，收藏数据整份嵌在页面里，
 * 搜索、时间轴、分类条、预览栏都在浏览器里算（public/home/），每打一个字不请求服务器。
 * 这里负责两件事：把收藏整理成浏览器要的样子（homeItem），以及画出页面架子。
 */

/** 浏览器里一条收藏的样子；字段名短，几百条收藏嵌进页面时省一点 */
export interface HomeItem {
  id: number;
  /** GitHub 上的仓库编号：星图按它画，同一个项目在谁那里、什么时候打开都一样 */
  rid: number;
  owner: string;
  name: string;
  url: string;
  face: string | null;
  desc: string;
  topics: string[];
  lang: string | null;
  license: string | null;
  stars: number;
  pushed: string;
  archivedOnGitHub: boolean;
  one: string;
  sum: string;
  caps: string[];
  scenes: string[];
  /** 怎么用上、别人会怎么叫它：v0.43.0 之前整理的没有 */
  usage: Usage | null;
  aliases: string[];
  cat: string;
  utags: string[];
  ttags: string[];
  /** 点星时间；贴链接收藏的没有，用收藏时间顶上（atKind 说明是哪一种） */
  at: string;
  atKind: "star" | "collect";
  source: Collection["source"];
  status: Collection["status"];
  /** 图片封面的地址；没有图片封面时是 null，页面画星图 */
  cover: string | null;
}

/** 封面图片的地址，带上版本号：图一换地址就变，浏览器可以放心长期缓存 */
export function coverUrl(cover: CoverInfo): string {
  return `/covers/${cover.collectionId}?v=${cover.version}`;
}

export function homeItem(
  collection: Collection,
  cover: CoverInfo | undefined
): HomeItem {
  const { repository, organization } = collection;
  return {
    id: collection.id,
    rid: repository.id,
    owner: repository.owner,
    name: repository.name,
    url: repository.canonicalUrl,
    face: repository.ownerAvatarUrl ?? null,
    desc: repository.description ?? "",
    topics: repository.topics,
    lang: repository.primaryLanguage,
    license: repository.license?.spdxId ?? null,
    stars: repository.stars,
    pushed: repository.updatedAt,
    archivedOnGitHub: repository.archived,
    one: organization.oneLine,
    sum: organization.detailedSummary,
    caps: organization.capabilities,
    scenes: organization.scenarios,
    usage: organization.usage ?? null,
    aliases: organization.aliases ?? [],
    cat: collection.category.id,
    utags: organization.usageTags,
    ttags: organization.techTags,
    at: collection.starredAt ?? collection.collectedAt,
    atKind: collection.starredAt ? "star" : "collect",
    source: collection.source,
    status: collection.status,
    cover: cover ? coverUrl(cover) : null,
  };
}

/** 预览栏「⋯」要知道的封面情况：存着哪几种、在不在找或画、能不能让 AI 画 */
export interface HomeCoverState {
  sources: CoverSource[];
  task: Pick<CoverTask, "status" | "regenerate" | "errorMessage"> | null;
  canGenerate: boolean;
}

export function homeCoverState(
  sources: CoverSource[],
  task: CoverTask | null,
  canGenerate: boolean
): HomeCoverState {
  return {
    sources,
    task: task
      ? {
          status: task.status,
          regenerate: task.regenerate,
          errorMessage: task.errorMessage,
        }
      : null,
    canGenerate,
  };
}

export function homeCategory(category: Category) {
  return {
    id: category.id,
    name: category.name,
    parent: category.parentId,
    position: category.position,
    enabled: category.enabled,
    color: category.color,
    icon: category.icon,
    // 图标形状只在服务器这一份，页面直接用画好的
    svg: renderCategoryGlyph(category.icon),
  };
}

/** 头像菜单要的：首页和朋友页是同一份 */
export interface AccountMenuInput {
  user: AuthenticatedUser;
  account: User;
  /** 两个开关里的一个：允许新朋友加入（只有管理员看得到）、已经加入了几位 */
  registrationOpen: boolean;
  friendCount: number;
  archivedCount: number;
}

export function accountMenuData(input: AccountMenuInput) {
  return {
    viewer: {
      login: input.user.login,
      name: input.user.name,
      avatarUrl: input.user.avatarUrl || null,
      isOwner: input.account.isOwner,
    },
    archivedCount: input.archivedCount,
    share: input.account.sharesCollections,
    join: input.account.isOwner ? input.registrationOpen : null,
    friends: input.account.isOwner ? input.friendCount : null,
  };
}

export interface HomePageInput extends Omit<AccountMenuInput, "archivedCount"> {
  categories: Category[];
  /** 本人在用的收藏 */
  collections: Collection[];
  /** 归档了的不上墙；贴链接贴到它们时要认得出来 */
  archived: Collection[];
  /** 正在带回、刚带回的项目 */
  sync: SyncState;
  /** 基础分析接口填了没有（带回星标要用） */
  aiReady: boolean;
  /** 填了向量接口、也有算过向量的收藏：搜索时补「意思相近的」 */
  similar: boolean;
  /** 自己的用途标签表：预览栏手动加标签时从这里挑 */
  usageTags: string[];
  covers: Map<number, CoverInfo>;
  assetVersion: string;
  /** 刚才的操作没办成时，一进页面就告诉他为什么 */
  notice?: string | undefined;
}

export function homeData(input: HomePageInput) {
  return {
    ...accountMenuData({ ...input, archivedCount: input.archived.length }),
    categories: input.categories.map(homeCategory),
    items: input.collections.map((collection) =>
      homeItem(collection, input.covers.get(collection.id))
    ),
    archived: input.archived.map((collection) => ({
      id: collection.id,
      rid: collection.repository.id,
      owner: collection.repository.owner,
      name: collection.repository.name,
      at: collection.starredAt ?? collection.collectedAt,
      atKind: collection.starredAt ? "star" : "collect",
    })),
    sync: input.sync,
    aiReady: input.aiReady,
    similar: input.similar,
    usageTags: input.usageTags,
    limits: {
      oneLine: maxCollectionOneLineLength,
      usageTag: maxUsageTagLength,
      techTag: maxTechTagLength,
    },
    coverUpload: { accept: coverUpload.accept, hint: coverUpload.hint },
    notice: input.notice ?? null,
  };
}

/**
 * 嵌进 <script type="application/json"> 的 JSON：把 < 写成 <，
 * 收藏里哪怕有人写了 </script> 也关不掉这段，页面不会被插进别的东西。
 */
export function embedJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");
}

export const brandStar =
  '<svg class="brand-star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6c.4 0 .8.2 1 .6l2.3 4.9 5.3.7c.9.1 1.3 1.2.6 1.9l-3.9 3.7 1 5.3c.2.9-.8 1.6-1.6 1.2L12 18.3l-4.7 2.6c-.8.4-1.8-.3-1.6-1.2l1-5.3-3.9-3.7c-.7-.7-.3-1.8.6-1.9l5.3-.7L11 3.2c.2-.4.6-.6 1-.6z"/></svg>';

/** 纸面页面的架子。script 是 /assets/<版本>/ 下面的脚本，比如 "home/main"、"settings/main" */
export function paperDocument(input: {
  title: string;
  styles: string[];
  script: string;
  assetVersion: string;
  body: string;
  bodyClass?: string;
}): string {
  const v = input.assetVersion;
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="light">
    <title>${escapeHtml(input.title)}</title>
    <link rel="preload" href="/assets/fonts/Geist-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/assets/tokens.css?v=${v}">
    <link rel="stylesheet" href="/assets/paper.css?v=${v}">
    ${input.styles.map((name) => `<link rel="stylesheet" href="/assets/${name}.css?v=${v}">`).join("\n    ")}
    <script type="module" src="/assets/${v}/${input.script}.js"></script>
  </head>
  <body${input.bodyClass ? ` class="${input.bodyClass}"` : ""}>${input.body}</body>
</html>`;
}

export function renderHomePage(input: HomePageInput): string {
  return renderFindPage({
    page: "mine",
    data: homeData(input),
    assetVersion: input.assetVersion,
  });
}

// 首页和朋友页是同一副架子、同一套找法，只有这几处不一样
const findPages = {
  mine: {
    title: "HiGitHub",
    heading: "我的星标",
    script: "home/main",
    inputLabel: "找一个星标过的项目",
  },
  friends: {
    title: "朋友 · HiGitHub",
    heading: "朋友的星标",
    script: "home/friends",
    inputLabel: "在朋友的星标里找",
  },
};

/** 「找」的页面架子：顶栏、输入框、分类条、时间轴、墙、预览栏。data 整份嵌进页面 */
export function renderFindPage(input: {
  page: keyof typeof findPages;
  data: unknown;
  assetVersion: string;
}): string {
  const { title, heading, script, inputLabel } = findPages[input.page];
  const tab = (page: keyof typeof findPages, href: string, text: string) =>
    `<a class="tab${page === input.page ? " is-on" : ""}" href="${href}"${page === input.page ? ' aria-current="page"' : ""}>${text}</a>`;
  const only = (page: keyof typeof findPages, html: string) =>
    page === input.page ? html : "";
  return paperDocument({
    title,
    styles: ["home", "sync", "constellation"],
    script,
    assetVersion: input.assetVersion,
    bodyClass: "is-booting",
    body: `
    <a class="skip" href="#wall">跳到封面墙</a>
    <div class="page" id="page">
      <header class="top">
        <a class="brand" href="/" aria-label="HiGitHub 首页">${brandStar}<span class="brand-name">HiGitHub</span></a>
        <nav class="tabs" aria-label="看谁的星标">
          ${tab("mine", "/", "我的")}
          ${tab("friends", "/friends", "朋友")}
        </nav>
        <div class="top-space"></div>
        ${only("mine", '<button class="sync" id="sync" type="button" aria-haspopup="dialog" aria-expanded="false" hidden></button>')}
        <button class="me" id="me" type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="我的账号和设置"></button>
      </header>

      <div class="finder-sentinel" id="finder-sentinel" aria-hidden="true"></div>
      <div class="finder" id="finder">
        <div class="finder-row">
          <button class="finder-home" id="finder-home" type="button" aria-label="回到顶部" tabindex="-1">${brandStar}</button>
          <label class="finder-field" for="q">
            <svg class="finder-glass" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5L21 21"></path></svg>
            <span class="finder-box">
              <input class="finder-input" id="q" type="text" inputmode="search" enterkeyhint="search" \
autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" \
aria-label="${inputLabel}" aria-controls="wall">
              <span class="finder-ghost" id="ghost" aria-hidden="true"><span class="ghost-lead">说说你还记得的</span><span class="ghost-eg" id="ghost-eg"></span></span>
            </span>
          </label>
          <div class="finder-side">
            <button class="cue-chip" id="time-chip" type="button" hidden></button>
            <button class="finder-clear" id="clear" type="button" hidden>清空<kbd>Esc</kbd></button>
            <div class="finder-count" id="count" aria-live="polite" aria-atomic="true"><b id="count-n">0</b><span id="count-unit">个星标</span></div>
          </div>
        </div>
      </div>

      <section class="cues" aria-label="线索">
        ${only("friends", '<nav class="cats cats--people" id="people" aria-label="看哪位朋友的"></nav>')}
        <nav class="cats" id="cats" aria-label="按分类看"></nav>
        <nav class="cats cats--sub" id="subcats" aria-label="子分类" hidden></nav>
        <div class="timeline" id="timeline"></div>
      </section>

      <main class="stage">
        <h1 class="visually-hidden">${heading}</h1>
        <noscript><p class="noscript">这一页要用浏览器脚本来找项目，请打开脚本后刷新。</p></noscript>
        <div class="wall" id="wall" role="listbox" tabindex="0" aria-label="封面墙"></div>
        <div class="empty" id="empty" hidden></div>
      </main>
    </div>

    <aside class="inspector" id="inspector" aria-label="项目预览" hidden></aside>
    <div class="hints" id="hints" aria-hidden="true"></div>
    <div class="layer" id="layer"></div>
    <div class="toasts" id="toasts" role="status" aria-live="polite"></div>
    <script type="application/json" id="library-data">${embedJson(input.data)}</script>`,
  });
}

/**
 * 登录页：一句话「星标过的，都找得到。」，背景是一面慢慢漂的星图墙。
 * 关了「允许新朋友加入」时，写明新朋友进不来、已经加入的照常登录。
 */
export function renderLoginPage(input: {
  registrationOpen: boolean;
  assetVersion: string;
  notice?: string | undefined;
}): string {
  const closed = !input.registrationOpen;
  return paperDocument({
    title: "登录 · HiGitHub",
    styles: ["login", "constellation"],
    script: "home/login",
    assetVersion: input.assetVersion,
    bodyClass: `login-page${closed ? " is-closed" : ""}`,
    body: `
    <div class="sky" id="sky" aria-hidden="true"></div>
    <header class="login-top">
      <span class="brand">${brandStar}<span class="brand-name">HiGitHub</span></span>
    </header>
    <main class="login">
      <h1 class="login-title"><span>星标过的，</span><span><i>都找得到。</i></span></h1>
      <p class="login-lead">${closed ? "这里现在不接受新朋友加入。已经加入的朋友，照常用 GitHub 登录。" : "在 GitHub 上点过的星，凭你还记得的一点线索找回来——它是干什么的、长什么样、大概什么时候点的。"}</p>
      ${input.notice ? `<p class="login-notice" role="alert">${escapeHtml(input.notice)}</p>` : ""}
      <div class="login-act">
        <a class="btn btn--primary login-btn" href="/login/github">
          <svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.58 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.1.68-.22.68-.49 0-.24-.01-1.04-.01-1.89-2.51.47-3.16-.63-3.36-1.2-.11-.29-.6-1.2-1.02-1.44-.35-.19-.85-.67-.01-.68.79-.01 1.35.74 1.54 1.05.9 1.55 2.34 1.11 2.91.85.09-.67.35-1.11.64-1.37-2.22-.26-4.55-1.14-4.55-5.05 0-1.11.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05a9.2 9.2 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.92-2.34 4.79-4.56 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.59.69.49A10.02 10.02 0 0 0 22 12.25C22 6.58 17.52 2 12 2z"></path></svg>
          <span>用 GitHub 登录</span>
        </a>
        <p class="login-note">${closed ? "还没加入过？请联系这个站的主人。" : "登录后，从 GitHub 读取你点过的星。"}</p>
      </div>
      <ul class="login-facts">
        <li><b>自己部署</b><span>开源，收藏和整理结果都在你自己的机器上。</span></li>
        <li><b>和几个朋友一起用</b><span>看看朋友最近点了什么星；也可以把自己的设成只有自己看得到。</span></li>
        <li><b>人齐了就关门</b><span>朋友都进来以后关掉加入，已经在里面的照常使用。</span></li>
      </ul>
    </main>`,
  });
}
