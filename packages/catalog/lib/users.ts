// 用户：新建、更新资料、从表里读出来
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { initialCategories } from "./category-records.ts";
import type { User } from "./types.ts";
import { seedDefaultUsageTags } from "./usage-tags.ts";

export function countUsers(database: DatabaseSync): number {
  return Number(
    database.prepare("SELECT COUNT(*) AS value FROM users").get()?.value ?? 0
  );
}

export function createUser(
  database: DatabaseSync,
  input: {
    githubId: number;
    login: string;
    name: string | null;
    avatarUrl: string | null;
  },
  options: { closeRegistration?: boolean } = {}
): User {
  const id = randomUUID();
  const isOwner = countUsers(database) === 0;
  database.exec("BEGIN IMMEDIATE");
  try {
    database
      .prepare(
        `INSERT INTO users (id, github_id, login, name, avatar_url, is_owner, shares_collections, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        id,
        input.githubId,
        input.login,
        input.name,
        input.avatarUrl,
        isOwner ? 1 : 0,
        new Date().toISOString()
      );
    // 注册开关没存过就按“开放”读，老站点靠的就是这个默认值，所以默认值不能动；
    // 新站点要默认关闭，只能在站主产生的这一刻写一次，站主之后再改就以他改的为准。
    if (options.closeRegistration) {
      database.exec(
        "INSERT INTO app_metadata (key, value) VALUES ('registration_open', '0') ON CONFLICT(key) DO NOTHING"
      );
    }
    // 每个人从同一套默认分类起步，之后各改各的
    const insertCategory = database.prepare(
      "INSERT INTO categories (user_id, id, name, parent_id, position, enabled, color, icon) VALUES (?, ?, ?, NULL, ?, 1, ?, ?)"
    );
    initialCategories.forEach(([categoryId, name, appearance], position) => {
      insertCategory.run(
        id,
        categoryId,
        name,
        position,
        appearance.color,
        appearance.icon
      );
    });
    // 标签表也一样：从默认表起步，各改各的
    seedDefaultUsageTags(database, id);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
  const row = database.prepare(`${userSelect} WHERE id = ?`).get(id);
  if (!row) throw new Error("用户创建失败");
  return userFromRow(row);
}

export function updateProfile(
  database: DatabaseSync,
  userId: string,
  input: { login: string; name: string | null; avatarUrl: string | null }
): void {
  database
    .prepare(
      "UPDATE users SET login = ?, name = ?, avatar_url = ? WHERE id = ?"
    )
    .run(input.login, input.name, input.avatarUrl, userId);
}

export const userSelect = `
  SELECT id, github_id, login, name, avatar_url, is_owner, shares_collections, created_at
    FROM users`;

export function userFromRow(row: unknown): User {
  const user = row as {
    id: string;
    github_id: number | null;
    login: string;
    name: string | null;
    avatar_url: string | null;
    is_owner: number;
    shares_collections: number;
  };
  return {
    id: user.id,
    githubId: user.github_id,
    login: user.login,
    name: user.name,
    avatarUrl: user.avatar_url,
    isOwner: user.is_owner === 1,
    sharesCollections: user.shares_collections === 1,
  };
}
