// 后台画的页面共用的外壳：侧栏、页头、手机底部导航、整页 HTML
import type { AuthenticatedUser } from "../../auth/index.ts";
import { assetVersion } from "./asset-routes.ts";
import { type NavData, renderCategoryTree } from "./category-tree.ts";
import { escapeHtml } from "./html.ts";
import { icon, iconPaths } from "./icons.ts";

interface CaptureState {
  open?: boolean | undefined;
  repositoryUrl?: string | undefined;
  errorMessage?: string | undefined;
}

export function renderShell(input: {
  user: AuthenticatedUser;
  nav: NavData;
  content: string;
  header?: string | undefined;
  capture?: CaptureState | undefined;
  refreshSeconds?: number | undefined;
}): string {
  return renderDocument(
    `<div class="app-shell">
      ${renderSidebar(input.user, input.nav, input.capture)}
      <div class="content-column">
        ${input.header ?? ""}
        <main class="content-main">${input.content}</main>
      </div>
      ${renderMobileTabbar(input.nav)}
    </div>`,
    { refreshSeconds: input.refreshSeconds }
  );
}

/**
 * 主要页面清单，侧栏底部和手机底部导航共用这一份：完整名字给侧栏，短名字给手机底部。
 * 「收藏库」在侧栏里就是上面的分类树，所以侧栏底部不再单列。
 */
const mainPages: Array<{
  href: string;
  label: string;
  shortLabel: string;
  key: NonNullable<NavData["active"]>;
  icon: keyof typeof iconPaths;
}> = [
  {
    href: "/",
    label: "收藏库",
    shortLabel: "收藏库",
    key: "library",
    icon: "grid",
  },
  {
    href: "/friends",
    label: "好朋友的收藏",
    shortLabel: "好朋友",
    key: "friends",
    icon: "friends",
  },
  {
    href: "/settings#/sync",
    label: "同步 Stars",
    shortLabel: "同步",
    key: "imports",
    icon: "import",
  },
  {
    href: "/settings#/archive",
    label: "归档",
    shortLabel: "归档",
    key: "archive",
    icon: "archive",
  },
  {
    href: "/settings",
    label: "设置",
    shortLabel: "设置",
    key: "settings",
    icon: "settings",
  },
];

/** 手机上的底部导航：侧栏收起后，主要页面从这里去；电脑宽度下不出现 */
function renderMobileTabbar(nav: NavData): string {
  return `<nav class="mobile-tabbar" aria-label="主要页面">${mainPages
    .map(
      (page) =>
        `<a class="tab-item" href="${page.href}"${nav.active === page.key ? ' aria-current="page"' : ""}>${icon(page.icon)}<span>${page.shortLabel}</span></a>`
    )
    .join("")}</nav>`;
}

function renderSidebar(
  user: AuthenticatedUser,
  nav: NavData,
  capture?: CaptureState
): string {
  const sidebarPages = mainPages
    .filter((page) => page.key !== "library")
    .map(
      (page) =>
        `<li><a class="nav-item${nav.active === page.key ? " is-active" : ""}" href="${page.href}">${icon(page.icon)}<span>\
${escapeHtml(page.label)}</span></a></li>`
    )
    .join("");
  // 在哪一页就去哪一页的搜索框；没有搜索框的页面去收藏库的
  const searchHrefForPage = `${nav.active === "friends" ? "/friends" : "/"}#search`;
  return `<aside class="sidebar">
    <a class="brand" href="/" aria-label="HiGitHub 首页">HiGitHub</a>
    <a class="icon-button mobile-search" href="${searchHrefForPage}" data-focus-search title="搜索" aria-label="搜索">${icon("search")}</a>
    <details class="capture-toggle"${capture?.open ? " open" : ""}>
      <summary class="capture-summary" aria-label="收藏项目">${icon("plus")}<span>收藏项目</span></summary>
      <form class="capture-form" action="/repositories/preview" method="post">
        <label class="visually-hidden" for="repository-url">GitHub 仓库链接</label>
        <input id="repository-url" name="repositoryUrl" type="url" inputmode="url" required placeholder="粘贴 GitHub 仓库链接" \
value="${escapeHtml(capture?.repositoryUrl ?? "")}">
        <button class="button button-primary" type="submit">开始收藏</button>
        ${capture?.errorMessage ? `<p class="form-error" role="alert">${escapeHtml(capture.errorMessage)}</p>` : ""}
      </form>
    </details>
    ${renderCategoryTree(nav)}
    <nav class="sidebar-footer" aria-label="其他功能">
      <ul class="nav-list">
        ${sidebarPages}
        <li><form action="/logout" method="post"><button class="nav-item" type="submit">${icon("logout")}<span>退出登录</span></button></form></li>
      </ul>
      <div class="account-row">
        ${
          user.avatarUrl
            ? `<img class="account-avatar" src="${escapeHtml(user.avatarUrl)}" alt="" width="24" height="24" loading="lazy">`
            : `\
<span class="account-avatar account-avatar-fallback" aria-hidden="true">${escapeHtml(user.login.slice(0, 1).toLocaleUpperCase())}</span>`
        }
        <span class="account-name">${escapeHtml(user.login)}</span>
      </div>
    </nav>
  </aside>`;
}

export function renderPageHeader(
  title: string,
  options: { backHref?: string; backLabel?: string } = {}
): string {
  return `<header class="content-header">
    <a class="control-button back-link" href="${options.backHref ?? "/"}">← ${escapeHtml(options.backLabel ?? "收藏库")}</a>
    ${title ? `<h1 class="page-title">${escapeHtml(title)}</h1>` : ""}
  </header>`;
}

export function renderStatusPage(title: string, description: string): string {
  return renderDocument(`
    <main class="centered-content">
      <section class="login-card" aria-labelledby="status-title">
        <p class="eyebrow">GitHub 登录</p>
        <h1 id="status-title">${escapeHtml(title)}</h1>
        <p class="empty-description">${escapeHtml(description)}</p>
        <a class="button button-primary" href="/login/github">重新登录</a>
      </section>
    </main>`);
}

function renderDocument(
  content: string,
  options: {
    refreshSeconds?: number | undefined;
  } = {}
): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="light">
    ${options.refreshSeconds ? `<meta http-equiv="refresh" content="${options.refreshSeconds}">` : ""}
    <title>HiGitHub</title>
    <link rel="stylesheet" href="/assets/tokens.css?v=${assetVersion}">
    <link rel="stylesheet" href="/assets/app.css?v=${assetVersion}">
    <link rel="stylesheet" href="/assets/constellation.css?v=${assetVersion}">
    <script src="/assets/app.js?v=${assetVersion}" defer></script>
  </head>
  <body>${content}</body>
</html>`;
}
