// 一个人自己的收藏库：把分类、草稿、收藏、标签几组方法拼成一个
import { DatabaseSync } from "node:sqlite";

import { categoryMethods } from "./categories.ts";
import { collectionMethods } from "./collections.ts";
import { draftMethods } from "./drafts.ts";
import { type Catalog, maxUsageTagLength } from "./types.ts";
import {
  adoptPendingTag,
  discardPendingTag,
  listPendingTags,
  mergePendingTag,
  recordPendingTag,
} from "./pending-tags.ts";
import {
  addUsageTag,
  deleteUsageTag,
  listUsageTags,
  mergeUsageTags,
  renameUsageTag,
  setUsageTagNote,
} from "./usage-tags.ts";

/** 用途标签和待收标签：具体做法在 usage-tags.ts、pending-tags.ts */
function usageTagMethods(database: DatabaseSync, userId: string) {
  return {
    listUsageTags: () => listUsageTags(database, userId),
    addUsageTag: (name, note = "") =>
      addUsageTag(database, userId, name, note, maxUsageTagLength),
    renameUsageTag: (name, newName) =>
      renameUsageTag(database, userId, name, newName, maxUsageTagLength),
    setUsageTagNote: (name, note) =>
      setUsageTagNote(database, userId, name, note),
    mergeUsageTags: (names, into) =>
      mergeUsageTags(database, userId, names, into),
    deleteUsageTag: (name) => deleteUsageTag(database, userId, name),
    recordPendingTag: (name, collectionId) =>
      recordPendingTag(database, userId, name, collectionId, maxUsageTagLength),
    listPendingTags: () => listPendingTags(database, userId),
    adoptPendingTag: (id, name) =>
      adoptPendingTag(database, userId, id, name, maxUsageTagLength),
    mergePendingTag: (id, into) => mergePendingTag(database, userId, id, into),
    discardPendingTag: (id) => discardPendingTag(database, userId, id),
  } satisfies Partial<Catalog>;
}

/** 一个人自己的收藏库：把几组方法拼在一起 */
export function createUserCatalog(
  database: DatabaseSync,
  userId: string
): Catalog {
  // 几组方法会互相调用（比如确认草稿以后取出收藏），所以先把空的交给它们，再一次填满
  const catalog = {} as Catalog;
  return Object.assign(catalog, {
    ...categoryMethods(database, userId),
    ...draftMethods(database, userId, catalog),
    ...collectionMethods(database, userId, catalog),
    ...usageTagMethods(database, userId),
    exportData() {
      return {
        categories: catalog.listCategories(),
        collections: [
          ...catalog.searchCollections({ status: "active", sort: "recent" }),
          ...catalog.searchCollections({ status: "archived", sort: "recent" }),
        ],
        categorySuggestions: database
          .prepare(
            "SELECT id, name, status FROM category_suggestions WHERE user_id = ? ORDER BY id"
          )
          .all(userId)
          .map(
            (row) =>
              row as unknown as { id: number; name: string; status: string }
          ),
        usageTags: listUsageTags(database, userId),
        pendingTags: listPendingTags(database, userId),
      };
    },
  } satisfies Catalog);
}
