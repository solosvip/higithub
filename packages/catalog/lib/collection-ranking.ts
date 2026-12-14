// 搜索结果怎么分档、怎么排序，相关收藏怎么打分
import type {
  Collection,
  CollectionSearch,
  RelatedCollection,
} from "./types.ts";

/**
 * 相关度按重合的东西加权：同分类最能说明问题，用途标签说明"拿来干什么"，
 * 技术标签和语言只是弱信号。分数本身不展示，展示的是命中了哪些点。
 */
export function scoreRelated(
  target: Collection,
  candidate: Collection
): RelatedCollection {
  const reasons: string[] = [];
  let score = 0;
  // 同一个词（比如技术标签和主要语言都是 JavaScript）只算一次分、只写一次理由
  const counted = new Set<string>();
  const add = (reason: string, weight: number) => {
    const key = normalizeSearchValue(reason);
    if (counted.has(key)) return;
    counted.add(key);
    score += weight;
    reasons.push(reason);
  };
  if (candidate.category.id === target.category.id) {
    add(`同属${candidate.category.name}`, 3);
  } else if (
    candidate.category.parentId &&
    candidate.category.parentId === target.category.parentId
  ) {
    score += 1;
  }
  for (const tag of overlap(
    target.organization.usageTags,
    candidate.organization.usageTags
  )) {
    add(tag, 2);
  }
  for (const tag of overlap(
    target.organization.techTags,
    candidate.organization.techTags
  )) {
    add(tag, 1);
  }
  const language = candidate.repository.primaryLanguage;
  if (language && language === target.repository.primaryLanguage) {
    add(language, 1);
  }
  return { collection: candidate, score, reasons: reasons.slice(0, 3) };
}

function overlap(left: string[], right: string[]): string[] {
  const normalized = new Set(right.map(normalizeSearchValue));
  return left.filter((tag) => normalized.has(normalizeSearchValue(tag)));
}

/**
 * 收藏列表的唯一排序规则：有关键词时先按命中档次（见 matchTier），
 * 同一档里按所选排序，再相同就按编号定先后，保证每次结果一样。
 */
export function sortCollections<T>(
  items: T[],
  collectionOf: (item: T) => Collection,
  search: CollectionSearch
): T[] {
  const query = normalizeSearchValue(search.query ?? "");
  return items
    .map((item) => {
      const collection = collectionOf(item);
      // 没有关键词时大家都算第 0 档，只按所选排序
      const tier = query ? (matchTier(collection, query) ?? 0) : 0;
      return { item, collection, tier };
    })
    .sort(
      (left, right) =>
        left.tier - right.tier ||
        compareBySort(left.collection, right.collection, search.sort)
    )
    .map(({ item }) => item);
}

function compareBySort(
  left: Collection,
  right: Collection,
  sort: CollectionSearch["sort"]
): number {
  if (sort === "stars") {
    return (
      right.repository.stars - left.repository.stars ||
      left.repository.fullName.localeCompare(right.repository.fullName) ||
      left.id - right.id
    );
  }
  if (sort === "name") {
    return (
      left.repository.fullName.localeCompare(right.repository.fullName) ||
      left.id - right.id
    );
  }
  if (sort === "starred") {
    // 没有点星时间的（贴链接、「我也收藏」进来的）用收藏时间顶上
    const time = (collection: Collection) =>
      collection.starredAt ?? collection.collectedAt;
    return time(right).localeCompare(time(left)) || right.id - left.id;
  }
  return (
    right.collectedAt.localeCompare(left.collectedAt) || right.id - left.id
  );
}

export function normalizeSearchValue(value: string): string {
  return value.trim().toLocaleLowerCase("zh-CN");
}

/**
 * 关键词命中在哪一档，没命中返回 null。越靠前越准：
 * 名字里有的最可能就是要找的，GitHub 英文原文里的 open-source 之类最泛。
 */
export function matchTier(
  collection: Collection,
  query: string
): number | null {
  const { repository, organization } = collection;
  const tiers = [
    [repository.name, repository.owner, repository.fullName],
    [
      organization.oneLine,
      ...organization.usageTags,
      ...organization.techTags,
      ...(organization.aliases ?? []),
    ],
    [
      organization.detailedSummary,
      ...organization.capabilities,
      ...organization.scenarios,
    ],
    [repository.description ?? "", ...repository.topics],
  ];
  const tier = tiers.findIndex((fields) =>
    normalizeSearchValue(fields.join("\n")).includes(query)
  );
  return tier === -1 ? null : tier;
}
