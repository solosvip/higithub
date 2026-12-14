// 收藏的查、搜、改、归档、删除，以及按 GitHub 星标同步
import { DatabaseSync } from "node:sqlite";

import { getEnabledCategory } from "./category-records.ts";
import {
  matchTier,
  normalizeSearchValue,
  scoreRelated,
  sortCollections,
} from "./collection-ranking.ts";
import {
  type CollectionRow,
  collectionFromRow,
  collectionSelect,
  collectionTags,
  sameCollectionTags,
} from "./collection-records.ts";
import { insertSuggestedTags } from "./pending-tags.ts";
import {
  type Catalog,
  type CollectedOrganization,
  type Collection,
  type HandEdited,
  maxCollectionOneLineLength,
  maxUsageTagLength,
} from "./types.ts";
import { canonicalUsageTags, fitTagChoice, transaction } from "./usage-tags.ts";

/** 收藏：查、搜、改、归档、删除，以及按 GitHub 星标同步 */
export function collectionMethods(
  database: DatabaseSync,
  userId: string,
  catalog: Catalog
) {
  return {
    findByRepositoryId(repositoryId) {
      const row = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.github_repository_id = ?`
        )
        .get(userId, repositoryId) as CollectionRow | undefined;
      return row ? collectionFromRow(row) : null;
    },
    getCollection(id) {
      const row = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.id = ?`
        )
        .get(userId, id) as CollectionRow | undefined;
      return row ? collectionFromRow(row) : null;
    },
    listCollections() {
      return catalog.searchCollections({ sort: "recent" });
    },
    searchCollections(search) {
      const status = search.status ?? "active";
      const collections = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.status = ?`
        )
        .all(userId, status)
        .map((row) => collectionFromRow(row as unknown as CollectionRow));
      const query = normalizeSearchValue(search.query ?? "");
      const usageTags = (search.usageTags ?? []).map(normalizeSearchValue);
      const techTags = (search.techTags ?? []).map(normalizeSearchValue);
      const selectedCategoryIds = search.categoryId
        ? new Set(
            catalog
              .listCategories()
              .filter(
                (category) =>
                  category.id === search.categoryId ||
                  category.parentId === search.categoryId
              )
              .map((category) => category.id)
          )
        : null;
      const filtered = collections.filter((collection) => {
        if (
          selectedCategoryIds &&
          !selectedCategoryIds.has(collection.category.id)
        ) {
          return false;
        }
        if (
          search.language &&
          normalizeSearchValue(collection.repository.primaryLanguage ?? "") !==
            normalizeSearchValue(search.language)
        ) {
          return false;
        }
        const collectionUsageTags =
          collection.organization.usageTags.map(normalizeSearchValue);
        if (!usageTags.every((tag) => collectionUsageTags.includes(tag))) {
          return false;
        }
        const collectionTechTags =
          collection.organization.techTags.map(normalizeSearchValue);
        if (!techTags.every((tag) => collectionTechTags.includes(tag))) {
          return false;
        }
        return !query || matchTier(collection, query) !== null;
      });
      return sortCollections(filtered, (collection) => collection, search);
    },
    setCollectionCategory(collectionId, categoryId) {
      const category = getEnabledCategory(database, userId, categoryId);
      if (!category) throw new Error("目标分类不存在或已停用");
      const result = database
        .prepare(
          "UPDATE collections SET category_id = ?, updated_at = ? WHERE id = ? AND user_id = ?"
        )
        .run(categoryId, new Date().toISOString(), collectionId, userId);
      if (result.changes !== 1) throw new Error("收藏不存在");
      return catalog.getCollection(collectionId) as Collection;
    },
    setCollectionDetails(collectionId, details) {
      const collection = catalog.getCollection(collectionId);
      if (collection?.status !== "active") throw new Error("收藏不存在");
      const oneLine = details.oneLine.trim();
      if (!oneLine) throw new Error("简介不能为空");
      if (
        details.oneLine !== collection.organization.oneLine &&
        (oneLine.length > maxCollectionOneLineLength || /[\r\n]/u.test(oneLine))
      ) {
        throw new Error(
          `简介须为一行，最多 ${maxCollectionOneLineLength} 个字符`
        );
      }
      const tags = collectionTags(details, collection.organization);
      const techTags = tags.techTags;
      // 手动加的用途标签：表里有同一个就用表里的写法，没有就当场收进表（自己加的不走待收）
      const usageTags = canonicalUsageTags(database, userId, tags.usageTags);
      // 记下手改过哪几项（只记真的改了的），批量重新整理时跳过
      const previous = collection.organization;
      const handEdited: HandEdited = { ...previous.handEdited };
      if (oneLine !== previous.oneLine) handEdited.oneLine = true;
      if (!sameCollectionTags({ usageTags, techTags }, previous)) {
        handEdited.tags = true;
      }
      const organization: CollectedOrganization = {
        ...previous,
        oneLine,
        usageTags,
        techTags,
        ...(Object.keys(handEdited).length > 0 ? { handEdited } : {}),
      };
      const result = database
        .prepare(
          `UPDATE collections SET organization_json = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'active'`
        )
        .run(
          JSON.stringify(organization),
          new Date().toISOString(),
          collectionId,
          userId
        );
      if (result.changes !== 1) throw new Error("收藏不存在");
    },
    reorganizeCollection(collectionId, organized) {
      const collection = catalog.getCollection(collectionId);
      if (collection?.status !== "active") throw new Error("收藏不存在");
      const previous = collection.organization;
      const { handEdited } = previous;
      const { suggestedTags, ...fitted } = {
        ...organized,
        ...fitTagChoice(database, userId, organized, maxUsageTagLength),
      };
      const next: CollectedOrganization = { ...previous, ...fitted };
      const organization: CollectedOrganization = {
        ...next,
        // 分类只由用户和第一次整理来定
        categoryId: previous.categoryId,
        newCategorySuggestion: previous.newCategorySuggestion,
        oneLine: handEdited?.oneLine ? previous.oneLine : next.oneLine,
        ...collectionTags(handEdited?.tags ? previous : next, previous),
      };
      return transaction(database, () => {
        database
          .prepare(
            "UPDATE collections SET organization_json = ?, updated_at = ? WHERE id = ? AND user_id = ?"
          )
          .run(
            JSON.stringify(organization),
            new Date().toISOString(),
            collectionId,
            userId
          );
        // 标签是用户自己定的，就不再替这条收藏提建议
        if (!handEdited?.tags) {
          insertSuggestedTags(database, userId, suggestedTags, collectionId);
        }
        return catalog.getCollection(collectionId) as Collection;
      });
    },
    deleteArchivedCollection(id) {
      const collection = catalog.getCollection(id);
      if (!collection) throw new Error("收藏不存在");
      if (collection.status !== "archived") {
        throw new Error("只能删除已归档的收藏，先归档再删");
      }
      database
        .prepare(
          "DELETE FROM collections WHERE id = ? AND user_id = ? AND status = 'archived'"
        )
        .run(id, userId);
      // 只有它提过的待收标签，没人提了就不再列着
      database
        .prepare(
          `DELETE FROM pending_tags WHERE user_id = ? AND NOT EXISTS (
             SELECT 1 FROM pending_tag_collections WHERE pending_tag_id = pending_tags.id)`
        )
        .run(userId);
      return collection;
    },
    setCollectionStatus(id, status) {
      const result = database
        .prepare(
          // 右边读到的都是改之前的值：只有「归档 → 在用」这一下记为恢复过
          `UPDATE collections
              SET keep_unstarred = CASE WHEN ?1 = 'active' AND status = 'archived' THEN 1 ELSE keep_unstarred END,
                  status = ?1, updated_at = ?2
            WHERE id = ?3 AND user_id = ?4`
        )
        .run(status, new Date().toISOString(), id, userId);
      if (result.changes !== 1) throw new Error("收藏不存在");
    },
    archiveUnstarred(starredRepositoryIds) {
      const starred = new Set(starredRepositoryIds);
      // 又点上星了：当初「恢复」留下的那一笔到此为止
      database
        .prepare(
          `UPDATE collections SET keep_unstarred = 0
            WHERE user_id = ? AND keep_unstarred = 1
              AND github_repository_id IN (SELECT value FROM json_each(?))`
        )
        .run(userId, JSON.stringify(starredRepositoryIds));
      const rows = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.status = 'active' AND collections.source = \
'stars' AND collections.keep_unstarred = 0 ORDER BY collections.id`
        )
        .all(userId) as unknown as CollectionRow[];
      const unstarred = rows
        .map(collectionFromRow)
        .filter((collection) => !starred.has(collection.repository.id));
      if (!unstarred.length) return [];
      const timestamp = new Date().toISOString();
      const update = database.prepare(
        "UPDATE collections SET status = 'archived', updated_at = ? WHERE id = ? AND user_id = ?"
      );
      database.exec("BEGIN IMMEDIATE");
      try {
        for (const collection of unstarred) {
          update.run(timestamp, collection.id, userId);
        }
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
      return unstarred.map((collection) => ({
        ...collection,
        status: "archived" as const,
      }));
    },
    recordStarredTimes(starred) {
      const update = database.prepare(
        `UPDATE collections SET starred_at = ?
          WHERE user_id = ? AND github_repository_id = ?
            AND starred_at IS NOT ?`
      );
      let changed = 0;
      database.exec("BEGIN IMMEDIATE");
      try {
        for (const item of starred) {
          if (!item.starredAt) continue;
          changed += Number(
            update.run(item.starredAt, userId, item.id, item.starredAt).changes
          );
        }
        database
          .prepare(
            "INSERT INTO app_metadata (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
          )
          .run(starredTimesRecordedKey(userId));
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
      return changed;
    },
    needsStarredTimes() {
      const recorded = database
        .prepare("SELECT 1 AS ok FROM app_metadata WHERE key = ?")
        .get(starredTimesRecordedKey(userId));
      if (recorded) return false;
      return Boolean(
        database
          .prepare(
            "SELECT 1 AS ok FROM collections WHERE user_id = ? AND source = 'stars' AND starred_at IS NULL LIMIT 1"
          )
          .get(userId)
      );
    },
    listRelated(collectionId, limit = 4) {
      const target = catalog.getCollection(collectionId);
      if (!target) return [];
      return catalog
        .searchCollections({ sort: "recent" })
        .filter((candidate) => candidate.id !== target.id)
        .map((candidate) => scoreRelated(target, candidate))
        .filter((item) => item.score > 0)
        .sort(
          (left, right) =>
            right.score - left.score ||
            right.collection.repository.stars - left.collection.repository.stars
        )
        .slice(0, limit);
    },
  } satisfies Partial<Catalog>;
}

// 记在 app_metadata 里：这个人的点星时间已经按完整星标列表补过一次
const starredTimesRecordedKey = (userId: string) =>
  `starred_times_recorded:${userId}`;
