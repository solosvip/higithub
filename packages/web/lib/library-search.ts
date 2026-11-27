import type { Category, CollectionSearch } from "../../catalog/index.ts";

/**
 * 收藏库的筛选条件和网址之间的来回翻译。
 * 网址是条件的唯一载体：整页、结果区片段、条件小块、卡片标签、分批加载都从这里生成链接。
 */

export type TagKind = "usageTag" | "techTag";

/** 首页结果的两种排法：带封面的卡片，或一行一个的紧凑列表 */
export type LibraryLayout = "cards" | "list";

/** 一批显示多少张卡片 */
export const pageSize = 30;

export function searchFromUrl(url: URL): CollectionSearch {
  const sortValue = url.searchParams.get("sort");
  const search: CollectionSearch = {
    sort: sortValue === "stars" || sortValue === "name" ? sortValue : "recent",
  };
  const query = url.searchParams.get("q")?.trim();
  const categoryId = url.searchParams.get("categoryId")?.trim();
  const language = url.searchParams.get("language")?.trim();
  const usageTags = url.searchParams.getAll("usageTag").filter(Boolean);
  const techTags = url.searchParams.getAll("techTag").filter(Boolean);
  if (query) search.query = query;
  if (categoryId) search.categoryId = categoryId;
  if (language) search.language = language;
  if (usageTags.length) search.usageTags = usageTags;
  if (techTags.length) search.techTags = techTags;
  return search;
}

/** 网址里要显示多少张：不写就是一批，写了按整批往上取 */
export function limitFromUrl(url: URL): number {
  const value = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
  return Number.isFinite(value) && value > pageSize
    ? Math.ceil(value / pageSize) * pageSize
    : pageSize;
}

export function layoutFromUrl(url: URL): LibraryLayout {
  return url.searchParams.get("view") === "list" ? "list" : "cards";
}

/** 分批加载时从第几张接着给 */
export function batchStartFromUrl(url: URL): number {
  const value = Number.parseInt(url.searchParams.get("from") ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function hasSearchConditions(search: CollectionSearch): boolean {
  return Boolean(
    search.query ||
    search.categoryId ||
    search.language ||
    search.usageTags?.length ||
    search.techTags?.length ||
    search.sort !== "recent"
  );
}

export function searchHref(
  path: string,
  search: CollectionSearch,
  options: { limit?: number; layout?: LibraryLayout } = {}
): string {
  const limit = options.limit ?? pageSize;
  const params = new URLSearchParams();
  if (search.query) params.set("q", search.query);
  if (search.categoryId) params.set("categoryId", search.categoryId);
  if (search.language) params.set("language", search.language);
  for (const tag of search.usageTags ?? []) params.append("usageTag", tag);
  for (const tag of search.techTags ?? []) params.append("techTag", tag);
  if (search.sort !== "recent") params.set("sort", search.sort);
  if (options.layout === "list") params.set("view", "list");
  if (limit > pageSize) params.set("limit", String(limit));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** 在当前条件上加一个标签；已经在条件里就原样返回 */
export function withTag(
  search: CollectionSearch,
  kind: TagKind,
  tag: string
): CollectionSearch {
  const tags = selectedTags(search, kind);
  return tags.includes(tag)
    ? search
    : { ...search, [tagField(kind)]: [...tags, tag] };
}

/** 当前条件里某一类已选的标签 */
export function selectedTags(
  search: CollectionSearch,
  kind: TagKind
): string[] {
  return search[tagField(kind)] ?? [];
}

/** 当前条件里一共选了几个标签 */
export function selectedTagCount(search: CollectionSearch): number {
  return (search.usageTags?.length ?? 0) + (search.techTags?.length ?? 0);
}

// 网址参数叫 usageTag / techTag，条件对象里叫 usageTags / techTags
function tagField(kind: TagKind): "usageTags" | "techTags" {
  return kind === "usageTag" ? "usageTags" : "techTags";
}

export interface SearchCondition {
  label: string;
  /** 去掉这一项之后剩下的条件 */
  without: CollectionSearch;
}

/** 当前生效的每一项条件，以及去掉它之后剩下什么 */
export function searchConditions(
  search: CollectionSearch,
  categories: Category[]
): SearchCondition[] {
  const conditions: SearchCondition[] = [];
  if (search.query) {
    const { query: _query, ...without } = search;
    conditions.push({ label: `关键词“${search.query}”`, without });
  }
  if (search.categoryId) {
    const { categoryId: _categoryId, ...without } = search;
    const category = categories.find(({ id }) => id === search.categoryId);
    conditions.push({ label: category?.name ?? search.categoryId, without });
  }
  if (search.language) {
    const { language: _language, ...without } = search;
    conditions.push({ label: search.language, without });
  }
  for (const tag of search.usageTags ?? []) {
    conditions.push({
      label: tag,
      without: withoutTag(search, "usageTag", tag),
    });
  }
  for (const tag of search.techTags ?? []) {
    conditions.push({
      label: tag,
      without: withoutTag(search, "techTag", tag),
    });
  }
  if (search.sort !== "recent") {
    conditions.push({
      label: search.sort === "stars" ? "Stars 最多" : "名称排序",
      without: { ...search, sort: "recent" },
    });
  }
  return conditions;
}

/** 从当前条件里去掉一个标签 */
export function withoutTag(
  search: CollectionSearch,
  kind: TagKind,
  tag: string
): CollectionSearch {
  const key = tagField(kind);
  const { [key]: tags = [], ...rest } = search;
  const remaining = tags.filter((value) => value !== tag);
  return remaining.length ? { ...rest, [key]: remaining } : rest;
}
