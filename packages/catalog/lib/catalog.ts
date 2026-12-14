// 打开收藏库：建表、升级老库、管用户，再按人给出各自的收藏库
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  backupBeforeMigration,
  catalogSchemaVersion,
  ensureCategoryAppearance,
  ensureCategoryNote,
  ensureCollectionKeepUnstarred,
  ensureCollectionSource,
  ensureCollectionStarredAt,
  migrateToMultiUser,
  schemaSql,
} from "./schema.ts";
import { sharingMethods } from "./sharing.ts";
import type { CatalogStore, User } from "./types.ts";
import {
  hasCollections,
  migrateUsageTags,
  needsUsageTagMigration,
} from "./usage-tag-migration.ts";
import { usageTagSchemaSql } from "./usage-tags.ts";
import { createUserCatalog } from "./user-catalog.ts";
import {
  countUsers,
  createUser,
  updateProfile,
  userFromRow,
  userSelect,
} from "./users.ts";

export function openCatalog(
  databasePath: string,
  options: {
    /** 部署时指定的站主 GitHub 登录名，留空表示不指定 */
    ownerLogin?: string;
    /** 要改动老数据的升级（如换标签表）先把整个库备份到这里；不给就不备份 */
    backupDirectory?: string;
  } = {}
): CatalogStore {
  const ownerLogin = options.ownerLogin?.trim() ?? "";
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const database = new DatabaseSync(databasePath, { timeout: 5_000 });
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  migrateToMultiUser(database, ownerLogin);
  database.exec(schemaSql);
  ensureCollectionSource(database);
  ensureCategoryAppearance(database);
  ensureCategoryNote(database);
  ensureCollectionStarredAt(database);
  ensureCollectionKeepUnstarred(database);
  database.exec(usageTagSchemaSql);
  if (needsUsageTagMigration(database)) {
    if (
      options.backupDirectory &&
      databasePath !== ":memory:" &&
      hasCollections(database)
    ) {
      backupBeforeMigration(database, options.backupDirectory, "tag-table");
    }
    migrateUsageTags(database);
  }
  database
    .prepare(
      "INSERT INTO app_metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run("schema_version", catalogSchemaVersion);

  const store: CatalogStore = {
    close: () => database.close(),
    isHealthy: () => {
      try {
        return database.prepare("SELECT 1 AS ok").get()?.ok === 1;
      } catch {
        return false;
      }
    },
    resolveUser(input) {
      const existing = database
        .prepare(`${userSelect} WHERE github_id = ?`)
        .get(input.githubId);
      if (existing) {
        const user = userFromRow(existing);
        updateProfile(database, user.id, input);
        return {
          status: "ok",
          user: store.getUser(user.id) as User,
          created: false,
        };
      }
      // 单人版升级上来的站主还没绑过 GitHub 数字 ID，用登录名认领一次
      const unbound = database
        .prepare(
          `${userSelect} WHERE github_id IS NULL AND login = ? COLLATE NOCASE`
        )
        .get(input.login);
      if (unbound) {
        const user = userFromRow(unbound);
        database
          .prepare("UPDATE users SET github_id = ? WHERE id = ?")
          .run(input.githubId, user.id);
        updateProfile(database, user.id, input);
        return {
          status: "ok",
          user: store.getUser(user.id) as User,
          created: false,
        };
      }
      // 指定了站主账号的新站点：站主本人登录前谁也进不来，免得先到的陌生人成了站主。
      // 只看“全站还没有用户”这一刻，已经有站主的站点不走这里。
      if (ownerLogin && countUsers(database) === 0) {
        if (
          input.login.toLocaleLowerCase("en-US") !==
          ownerLogin.toLocaleLowerCase("en-US")
        ) {
          return { status: "awaiting_owner" };
        }
        return {
          status: "ok",
          user: createUser(database, input, { closeRegistration: true }),
          created: true,
        };
      }
      if (!store.isRegistrationOpen()) return { status: "registration_closed" };
      return { status: "ok", user: createUser(database, input), created: true };
    },
    getUser(id) {
      const row = database.prepare(`${userSelect} WHERE id = ?`).get(id);
      return row ? userFromRow(row) : null;
    },
    listUsers: () =>
      database
        .prepare(`${userSelect} ORDER BY is_owner DESC, created_at, login`)
        .all()
        .map(userFromRow),
    setSharesCollections(userId, shares) {
      const result = database
        .prepare("UPDATE users SET shares_collections = ? WHERE id = ?")
        .run(shares ? 1 : 0, userId);
      if (result.changes !== 1) throw new Error("用户不存在");
    },
    isRegistrationOpen: () =>
      (database
        .prepare(
          "SELECT value FROM app_metadata WHERE key = 'registration_open'"
        )
        .get()?.value ?? "1") === "1",
    setRegistrationOpen(open) {
      database
        .prepare(
          "INSERT INTO app_metadata (key, value) VALUES ('registration_open', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(open ? "1" : "0");
    },
    forUser: (userId) => createUserCatalog(database, userId),
    listCollectionOwners: () =>
      (
        database
          .prepare("SELECT id, user_id FROM collections ORDER BY id")
          .all() as Array<{ id: number; user_id: string }>
      ).map((row) => ({ collectionId: row.id, userId: row.user_id })),
    ...sharingMethods(database),
  };
  return store;
}
