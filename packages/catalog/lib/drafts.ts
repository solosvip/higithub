// 草稿：整理好、等用户确认的收藏
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
  getEnabledCategory,
  insertCategorySuggestion,
} from "./category-records.ts";
import type { Organization } from "../../organizer/index.ts";
import {
  type DraftRow,
  collectionTags,
  draftFromRow,
  sameCollectionTags,
} from "./collection-records.ts";
import { insertSuggestedTags } from "./pending-tags.ts";
import {
  type Catalog,
  type CollectedOrganization,
  maxUsageTagLength,
} from "./types.ts";
import { canonicalUsageTags, fitTagChoice } from "./usage-tags.ts";

/** 草稿：整理好、等用户确认的收藏；确认后变成正式收藏 */
export function draftMethods(
  database: DatabaseSync,
  userId: string,
  catalog: Catalog
) {
  return {
    createDraft(repository) {
      const id = randomUUID();
      database
        .prepare(
          "INSERT INTO collection_drafts (id, user_id, repository_json, organization_json, created_at) VALUES (?, ?, ?, NULL, ?)"
        )
        .run(id, userId, JSON.stringify(repository), new Date().toISOString());
      return { id, repository, organization: null };
    },
    getDraft(id) {
      const row = database
        .prepare(
          "SELECT id, repository_json, organization_json FROM collection_drafts WHERE id = ? AND user_id = ?"
        )
        .get(id, userId) as DraftRow | undefined;
      return row ? draftFromRow(row) : null;
    },
    findDraftByRepositoryId(repositoryId) {
      const row = database
        .prepare(
          `SELECT id, repository_json, organization_json
             FROM collection_drafts
            WHERE user_id = ? AND json_extract(repository_json, '$.id') = ?
            ORDER BY created_at DESC
            LIMIT 1`
        )
        .get(userId, repositoryId) as DraftRow | undefined;
      return row ? draftFromRow(row) : null;
    },
    saveDraftOrganization(id, organized) {
      const organization: Organization = {
        ...organized,
        ...fitTagChoice(database, userId, organized, maxUsageTagLength),
      };
      const result = database
        .prepare(
          "UPDATE collection_drafts SET organization_json = ? WHERE id = ? AND user_id = ?"
        )
        .run(JSON.stringify(organization), id, userId);
      if (result.changes !== 1) throw new Error("收藏预览不存在或已失效");
      const draft = catalog.getDraft(id);
      if (!draft) throw new Error("收藏预览不存在或已失效");
      return draft;
    },
    cancelDraft(id) {
      database
        .prepare("DELETE FROM collection_drafts WHERE id = ? AND user_id = ?")
        .run(id, userId);
    },
    confirmDraft(input) {
      const draft = catalog.getDraft(input.id);
      if (!draft?.organization) throw new Error("收藏预览不存在或尚未整理");
      const category = getEnabledCategory(database, userId, input.categoryId);
      if (!category) throw new Error("所选分类不存在或已停用");
      // 别人那份整理结果（「我也收藏」）里可能带着他的手改记号，那不是我改的；
      // AI 另提的建议标签记进待收，不留在收藏上
      const {
        handEdited: _theirs,
        suggestedTags = [],
        ...drafted
      } = draft.organization as CollectedOrganization;
      const picked = collectionTags(input, drafted);
      const { readme: _discardedReadme, ...repository } = draft.repository;
      const timestamp = new Date().toISOString();

      database.exec("BEGIN IMMEDIATE");
      try {
        const organization: CollectedOrganization = {
          ...drafted,
          categoryId: category.id,
          ...picked,
          // 确认前手动加的用途标签，表里没有的当场收进表，和预览栏里改标签一样
          usageTags: canonicalUsageTags(database, userId, picked.usageTags),
          // 确认前在预览里改过标签，也算手改
          ...(sameCollectionTags(picked, collectionTags(drafted, drafted))
            ? {}
            : { handEdited: { tags: true } }),
        };
        database
          .prepare(
            `INSERT INTO collections (
              user_id, github_repository_id, repository_json, organization_json,
              category_id, status, source, collected_at, updated_at, starred_at
            ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
            ON CONFLICT(user_id, github_repository_id) DO UPDATE SET
              repository_json = excluded.repository_json,
              organization_json = excluded.organization_json,
              category_id = excluded.category_id,
              status = 'active',
              source = excluded.source,
              updated_at = excluded.updated_at,
              starred_at = COALESCE(excluded.starred_at, collections.starred_at)`
          )
          .run(
            userId,
            draft.repository.id,
            JSON.stringify(repository),
            JSON.stringify(organization),
            category.id,
            input.source ?? "manual",
            timestamp,
            timestamp,
            input.starredAt ?? null
          );
        database
          .prepare("DELETE FROM collection_drafts WHERE id = ? AND user_id = ?")
          .run(input.id, userId);
        if (
          organization.categoryId === "other" &&
          organization.newCategorySuggestion
        ) {
          insertCategorySuggestion(
            database,
            userId,
            organization.newCategorySuggestion,
            timestamp
          );
        }
        const collection = catalog.findByRepositoryId(draft.repository.id);
        if (!collection) throw new Error("收藏保存失败");
        insertSuggestedTags(database, userId, suggestedTags, collection.id);
        database.exec("COMMIT");
        return collection;
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
  } satisfies Partial<Catalog>;
}
