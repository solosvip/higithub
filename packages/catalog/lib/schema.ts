// 收藏库的表结构，和老库升级
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  automaticAppearance,
  defaultAppearanceById,
  defaultAppearanceByName,
} from "./category-records.ts";

export const schemaSql = `
  CREATE TABLE IF NOT EXISTS app_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    github_id INTEGER UNIQUE,
    login TEXT NOT NULL,
    name TEXT,
    avatar_url TEXT,
    is_owner INTEGER NOT NULL CHECK (is_owner IN (0, 1)),
    shares_collections INTEGER NOT NULL CHECK (shares_collections IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS categories (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_id TEXT,
    position INTEGER NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    color TEXT,
    icon TEXT,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, position),
    FOREIGN KEY (user_id, parent_id) REFERENCES categories(user_id, id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS collection_drafts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    repository_json TEXT NOT NULL,
    organization_json TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS category_suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'adopted', 'ignored')),
    created_at TEXT NOT NULL,
    UNIQUE (user_id, normalized_name)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    github_repository_id INTEGER NOT NULL,
    repository_json TEXT NOT NULL,
    organization_json TEXT NOT NULL,
    category_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('stars', 'manual')),
    collected_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    starred_at TEXT,
    keep_unstarred INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, github_repository_id),
    FOREIGN KEY (user_id, category_id) REFERENCES categories(user_id, id)
  ) STRICT;

  CREATE UNIQUE INDEX IF NOT EXISTS categories_user_name_nocase
    ON categories(user_id, name COLLATE NOCASE);
`;

// v4 → v5：收藏记下自己的来源，同步 Stars 时才分得清「谁能自动归档、谁绝不能动」。
// 老库回填的依据是导入队列的历史记录：出现在导入条目里的就是来自 Stars，其余算手动。
export function ensureCollectionSource(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(collections)")
    .all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "source")) return;
  database.exec(
    "ALTER TABLE collections ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('stars', 'manual'))"
  );
  const importTables = database
    .prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('import_items', 'import_tasks')"
    )
    .get() as { n: number };
  if (importTables.n < 2) return;
  const taskColumns = database
    .prepare("PRAGMA table_info(import_tasks)")
    .all() as Array<{ name: string }>;
  // 更老的导入任务表没有归属人字段——那是单用户时代，全部算站主的
  const ownerClause = taskColumns.some((column) => column.name === "user_id")
    ? `(import_tasks.user_id = collections.user_id
        OR (import_tasks.user_id IS NULL AND EXISTS (
          SELECT 1 FROM users WHERE users.id = collections.user_id AND users.is_owner = 1
        )))`
    : `EXISTS (SELECT 1 FROM users WHERE users.id = collections.user_id AND users.is_owner = 1)`;
  database.exec(`
    UPDATE collections SET source = 'stars'
     WHERE EXISTS (
       SELECT 1 FROM import_items
       JOIN import_tasks ON import_tasks.id = import_items.task_id
      WHERE import_items.repository_id = collections.github_repository_id
        AND ${ownerClause}
     )`);
}

/** 数据库结构的版本；备份检查要它和这里一致 */
export const catalogSchemaVersion = "8";

/**
 * 改动老数据之前，把整个库原样存一份（SQLite 的 VACUUM INTO，存的是一份完整的库）。
 * 文件名和每天的自动备份不同，不会被按天清理，也不算「最新的自动备份」。
 */
export function backupBeforeMigration(
  database: DatabaseSync,
  directory: string,
  reason: string
): void {
  mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  const target = path.join(
    directory,
    `hotgithub-before-${reason}-${stamp}.sqlite`
  );
  database.prepare("VACUUM INTO ?").run(target);
}

/**
 * 单人版的四张表没有 user_id，唯一约束也是全站范围的（同一个仓库全站只能收藏一次）。
 * SQLite 改不了约束，只能建新表把数据搬过去，全部现有数据归到站主名下。
 */
export function migrateToMultiUser(
  database: DatabaseSync,
  ownerLogin: string
): void {
  const hasCategories = database
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'categories'"
    )
    .get();
  if (!hasCategories) return;
  const columns = database
    .prepare("PRAGMA table_info(categories)")
    .all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "user_id")) return;
  // 没有登录名就没法把旧数据归给谁，也没法让站主日后凭登录名认领，宁可不启动
  if (!ownerLogin) {
    throw new Error(
      "检测到旧版单人库：请先配置 GITHUB_ALLOWED_LOGIN（站主的 GitHub 用户名）再启动，原有收藏才能归到站主名下"
    );
  }

  const ownerId = randomUUID();
  const timestamp = new Date().toISOString();
  database.exec("PRAGMA foreign_keys = OFF");
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
      DROP INDEX IF EXISTS categories_name_nocase;
      ALTER TABLE categories RENAME TO categories_single_user;
      ALTER TABLE collections RENAME TO collections_single_user;
      ALTER TABLE collection_drafts RENAME TO collection_drafts_single_user;
      ALTER TABLE category_suggestions RENAME TO category_suggestions_single_user;
    `);
    database.exec(schemaSql);
    database
      .prepare(
        `INSERT INTO users (id, github_id, login, name, avatar_url, is_owner, shares_collections, created_at)
         VALUES (?, NULL, ?, NULL, NULL, 1, 1, ?)`
      )
      .run(ownerId, ownerLogin, timestamp);
    database.exec(`
      INSERT INTO categories (user_id, id, name, parent_id, position, enabled)
        SELECT '${ownerId}', id, name, parent_id, position, enabled FROM categories_single_user;
      INSERT INTO collections (id, user_id, github_repository_id, repository_json,
                               organization_json, category_id, status, collected_at, updated_at)
        SELECT id, '${ownerId}', github_repository_id, repository_json,
               organization_json, category_id, status, collected_at, updated_at
          FROM collections_single_user;
      INSERT INTO collection_drafts (id, user_id, repository_json, organization_json, created_at)
        SELECT id, '${ownerId}', repository_json, organization_json, created_at
          FROM collection_drafts_single_user;
      INSERT INTO category_suggestions (id, user_id, name, normalized_name, status, created_at)
        SELECT id, '${ownerId}', name, normalized_name, status, created_at
          FROM category_suggestions_single_user;
      DROP TABLE collections_single_user;
      DROP TABLE collection_drafts_single_user;
      DROP TABLE category_suggestions_single_user;
      DROP TABLE categories_single_user;
    `);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  } finally {
    database.exec("PRAGMA foreign_keys = ON");
  }
}

// 分类加上「分类说明」，老分类补成空的
// v6 → v7：收藏记下点星时间。老收藏先空着，等拿到这个人的星标列表再补（recordStarredTimes）
export function ensureCollectionStarredAt(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(collections)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "starred_at")) {
    database.exec("ALTER TABLE collections ADD COLUMN starred_at TEXT");
  }
}

// 从「已归档」里恢复过的记一笔，自动归档绕开它。只加列不升版本号：旧版不看这一列
export function ensureCollectionKeepUnstarred(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(collections)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "keep_unstarred")) {
    database.exec(
      "ALTER TABLE collections ADD COLUMN keep_unstarred INTEGER NOT NULL DEFAULT 0"
    );
  }
}

export function ensureCategoryNote(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(categories)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "note")) {
    database.exec(
      "ALTER TABLE categories ADD COLUMN note TEXT NOT NULL DEFAULT ''"
    );
  }
}

// v5 → v6：分类加上颜色和图标。老数据按编号或名字配默认搭配，其余自动配色
export function ensureCategoryAppearance(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(categories)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "color")) {
    database.exec("ALTER TABLE categories ADD COLUMN color TEXT");
  }
  if (!columns.some((column) => column.name === "icon")) {
    database.exec("ALTER TABLE categories ADD COLUMN icon TEXT");
  }
  const missing = database
    .prepare(
      "SELECT user_id, id, name FROM categories WHERE color IS NULL OR icon IS NULL ORDER BY user_id, position"
    )
    .all() as Array<{ user_id: string; id: string; name: string }>;
  const update = database.prepare(
    "UPDATE categories SET color = ?, icon = ? WHERE user_id = ? AND id = ?"
  );
  for (const row of missing) {
    const appearance =
      defaultAppearanceById.get(row.id) ??
      defaultAppearanceByName.get(row.name) ??
      automaticAppearance(database, row.user_id);
    update.run(appearance.color, appearance.icon, row.user_id, row.id);
  }
}
