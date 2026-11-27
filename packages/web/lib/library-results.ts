import type {
  Category,
  Collection,
  CollectionSearch,
} from "../../catalog/index.ts";
import {
  renderCollectionCard,
  renderCollectionRow,
  renderRecentStrip,
  type CardOptions,
} from "./collection-card.ts";
import { escapeHtml } from "./html.ts";
import {
  hasSearchConditions,
  pageSize,
  searchConditions,
  searchHref,
  withTag,
  type LibraryLayout,
} from "./library-search.ts";

/**
 * 首页的结果区：条件小块、最近收藏、结果网格、「再显示 30 个」。
 * 整页和脚本要的片段用的是同一段输出，所以有没有脚本看到的结果完全一样。
 */

export interface LibraryView {
  categories: Category[];
  /** 本人全部收藏（按收藏时间从新到旧），最近收藏和空库提示要用 */
  allCollections: Collection[];
  /** 按当前条件筛好、排好的结果 */
  results: Collection[];
  search: CollectionSearch;
  layout: LibraryLayout;
  /** 有图片封面的收藏 → 封面图片地址 */
  coverUrls: Map<number, string>;
}

export function renderLibraryResults(view: LibraryView, limit: number): string {
  const { results, search, layout } = view;
  const clearHref = escapeHtml(searchHref("/", { sort: "recent" }, { layout }));
  const hasConditions = hasSearchConditions(search);
  const showRecent = !hasConditions && view.allCollections.length > 0;
  const shown = results.slice(0, limit);
  // tabindex 让脚本换完结果后能把焦点放回这里，键盘用户不会掉回页面顶上
  return `<div class="library-results" id="library-results" data-total="${results.length}" tabindex="-1">
    ${hasConditions ? renderConditionBar(view) : ""}
    ${!results.length && hasConditions ? `<section class="no-results"><h2>当前条件没有匹配项目</h2><p>收藏仍然保存在库中，可以调整条件或清空后重新查看。</p><a class="button button-secondary" href="${clearHref}">清空全部条件</a></section>` : ""}
    ${!view.allCollections.length ? '<section class="no-results"><h2>还没有收藏项目</h2><p>点左边的「收藏项目」，粘贴一个 GitHub 仓库链接开始。</p></section>' : ""}
    ${showRecent ? renderRecentStrip(view.allCollections, view.coverUrls) : ""}
    ${
      results.length
        ? `<div class="library-all">
      <h2 class="library-heading">${hasConditions ? "筛选结果" : "全部收藏"}${renderCount(shown.length, results.length)}</h2>
      <section class="${layout === "list" ? "collection-list" : "collection-grid"}" data-result-items aria-label="收藏项目">${shown.map((collection) => renderLibraryItem(collection, view)).join("")}</section>
      ${renderLoadMore(view, shown.length)}
    </div>
    <p class="drag-hint">把项目拖到左边的分类上，就能放进那个分类</p>`
        : ""
    }
  </div>`;
}

/** 分批加载的下一批：接着的卡片、更新后的计数、再下一批的入口 */
export function renderLibraryMore(view: LibraryView, from: number): string {
  const batch = view.results.slice(from, from + pageSize);
  const shown = from + batch.length;
  return `<div class="library-more">
    ${renderCount(shown, view.results.length)}
    <div class="more-items">${batch.map((collection) => renderLibraryItem(collection, view)).join("")}</div>
    ${renderLoadMore(view, shown)}
  </div>`;
}

/** 自己收藏库里的卡片：点进详情、标签加进当前条件、能拖到分类上 */
export function renderLibraryCard(
  collection: Collection,
  search: CollectionSearch,
  coverSrc?: string
): string {
  return renderCollectionCard(collection, {
    ...libraryItemOptions(collection, search, "cards"),
    coverSrc,
  });
}

function renderLibraryItem(collection: Collection, view: LibraryView): string {
  const options = {
    ...libraryItemOptions(collection, view.search, view.layout),
    coverSrc: view.coverUrls.get(collection.id),
  };
  return view.layout === "list"
    ? renderCollectionRow(collection, options)
    : renderCollectionCard(collection, options);
}

function libraryItemOptions(
  collection: Collection,
  search: CollectionSearch,
  layout: LibraryLayout
): CardOptions {
  return {
    link: { href: `/collections/${collection.id}` },
    tagHref: (kind, tag) =>
      searchHref("/", withTag(search, kind, tag), { layout }),
    draggable: true,
    anchor: true,
  };
}

function renderCount(shown: number, total: number): string {
  return `<span class="library-count">已显示 ${shown} / 共 ${total}</span>`;
}

// 没有脚本时是一个普通链接，点了整页多显示一批并停在新的第一张；有脚本时滚到附近自动加载
function renderLoadMore(view: LibraryView, shown: number): string {
  const next = view.results[shown];
  if (!next) return "";
  const href = `${searchHref("/", view.search, { limit: shown + pageSize, layout: view.layout })}#collection-${next.id}`;
  return `<a class="button button-secondary load-more" href="${escapeHtml(href)}" data-next-from="${shown}">再显示 ${Math.min(pageSize, view.results.length - shown)} 个</a>`;
}

function renderConditionBar(view: LibraryView): string {
  const chips = searchConditions(view.search, view.categories)
    .map(
      ({ label, without }) =>
        `<li><a class="condition-chip" href="${escapeHtml(searchHref("/", without, { layout: view.layout }))}" aria-label="去掉条件：${escapeHtml(label)}">${escapeHtml(label)}<span class="condition-remove" aria-hidden="true">×</span></a></li>`
    )
    .join("");
  return `<div class="condition-bar">
    <span class="condition-label">当前条件</span>
    <ul class="condition-chips">${chips}</ul>
    <a class="condition-clear" href="${escapeHtml(searchHref("/", { sort: "recent" }, { layout: view.layout }))}">清空全部条件</a>
  </div>`;
}
