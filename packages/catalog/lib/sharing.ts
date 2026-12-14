// 朋友之间：别人公开的收藏谁能看、怎么列出来，看上了怎么收成自己的一份
import { DatabaseSync } from "node:sqlite";

import { fallbackCategoryId } from "./category-records.ts";
import { collectionRepositoryId } from "./collection-records.ts";
import {
  type CatalogStore,
  type Category,
  type CollectedOrganization,
  maxUsageTagLength,
} from "./types.ts";
import { fitTagChoice } from "./usage-tags.ts";
import { createUserCatalog } from "./user-catalog.ts";
import { userFromRow, userSelect } from "./users.ts";

/**
 * 朋友的分类对到自己这边的哪一个：先找同名的（一个人的分类不重名，不分大小写）；
 * 他放在子分类里、我只有上面那一级时放上面那一级；都没有就是 null。
 */
function matchCategory(
  mine: Category[],
  theirs: Category[],
  category: Category
): Category | null {
  const sameName = (name: string | undefined) =>
    mine.find(
      (item) =>
        item.enabled &&
        item.name.toLocaleLowerCase("zh-CN") ===
          name?.toLocaleLowerCase("zh-CN")
    ) ?? null;
  return (
    sameName(category.name) ??
    sameName(theirs.find((item) => item.id === category.parentId)?.name)
  );
}

export function sharingMethods(database: DatabaseSync) {
  const methods = {
    canViewCollection(viewerUserId, collectionId) {
      const row = database
        .prepare(
          `SELECT collections.user_id AS owner_id, collections.status AS status,
                  users.shares_collections AS shares
           FROM collections JOIN users ON users.id = collections.user_id
           WHERE collections.id = ?`
        )
        .get(collectionId) as
        { owner_id: string; status: string; shares: number } | undefined;
      if (!row) return false;
      if (row.owner_id === viewerUserId) return true;
      return row.shares === 1 && row.status === "active";
    },
    listSharedCollections(viewerUserId) {
      // 仓库读取层只接受公开仓库，所以库里存下来的一定是公开仓库
      const owners = database
        .prepare(
          `${userSelect} WHERE shares_collections = 1 AND id <> ? ORDER BY login`
        )
        .all(viewerUserId)
        .map(userFromRow);
      const mine = new Set(
        database
          .prepare(
            "SELECT github_repository_id AS value FROM collections WHERE user_id = ?"
          )
          .all(viewerUserId)
          .map((row) => Number((row as { value: number }).value))
      );
      return owners.map((owner) => {
        const catalog = createUserCatalog(database, owner.id);
        const collections = catalog.listCollections();
        return {
          owner: {
            id: owner.id,
            login: owner.login,
            name: owner.name,
            avatarUrl: owner.avatarUrl,
          },
          categories: catalog.listCategories(),
          total: collections.length,
          collections: collections.filter(
            (collection) => !mine.has(collectionRepositoryId(collection))
          ),
        };
      });
    },
    collectShared(viewerUserId, collectionId) {
      if (!methods.canViewCollection(viewerUserId, collectionId)) return null;
      const owner = database
        .prepare("SELECT user_id AS id FROM collections WHERE id = ?")
        .get(collectionId) as { id: string };
      const friend = createUserCatalog(database, owner.id);
      const theirs = friend.getCollection(collectionId);
      if (!theirs) return null;
      const mine = createUserCatalog(database, viewerUserId);
      const existing = mine.findByRepositoryId(theirs.repository.id);
      if (existing) return { collection: existing, placed: "already" };

      const matched = matchCategory(
        mine.listCategories(),
        friend.listCategories(),
        theirs.category
      );
      const category =
        matched ??
        mine
          .listCategories()
          .find((item) => item.id === fallbackCategoryId && item.enabled);
      if (!category) {
        throw new Error(
          `你没有「${theirs.category.name}」这个分类，「其他」又停用了，没地方放；先在设置的「分类」里把「其他」启用`
        );
      }
      // 手改记号是朋友改的，不是我改的；标签只留自己表里有的，不替我往表里加
      const { handEdited: _theirEdits, ...organized } = theirs.organization;
      const organization: CollectedOrganization = {
        ...organized,
        categoryId: category.id,
        newCategorySuggestion: null,
        usageTags: fitTagChoice(
          database,
          viewerUserId,
          { usageTags: organized.usageTags },
          maxUsageTagLength
        ).usageTags,
      };
      const timestamp = new Date().toISOString();
      database
        .prepare(
          `INSERT INTO collections (
             user_id, github_repository_id, repository_json, organization_json,
             category_id, status, source, collected_at, updated_at, starred_at
           ) VALUES (?, ?, ?, ?, ?, 'active', 'manual', ?, ?, NULL)`
        )
        .run(
          viewerUserId,
          theirs.repository.id,
          JSON.stringify(theirs.repository),
          JSON.stringify(organization),
          category.id,
          timestamp,
          timestamp
        );
      const collection = mine.findByRepositoryId(theirs.repository.id);
      if (!collection) throw new Error("收藏保存失败");
      return {
        collection,
        placed: matched ? "matched" : "other",
        theirCategory: theirs.category.name,
      };
    },
  } satisfies Partial<CatalogStore>;
  return methods;
}
