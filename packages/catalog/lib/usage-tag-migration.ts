// 老库升级：把以前自由写的用途标签换成标签表里的
import { DatabaseSync } from "node:sqlite";

import { legacyUsageTagMap } from "./usage-tag-table.ts";
import {
  rewriteCollectionTags,
  seedDefaultUsageTags,
  tableRows,
  transaction,
  usageTagKey,
} from "./usage-tags.ts";

// ---------- 换表：老版本自由写的用途标签按对照表换成新表里的 ----------

const tagTableMigratedKey = "usage_tag_table_migrated";

/** 还没换过表、而且有收藏的老库：要换，换之前先备份 */
export function needsUsageTagMigration(database: DatabaseSync): boolean {
  const done = database
    .prepare("SELECT 1 AS ok FROM app_metadata WHERE key = ?")
    .get(tagTableMigratedKey);
  return !done;
}

export function hasCollections(database: DatabaseSync): boolean {
  return Boolean(
    database.prepare("SELECT 1 AS ok FROM collections LIMIT 1").get()
  );
}

/**
 * 一个老标签换成什么：先查对照表（空字符串＝丢掉），
 * 对照表里没有的（对照表定稿以后才出现的），和新表里某个同名就用它，否则丢掉。
 */
export function migratedUsageTag(
  tag: string,
  table: ReadonlyMap<string, string>
): string | null {
  const key = usageTagKey(tag);
  const mapped = legacyUsageTagMap[key];
  if (mapped !== undefined) return mapped || null;
  return table.get(key) ?? null;
}

/**
 * 每个人：没有表的从默认表起步；每条收藏（含已归档的）的用途标签按对照表换掉，
 * 去重后最多 4 个。全站只做一次。
 */
export function migrateUsageTags(database: DatabaseSync): void {
  transaction(database, () => {
    const users = database.prepare("SELECT id FROM users").all() as Array<{
      id: string;
    }>;
    for (const { id } of users) {
      seedDefaultUsageTags(database, id);
      const table = new Map(
        tableRows(database, id).map((row) => [row.tag_key, row.name])
      );
      rewriteCollectionTags(database, id, (tags) =>
        tags
          .map((tag) => migratedUsageTag(tag, table))
          .filter((tag): tag is string => tag !== null)
      );
    }
    database
      .prepare(
        "INSERT INTO app_metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(tagTableMigratedKey, new Date().toISOString());
  });
}
