// 「好朋友的收藏」页，和它顶上的搜索筛选条
import type { AuthenticatedUser } from "../../auth/index.ts";
import type {
  Collection,
  CollectionSearch,
  SharedCollection,
} from "../../catalog/index.ts";
import type { NavData } from "./category-tree.ts";
import { renderCollectionCard } from "./collection-card.ts";
import { escapeHtml } from "./html.ts";
import { icon } from "./icons.ts";
import {
  type LibraryLayout,
  hasSearchConditions,
  searchConditions,
  searchHref,
  withTag,
} from "./library-search.ts";
import { renderTagFilter } from "./library-tags.ts";
import { renderShell } from "./page-shell.ts";

function renderSearchControls(
  search: CollectionSearch,
  nav: NavData,
  options: {
    action?: "/" | "/friends";
    source?: Collection[];
    /** 收藏库的条件在结果区里显示成小块，这里就不再重复一行文字 */
    showConditions?: boolean;
    /** 只有收藏库首页有卡片 / 列表两种视图 */
    layout?: LibraryLayout;
  } = {}
): string {
  const action = options.action ?? "/";
  const showConditions = options.showConditions ?? true;
  const all = options.source ?? nav.collections;
  const languages = uniqueSorted(
    all.flatMap((item) =>
      item.repository.primaryLanguage ? [item.repository.primaryLanguage] : []
    )
  );
  const hasTags = all.some(
    (item) =>
      item.organization.usageTags.length || item.organization.techTags.length
  );
  const conditions = searchConditions(search, nav.categories)
    .map(({ label }) => label)
    .join("、");
  const hasConditions = hasSearchConditions(search);
  // 下拉框之外的当前条件放进隐藏字段，没有脚本时提交表单也不会丢
  const hidden = [
    ["categoryId", search.categoryId],
    ["view", options.layout === "list" ? "list" : undefined],
    ...(search.usageTags ?? []).map((tag) => ["usageTag", tag]),
    ...(search.techTags ?? []).map((tag) => ["techTag", tag]),
  ]
    .filter(([, value]) => value)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(value ?? "")}">`
    )
    .join("");
  return `<header class="content-header">
    <form class="search-form" action="${action}" method="get">
      <div class="search-field">
        ${icon("search")}
        <input id="search" name="q" type="search" value="${escapeHtml(search.query ?? "")}" placeholder="搜索用途、能力或项目名…" aria-label="关键词">
      </div>
      <div class="controls-group">
        <select name="language" aria-label="主要语言"><option value="">全部语言</option>${languages
          .map(
            (language) =>
              `<option value="${escapeHtml(language)}"${search.language === language ? " selected" : ""}>${escapeHtml(language)}</option>`
          )
          .join("")}</select>
        <span class="separator" aria-hidden="true"></span>
        <select name="sort" aria-label="排序">
          <option value="recent"${search.sort === "recent" ? " selected" : ""}>最近收藏</option>
          <option value="stars"${search.sort === "stars" ? " selected" : ""}>Stars 最多</option>
          <option value="name"${search.sort === "name" ? " selected" : ""}>名称排序</option>
        </select>
        ${
          hasTags
            ? `<span class="separator" aria-hidden="true"></span>
        ${renderTagFilter({ path: action, search, layout: options.layout ?? "cards", collections: all })}`
            : ""
        }
        ${options.layout ? `<span class="separator" aria-hidden="true"></span>${renderViewToggle(search, options.layout)}` : ""}
        <span class="separator" aria-hidden="true" data-manual-submit></span>
        <button class="control-button" type="submit" data-manual-submit>筛选</button>
        ${hasConditions && showConditions ? `<a class="control-button" href="${action}">清空全部条件</a>` : ""}
      </div>
      ${hidden}
    </form>
    ${conditions && showConditions ? `<p class="current-conditions">当前条件：${escapeHtml(conditions)}</p>` : ""}
  </header>`;
}

/** 卡片 / 紧凑列表切换：普通链接，切过去条件不变 */
function renderViewToggle(
  search: CollectionSearch,
  layout: LibraryLayout
): string {
  const option = (
    value: LibraryLayout,
    iconName: "grid" | "list",
    label: string
  ) =>
    `<a class="control-button view-option" href="${escapeHtml(searchHref("/", search, { layout: value }))}" \
data-view="${value}"${layout === value ? ' aria-current="true"' : ""} title="${label}">${icon(iconName)}<span class="visually-hidden">${label}</span></a>`;
  return `<div class="view-toggle" role="group" aria-label="显示方式">${option("cards", "grid", "卡片")}${option("list", "list", "紧凑列表")}</div>`;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

export function renderFriends(
  user: AuthenticatedUser,
  nav: NavData,
  items: SharedCollection[],
  allItems: SharedCollection[],
  search: CollectionSearch,
  coverUrls: Map<number, string>
): string {
  const hasConditions = hasSearchConditions(search);
  const cards = items
    .map(({ owner, collection }) =>
      renderCollectionCard(collection, {
        link: { href: collection.repository.canonicalUrl, external: true },
        tagHref: (kind, tag) =>
          searchHref("/friends", withTag({ sort: "recent" }, kind, tag)),
        coverSrc: coverUrls.get(collection.id),
        note: `${owner.name ?? owner.login} 收藏的`,
        actions: `<form action="/repositories/preview" method="post"><input type="hidden" name="repositoryUrl" \
value="${escapeHtml(collection.repository.canonicalUrl)}"><button class="button button-quiet" type="submit">我也收藏</button></form>`,
      })
    )
    .join("");
  const emptyText = hasConditions
    ? "换个词或清空条件再看看。"
    : "等其他人在设置里打开「分享我的收藏」，他们的收藏就会出现在这里。";
  return renderShell({
    user,
    nav,
    header: renderSearchControls(search, nav, {
      action: "/friends",
      source: allItems.map((item) => item.collection),
    }),
    content: `
      <h1 class="visually-hidden">好朋友的收藏</h1>
      <p class="empty-description">这里只显示别人公开出来、而你还没有收藏过的项目。</p>
      ${
        cards
          ? `<section class="collection-grid">${cards}</section>`
          : `<section class="no-results"><h2>\
${hasConditions ? "当前条件没有匹配项目" : "还没有人公开收藏"}</h2><p>${emptyText}</p>${hasConditions ? '<a class="button button-secondary" href="/friends">清空全部条件</a>' : ""}\
</section>`
      }`,
  });
}
