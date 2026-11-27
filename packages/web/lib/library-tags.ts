import type { Collection, CollectionSearch } from "../../catalog/index.ts";
import { escapeHtml } from "./html.ts";
import {
  searchHref,
  selectedTagCount,
  selectedTags,
  withTag,
  withoutTag,
  type LibraryLayout,
  type TagKind,
} from "./library-search.ts";

/**
 * 标签筛选面板：没输入时列出最常用的标签和次数，输入时列出匹配的；
 * 已选的标签排在最前，点一下去掉，点没选的加上。面板里每一项都是普通链接，没有脚本也能用。
 */

export interface TagFilterSource {
  /** 面板在哪个页面，点了标签就在这个页面里筛选 */
  path: "/" | "/friends";
  search: CollectionSearch;
  layout?: LibraryLayout;
  /** 拿来数标签次数的收藏 */
  collections: Collection[];
  /** 搜标签框里输入的字 */
  query?: string;
}

const sections: Array<{ kind: TagKind; title: string; common: number }> = [
  { kind: "usageTag", title: "用途标签", common: 20 },
  { kind: "techTag", title: "技术标签", common: 12 },
];
// 输入时最多列出多少个匹配的
const matchLimit = 30;

export function renderTagFilter(source: TagFilterSource): string {
  const selected = selectedTagCount(source.search);
  return `<details class="tag-filter" data-tag-panel>
    <summary class="control-button">标签<span class="tag-filter-count" data-tag-count${selected ? "" : " hidden"}>${selected}</span></summary>
    <div class="tag-filter-body">
      <input class="tag-filter-search" type="search" placeholder="搜标签…" aria-label="搜标签" autocomplete="off" data-tag-search>
      ${renderTagFilterList(source)}
    </div>
  </details>`;
}

/** 面板里的标签列表；打开面板或搜标签时，脚本单独要这一段换上 */
export function renderTagFilterList(source: TagFilterSource): string {
  return `<div class="tag-filter-list" data-tag-list data-selected-count="${selectedTagCount(source.search)}">${sections
    .map((section) => renderSection(source, section))
    .join("")}</div>`;
}

/** 某一类标签在这些收藏里各出现几次，次数多的在前，一样多按名字 */
export function countTags(
  collections: Collection[],
  kind: TagKind
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const collection of collections) {
    const tags =
      kind === "usageTag"
        ? collection.organization.usageTags
        : collection.organization.techTags;
    for (const tag of new Set(tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort(
      (left, right) =>
        right.count - left.count || left.tag.localeCompare(right.tag, "zh-CN")
    );
}

function renderSection(
  source: TagFilterSource,
  section: (typeof sections)[number]
): string {
  const counts = countTags(source.collections, section.kind);
  const selected = selectedTags(source.search, section.kind);
  const query = (source.query ?? "").trim().toLocaleLowerCase("zh-CN");
  const others = counts
    .filter(({ tag }) => !selected.includes(tag))
    .filter(
      ({ tag }) => !query || tag.toLocaleLowerCase("zh-CN").includes(query)
    )
    .slice(0, query ? matchLimit : section.common);
  const chosen = selected.map((tag) => ({
    tag,
    count: counts.find((entry) => entry.tag === tag)?.count ?? 0,
  }));
  const options = [
    ...chosen.map((entry) => renderOption(source, section.kind, entry, true)),
    ...others.map((entry) => renderOption(source, section.kind, entry, false)),
  ].join("");
  return `<section class="tag-filter-section" data-kind="${section.kind}">
    <h3>${section.title}</h3>
    ${options ? `<ul class="tag-filter-options">${options}</ul>` : `<p class="tag-filter-empty">${query ? "没有匹配的标签" : "还没有这类标签"}</p>`}
  </section>`;
}

function renderOption(
  source: TagFilterSource,
  kind: TagKind,
  entry: { tag: string; count: number },
  selected: boolean
): string {
  const next = selected
    ? withoutTag(source.search, kind, entry.tag)
    : withTag(source.search, kind, entry.tag);
  const href = searchHref(source.path, next, {
    layout: source.layout ?? "cards",
  });
  return `<li><a class="tag-option${selected ? " is-selected" : ""}" href="${escapeHtml(href)}"${selected ? ' aria-current="true"' : ""}>${escapeHtml(entry.tag)}<span class="tag-option-count">${entry.count}</span>${selected ? '<span class="tag-option-remove" aria-hidden="true">×</span>' : ""}</a></li>`;
}
