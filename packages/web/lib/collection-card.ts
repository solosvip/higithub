import type { Collection } from "../../catalog/index.ts";
import {
  renderCategoryIcon,
  renderCoverMark,
  toneClass,
} from "./category-appearance.ts";
import { escapeHtml } from "./html.ts";
import type { TagKind } from "./library-search.ts";

/**
 * 收藏卡片：首页、详情页的相关收藏、好朋友的收藏、归档共用这一种。
 * 各页面的差别只在「点了去哪」「标签在哪个页面筛选」「卡片上另外带什么按钮」。
 */
export interface CardOptions {
  /** 整张卡片点进去的地址；不给就点不进去（归档的收藏没有详情页） */
  link?: { href: string; external?: boolean };
  /** 标签点了去哪；不给就只显示、不链接 */
  tagHref?: (kind: TagKind, tag: string) => string;
  /** 卡片正文顶上的一行小字，比如「谁收藏的」 */
  note?: string;
  /** 卡片底部的按钮，调用方拼好的 HTML */
  actions?: string;
  /** 能拖到左边分类上换分类 */
  draggable?: boolean;
  /** 给卡片一个页面内的锚点，「再显示」整页刷新后能直接停在这张 */
  anchor?: boolean;
  /** 有图片封面时它的地址；没有就只画色块封面 */
  coverSrc?: string | undefined;
}

const maxCardTags = 3;
const maxRowTags = 2;
const recentCount = 8;

export function renderCollectionCard(
  collection: Collection,
  options: CardOptions = {}
): string {
  const { repository, organization, category } = collection;
  return `<article class="collection-card ${toneClass(category.color)}${options.link ? " is-linked" : ""}"${itemAttributes(collection, options)}>
    ${renderCover(collection, "card-cover", options.coverSrc)}
    <div class="card-body">
      ${options.note ? `<p class="card-note">${escapeHtml(options.note)}</p>` : ""}
      <div class="card-heading">
        ${renderCategoryBadge(collection)}
        <div class="card-title"><h2>${renderTitle(collection, options)}</h2><p class="repository-owner">${escapeHtml(repository.owner)}</p></div>
        ${renderStars(repository.stars)}
      </div>
      <p class="card-purpose">${escapeHtml(organization.oneLine)}</p>
      <div class="card-tag-row">
        <ul class="card-tags">${renderCardTags(collection, options.tagHref, maxCardTags)}</ul>
        <span class="card-language">${renderLanguage(repository.primaryLanguage)}</span>
      </div>
      ${options.actions ? `<div class="card-actions">${options.actions}</div>` : ""}
    </div>
  </article>`;
}

/** 紧凑列表的一行：不带封面，项目名和用途各一行，一屏能扫十几条 */
export function renderCollectionRow(
  collection: Collection,
  options: CardOptions = {}
): string {
  const { repository, organization, category } = collection;
  return `<article class="collection-row ${toneClass(category.color)}${options.link ? " is-linked" : ""}"${itemAttributes(collection, options)}>
    ${renderCategoryBadge(collection)}
    <div class="row-main"><h2>${renderTitle(collection, options)}</h2><p class="row-purpose">${escapeHtml(organization.oneLine)}</p></div>
    <ul class="card-tags row-tags">${renderCardTags(collection, options.tagHref, maxRowTags)}</ul>
    <span class="card-language">${renderLanguage(repository.primaryLanguage)}</span>
    ${renderStars(repository.stars)}
  </article>`;
}

function itemAttributes(collection: Collection, options: CardOptions): string {
  return `${options.anchor ? ` id="collection-${collection.id}"` : ""}${options.draggable ? ` data-collection-id="${collection.id}"` : ""}`;
}

function renderTitle(collection: Collection, options: CardOptions): string {
  const name = escapeHtml(collection.repository.name);
  if (!options.link) return name;
  return `<a href="${escapeHtml(options.link.href)}"${options.link.external ? ' target="_blank" rel="noreferrer"' : ""}>${name}</a>`;
}

function renderCategoryBadge(collection: Collection): string {
  const name = escapeHtml(collection.category.name);
  return `<span class="card-category" title="${name}">${renderCategoryIcon(collection.category)}<span class="visually-hidden">分类：${name}</span></span>`;
}

function renderStars(stars: number): string {
  return `<span class="card-stars"><span class="star-icon" aria-hidden="true">★</span><span class="visually-hidden">Stars </span>${stars.toLocaleString("zh-CN")}</span>`;
}

/** 首页顶上那一排；传进来的收藏要已经按收藏时间从新到旧排好 */
export function renderRecentStrip(
  collections: Collection[],
  coverUrls: Map<number, string>
): string {
  const cards = collections
    .slice(0, recentCount)
    .map(
      (collection) =>
        `<li><a class="recent-card" href="/collections/${collection.id}">${renderCover(collection, "recent-cover", coverUrls.get(collection.id))}<span class="recent-name">${escapeHtml(collection.repository.name)}</span><span class="recent-purpose">${escapeHtml(collection.organization.oneLine)}</span></a></li>`
    )
    .join("");
  return `<section class="recent-strip" aria-labelledby="recent-title">
    <h2 class="library-heading" id="recent-title">最近收藏</h2>
    <ul class="recent-row">${cards}</ul>
  </section>`;
}

/**
 * 封面：先画色块封面（兜底封面）打底——分类色、分类图标和项目名直接画出来，不依赖外部图片；
 * 有图片封面就盖在上面，图片打不开时自动藏起来，露出下面的色块。
 * 封面只是装饰，项目名在卡片正文里另有一份，所以对读屏隐藏。
 */
export function renderCover(
  collection: Collection,
  className: string,
  photoSrc?: string
): string {
  const { repository, category } = collection;
  const avatar = repository.ownerAvatarUrl
    ? `<img class="cover-avatar" src="${escapeHtml(repository.ownerAvatarUrl)}" alt="" loading="lazy" data-hide-when-broken>`
    : "";
  const photo = photoSrc
    ? `<img class="cover-photo" src="${escapeHtml(photoSrc)}" alt="" loading="lazy" data-hide-when-broken>`
    : "";
  return `<div class="${className} cover-generated ${toneClass(category.color)}" aria-hidden="true">${renderCoverMark(category.icon)}<div class="cover-text"><span class="cover-name">${escapeHtml(repository.name)}</span><span class="cover-owner">${avatar}<span>${escapeHtml(repository.owner)}</span></span></div>${photo}</div>`;
}

// 用途标签在前、技术标签在后，去掉重名的和跟主要语言同名的（语言在同一行右边已经有了）
function renderCardTags(
  collection: Collection,
  tagHref: CardOptions["tagHref"],
  max: number
): string {
  const language = collection.repository.primaryLanguage?.toLowerCase();
  const seen = new Set<string>();
  const tags = [
    ...collection.organization.usageTags.map((tag) => ({
      kind: "usageTag" as const,
      tag,
    })),
    ...collection.organization.techTags.map((tag) => ({
      kind: "techTag" as const,
      tag,
    })),
  ].filter(({ tag }) => {
    if (!tag || seen.has(tag) || tag.toLowerCase() === language) return false;
    seen.add(tag);
    return true;
  });
  return tags
    .slice(0, max)
    .map(({ kind, tag }) => {
      const label = escapeHtml(tag);
      if (!tagHref) return `<li><span class="tag">${label}</span></li>`;
      return `<li><a class="tag" href="${escapeHtml(tagHref(kind, tag))}">${label}</a></li>`;
    })
    .join("");
}

const languageDotSuffixes: Record<string, string> = {
  JavaScript: "javascript",
  TypeScript: "typescript",
  Python: "python",
  Java: "java",
  Go: "go",
  Rust: "rust",
  C: "c",
  "C++": "cpp",
  "C#": "csharp",
  Ruby: "ruby",
  PHP: "php",
  Swift: "swift",
  Kotlin: "kotlin",
  Shell: "shell",
  HTML: "html",
  CSS: "css",
  Vue: "vue",
  Markdown: "markdown",
};

export function renderLanguage(language: string | null | undefined): string {
  if (!language) return "未标注语言";
  const suffix = languageDotSuffixes[language];
  return `<span class="lang-dot${suffix ? ` lang-${suffix}` : ""}" aria-hidden="true"></span>${escapeHtml(language)}`;
}
