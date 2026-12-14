// 收藏和草稿在表里的样子，和整理标签的小工具
import type { RepositorySnapshot } from "../../github/index.ts";
import type { Organization } from "../../organizer/index.ts";
import {
  type CategoryColor,
  type CategoryIcon,
  type Collection,
  type CollectionDetails,
  type CollectionDraft,
  maxTechTagLength,
  maxUsageTagLength,
} from "./types.ts";
import { usageTagKey } from "./usage-tags.ts";

export const collectionSelect = `
  SELECT collections.id, collections.repository_json,
         collections.organization_json, collections.status,
         collections.source,
         collections.collected_at, collections.starred_at,
         categories.id AS category_id,
         categories.name AS category_name,
         categories.parent_id AS category_parent_id,
         categories.position AS category_position,
         categories.enabled AS category_enabled,
         categories.color AS category_color,
         categories.icon AS category_icon,
         categories.note AS category_note
    FROM collections
    JOIN categories ON categories.id = collections.category_id
                   AND categories.user_id = collections.user_id`;

export interface DraftRow {
  id: string;
  repository_json: string;
  organization_json: string | null;
}

export interface CollectionRow {
  id: number;
  repository_json: string;
  organization_json: string;
  status: "active" | "archived";
  source: "stars" | "manual";
  collected_at: string;
  starred_at: string | null;
  category_id: string;
  category_name: string;
  category_parent_id: string | null;
  category_position: number;
  category_enabled: number;
  category_color: string;
  category_icon: string;
  category_note: string;
}

export function collectionRepositoryId(collection: Collection): number {
  return collection.repository.id;
}

export function draftFromRow(row: DraftRow): CollectionDraft {
  return {
    id: row.id,
    repository: JSON.parse(row.repository_json) as RepositorySnapshot,
    organization: row.organization_json
      ? (JSON.parse(row.organization_json) as Organization)
      : null,
  };
}

export function collectionFromRow(row: CollectionRow): Collection {
  return {
    id: row.id,
    repository: JSON.parse(row.repository_json) as Omit<
      RepositorySnapshot,
      "readme"
    >,
    organization: JSON.parse(row.organization_json) as Organization,
    category: {
      id: row.category_id,
      name: row.category_name,
      parentId: row.category_parent_id,
      position: row.category_position,
      enabled: row.category_enabled === 1,
      color: row.category_color as CategoryColor,
      icon: row.category_icon as CategoryIcon,
      note: row.category_note,
    },
    status: row.status,
    source: row.source,
    collectedAt: row.collected_at,
    starredAt: row.starred_at,
  };
}

export function collectionTags(
  tags: Pick<CollectionDetails, "usageTags" | "techTags">,
  previous: Organization
): Pick<CollectionDetails, "usageTags" | "techTags"> {
  return {
    usageTags: normalizeTags(
      tags.usageTags,
      previous.usageTags,
      "用途标签",
      maxUsageTagLength
    ),
    techTags: normalizeTags(
      tags.techTags,
      previous.techTags,
      "技术标签",
      maxTechTagLength
    ),
  };
}

/**
 * 两份标签是不是同一套（顺序不算）。用途标签按标签表认「同一个」的办法比：
 * 存的时候会换成表里的写法，只差空格或大小写不是用户改的。
 */
export function sameCollectionTags(
  left: Pick<CollectionDetails, "usageTags" | "techTags">,
  right: Pick<CollectionDetails, "usageTags" | "techTags">
): boolean {
  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((tag) => b.includes(tag));
  return (
    same(left.usageTags.map(usageTagKey), right.usageTags.map(usageTagKey)) &&
    same(left.techTags, right.techTags)
  );
}

function normalizeTags(
  tags: string[],
  previous: string[],
  label: string,
  maxLength: number
): string[] {
  const normalized = tags.map((tag) => {
    const value = tag.trim().replaceAll(/\s+/gu, " ");
    if (!value) throw new Error(`${label}不能为空`);
    // 已有标签仍可保留，即使它来自限制生效前的收藏。
    if (value.length > maxLength && !previous.includes(tag)) {
      throw new Error(`${label}最多 ${maxLength} 个字符`);
    }
    return value;
  });
  const unique = [
    ...new Map(
      normalized.map((tag) => [tag.toLocaleLowerCase("zh-CN"), tag])
    ).values(),
  ];
  if (unique.length > 4) throw new Error("每类标签最多保留 4 个");
  return unique;
}
