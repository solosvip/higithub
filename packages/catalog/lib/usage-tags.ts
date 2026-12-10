import { DatabaseSync } from "node:sqlite";

import { defaultUsageTags, legacyUsageTagMap } from "./usage-tag-table.ts";

/**
 * 标签表和待收标签：每人一份固定的用途标签清单，整理时只能从里面挑；
 * AI 想要表里没有的，先进「待收标签」，用户收进表、并入已有的或丢掉。
 * 用途标签本身仍存在每条收藏的整理结果里（organization_json.usageTags），
 * 这里改名、合并、删除标签时，顺带把用到它的收藏（含已归档的）一起改掉。
 */

export interface UsageTag {
  name: string;
  /** 写给整理 AI 看的一句话：什么样的项目贴它；没写是空字符串 */
  note: string;
  /** 在用的收藏里有几个贴了它（已归档的不算） */
  count: number;
}

export interface PendingTag {
  id: number;
  name: string;
  /** 提它的收藏，按提的先后 */
  collections: Array<{ id: number; owner: string; name: string }>;
}

/** 收进表或并入已有标签后：几个收藏贴上了，几个已满 4 个没贴上 */
export interface PendingTagResult {
  tag: string;
  tagged: number;
  full: number;
}

export const maxUsageTagsPerCollection = 4;
export const maxUsageTagNoteLength = 200;

export const usageTagSchemaSql = `
  CREATE TABLE IF NOT EXISTS usage_tags (
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    tag_key TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, tag_key)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS pending_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    tag_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, tag_key)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS pending_tag_collections (
    pending_tag_id INTEGER NOT NULL REFERENCES pending_tags(id) ON DELETE CASCADE,
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (pending_tag_id, collection_id)
  ) STRICT;
`;

/** 判断两个标签是不是同一个：不分大小写、全半角，也不管中间有没有空格（「AI助手」和「AI 助手」算同一个） */
export function usageTagKey(name: string): string {
  return name.normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/\s+/gu, "");
}

function cleanName(name: string, maxLength: number): string {
  const value = name.trim().replaceAll(/\s+/gu, " ");
  if (!value) throw new Error("标签名不能为空");
  if (value.length > maxLength) {
    throw new Error(`标签名最多 ${maxLength} 个字`);
  }
  return value;
}

function cleanNote(note: string): string {
  const value = note.trim();
  if (value.length > maxUsageTagNoteLength) {
    throw new Error(`标签说明最多 ${maxUsageTagNoteLength} 字`);
  }
  return value;
}

function transaction<T>(database: DatabaseSync, work: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

interface TagRow {
  name: string;
  tag_key: string;
  note: string;
}

function tableRows(database: DatabaseSync, userId: string): TagRow[] {
  return database
    .prepare(
      "SELECT name, tag_key, note FROM usage_tags WHERE user_id = ? ORDER BY position, name"
    )
    .all(userId) as unknown as TagRow[];
}

function findRow(
  database: DatabaseSync,
  userId: string,
  name: string
): TagRow | null {
  const row = database
    .prepare(
      "SELECT name, tag_key, note FROM usage_tags WHERE user_id = ? AND tag_key = ?"
    )
    .get(userId, usageTagKey(name));
  return row ? (row as unknown as TagRow) : null;
}

function requireRow(
  database: DatabaseSync,
  userId: string,
  name: string
): TagRow {
  const row = findRow(database, userId, name);
  if (!row) throw new Error(`标签表里没有「${name}」`);
  return row;
}

function insertRow(
  database: DatabaseSync,
  userId: string,
  name: string,
  note: string
): void {
  const position = Number(
    database
      .prepare(
        "SELECT COALESCE(MAX(position), -1) + 1 AS value FROM usage_tags WHERE user_id = ?"
      )
      .get(userId)?.value ?? 0
  );
  database
    .prepare(
      "INSERT INTO usage_tags (user_id, name, tag_key, note, position, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(
      userId,
      name,
      usageTagKey(name),
      note,
      position,
      new Date().toISOString()
    );
}

/** 新用户、升级时还没有表的老用户：从默认表起步 */
export function seedDefaultUsageTags(
  database: DatabaseSync,
  userId: string
): void {
  const existing = database
    .prepare("SELECT 1 AS ok FROM usage_tags WHERE user_id = ? LIMIT 1")
    .get(userId);
  if (existing) return;
  const insert = database.prepare(
    "INSERT INTO usage_tags (user_id, name, tag_key, note, position, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  );
  const timestamp = new Date().toISOString();
  defaultUsageTags.forEach((tag, position) => {
    insert.run(
      userId,
      tag.name,
      usageTagKey(tag.name),
      tag.note,
      position,
      timestamp
    );
  });
}

/**
 * 把这个人每条收藏（含已归档的）的用途标签过一遍 transform，有变化的才写回。
 * 结果去重、最多留 4 个。
 */
function rewriteCollectionTags(
  database: DatabaseSync,
  userId: string,
  transform: (tags: string[]) => string[]
): number {
  const rows = database
    .prepare(
      "SELECT id, json_extract(organization_json, '$.usageTags') AS tags FROM collections WHERE user_id = ?"
    )
    .all(userId) as Array<{ id: number; tags: string | null }>;
  const update = database.prepare(
    "UPDATE collections SET organization_json = json_set(organization_json, '$.usageTags', json(?)), updated_at = ? WHERE id = ? AND user_id = ?"
  );
  const timestamp = new Date().toISOString();
  let changed = 0;
  for (const row of rows) {
    const before = row.tags ? (JSON.parse(row.tags) as string[]) : [];
    const after = uniqueTags(transform(before)).slice(
      0,
      maxUsageTagsPerCollection
    );
    if (JSON.stringify(after) === JSON.stringify(before)) continue;
    update.run(JSON.stringify(after), timestamp, row.id, userId);
    changed += 1;
  }
  return changed;
}

function uniqueTags(tags: string[]): string[] {
  return [...new Map(tags.map((tag) => [usageTagKey(tag), tag])).values()];
}

export function listUsageTags(
  database: DatabaseSync,
  userId: string
): UsageTag[] {
  const counts = new Map<string, number>();
  const rows = database
    .prepare(
      "SELECT json_extract(organization_json, '$.usageTags') AS tags FROM collections WHERE user_id = ? AND status = 'active'"
    )
    .all(userId) as Array<{ tags: string | null }>;
  for (const row of rows) {
    const tags = row.tags ? (JSON.parse(row.tags) as string[]) : [];
    for (const key of new Set(tags.map(usageTagKey))) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return tableRows(database, userId).map((row) => ({
    name: row.name,
    note: row.note,
    count: counts.get(row.tag_key) ?? 0,
  }));
}

export function addUsageTag(
  database: DatabaseSync,
  userId: string,
  name: string,
  note: string,
  maxLength: number
): UsageTag {
  const value = cleanName(name, maxLength);
  const existing = findRow(database, userId, value);
  if (existing) throw new Error(`标签表里已经有「${existing.name}」了`);
  insertRow(database, userId, value, cleanNote(note));
  return { name: value, note: cleanNote(note), count: 0 };
}

/** 收藏手动加标签时用：表里有同一个就换成表里的写法，没有就当场收进表 */
export function canonicalUsageTags(
  database: DatabaseSync,
  userId: string,
  tags: string[]
): string[] {
  return tags.map((tag) => {
    const row = findRow(database, userId, tag);
    if (row) return row.name;
    insertRow(database, userId, tag, "");
    return tag;
  });
}

export function renameUsageTag(
  database: DatabaseSync,
  userId: string,
  name: string,
  newName: string,
  maxLength: number
): void {
  const row = requireRow(database, userId, name);
  const value = cleanName(newName, maxLength);
  const clash = findRow(database, userId, value);
  if (clash && clash.tag_key !== row.tag_key) {
    throw new Error(
      `标签表里已经有「${clash.name}」了；想把它们并成一个，用「合并」`
    );
  }
  transaction(database, () => {
    database
      .prepare(
        "UPDATE usage_tags SET name = ?, tag_key = ? WHERE user_id = ? AND tag_key = ?"
      )
      .run(value, usageTagKey(value), userId, row.tag_key);
    rewriteCollectionTags(database, userId, (tags) =>
      tags.map((tag) => (usageTagKey(tag) === row.tag_key ? value : tag))
    );
  });
}

export function setUsageTagNote(
  database: DatabaseSync,
  userId: string,
  name: string,
  note: string
): void {
  const row = requireRow(database, userId, name);
  database
    .prepare("UPDATE usage_tags SET note = ? WHERE user_id = ? AND tag_key = ?")
    .run(cleanNote(note), userId, row.tag_key);
}

/** 把几个标签并成 into（into 必须在表里）：贴着它们的收藏改贴 into，其余几个从表里拿掉 */
export function mergeUsageTags(
  database: DatabaseSync,
  userId: string,
  names: string[],
  into: string
): number {
  const target = requireRow(database, userId, into);
  const sources = names
    .map((name) => requireRow(database, userId, name))
    .filter((row) => row.tag_key !== target.tag_key);
  if (!sources.length) throw new Error("至少选两个不同的标签才能合并");
  const sourceKeys = new Set(sources.map((row) => row.tag_key));
  return transaction(database, () => {
    const remove = database.prepare(
      "DELETE FROM usage_tags WHERE user_id = ? AND tag_key = ?"
    );
    for (const key of sourceKeys) remove.run(userId, key);
    return rewriteCollectionTags(database, userId, (tags) =>
      tags.map((tag) => (sourceKeys.has(usageTagKey(tag)) ? target.name : tag))
    );
  });
}

/** 从表里删掉，贴着它的收藏一起去掉这个标签 */
export function deleteUsageTag(
  database: DatabaseSync,
  userId: string,
  name: string
): number {
  const row = requireRow(database, userId, name);
  return transaction(database, () => {
    database
      .prepare("DELETE FROM usage_tags WHERE user_id = ? AND tag_key = ?")
      .run(userId, row.tag_key);
    return rewriteCollectionTags(database, userId, (tags) =>
      tags.filter((tag) => usageTagKey(tag) !== row.tag_key)
    );
  });
}

// ---------- 待收标签 ----------

/**
 * 整理时 AI 想贴、表里又没有的标签，记成待收，写明是哪条收藏提的。
 * 表里已经有同一个时不进待收（整理那边应该直接从表里挑），返回 null。
 */
export function recordPendingTag(
  database: DatabaseSync,
  userId: string,
  name: string,
  collectionId: number,
  maxLength: number
): PendingTag | null {
  const value = cleanName(name, maxLength);
  if (findRow(database, userId, value)) return null;
  const owned = database
    .prepare("SELECT 1 AS ok FROM collections WHERE id = ? AND user_id = ?")
    .get(collectionId, userId);
  if (!owned) throw new Error("收藏不存在");
  const timestamp = new Date().toISOString();
  return transaction(database, () => {
    database
      .prepare(
        "INSERT INTO pending_tags (user_id, name, tag_key, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, tag_key) DO NOTHING"
      )
      .run(userId, value, usageTagKey(value), timestamp);
    const id = Number(
      database
        .prepare(
          "SELECT id FROM pending_tags WHERE user_id = ? AND tag_key = ?"
        )
        .get(userId, usageTagKey(value))?.id
    );
    database
      .prepare(
        "INSERT INTO pending_tag_collections (pending_tag_id, collection_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING"
      )
      .run(id, collectionId, timestamp);
    return getPendingTag(database, userId, id) as PendingTag;
  });
}

function getPendingTag(
  database: DatabaseSync,
  userId: string,
  id: number
): PendingTag | null {
  const row = database
    .prepare("SELECT id, name FROM pending_tags WHERE id = ? AND user_id = ?")
    .get(id, userId) as { id: number; name: string } | undefined;
  if (!row) return null;
  const collections = database
    .prepare(
      `SELECT collections.id AS id,
              json_extract(collections.repository_json, '$.owner') AS owner,
              json_extract(collections.repository_json, '$.name') AS name
         FROM pending_tag_collections
         JOIN collections ON collections.id = pending_tag_collections.collection_id
        WHERE pending_tag_collections.pending_tag_id = ?
        ORDER BY pending_tag_collections.created_at, collections.id`
    )
    .all(row.id) as Array<{ id: number; owner: string; name: string }>;
  return {
    id: Number(row.id),
    name: row.name,
    collections: collections.map((item) => ({
      id: Number(item.id),
      owner: item.owner,
      name: item.name,
    })),
  };
}

export function listPendingTags(
  database: DatabaseSync,
  userId: string
): PendingTag[] {
  return (
    database
      .prepare(
        "SELECT id FROM pending_tags WHERE user_id = ? ORDER BY created_at, id"
      )
      .all(userId) as Array<{ id: number }>
  )
    .map((row) => getPendingTag(database, userId, Number(row.id)))
    .filter((tag): tag is PendingTag => tag !== null);
}

function requirePending(
  database: DatabaseSync,
  userId: string,
  id: number
): PendingTag {
  const pending = getPendingTag(database, userId, id);
  if (!pending) throw new Error("这个待收标签不存在或已经处理过了");
  return pending;
}

/** 给提过它的收藏贴上 tagName：已经贴着的不重复，已满 4 个的不贴 */
function tagProposers(
  database: DatabaseSync,
  userId: string,
  pending: PendingTag,
  tagName: string
): PendingTagResult {
  const ids = new Set(pending.collections.map((item) => item.id));
  const key = usageTagKey(tagName);
  let tagged = 0;
  let full = 0;
  const rows = database
    .prepare(
      "SELECT id, json_extract(organization_json, '$.usageTags') AS tags FROM collections WHERE user_id = ?"
    )
    .all(userId) as Array<{ id: number; tags: string | null }>;
  const update = database.prepare(
    "UPDATE collections SET organization_json = json_set(organization_json, '$.usageTags', json(?)), updated_at = ? WHERE id = ? AND user_id = ?"
  );
  const timestamp = new Date().toISOString();
  for (const row of rows) {
    if (!ids.has(Number(row.id))) continue;
    const tags = row.tags ? (JSON.parse(row.tags) as string[]) : [];
    if (tags.some((tag) => usageTagKey(tag) === key)) continue;
    if (tags.length >= maxUsageTagsPerCollection) {
      full += 1;
      continue;
    }
    update.run(JSON.stringify([...tags, tagName]), timestamp, row.id, userId);
    tagged += 1;
  }
  return { tag: tagName, tagged, full };
}

function removePending(
  database: DatabaseSync,
  userId: string,
  id: number
): void {
  database
    .prepare("DELETE FROM pending_tags WHERE id = ? AND user_id = ?")
    .run(id, userId);
}

/** 收进表（可以顺手改个名）：提过它的收藏自动贴上，仍不超过 4 个 */
export function adoptPendingTag(
  database: DatabaseSync,
  userId: string,
  id: number,
  name: string | undefined,
  maxLength: number
): PendingTagResult {
  const pending = requirePending(database, userId, id);
  const value = cleanName(name ?? pending.name, maxLength);
  return transaction(database, () => {
    // 表里已经有同一个（比如刚手动加过）：就等于并入它
    const existing = findRow(database, userId, value);
    if (!existing) insertRow(database, userId, value, "");
    const result = tagProposers(
      database,
      userId,
      pending,
      existing?.name ?? value
    );
    removePending(database, userId, id);
    return result;
  });
}

/** 并入已有标签：提过它的收藏贴上那个已有标签 */
export function mergePendingTag(
  database: DatabaseSync,
  userId: string,
  id: number,
  into: string
): PendingTagResult {
  const pending = requirePending(database, userId, id);
  const target = requireRow(database, userId, into);
  return transaction(database, () => {
    const result = tagProposers(database, userId, pending, target.name);
    removePending(database, userId, id);
    return result;
  });
}

export function discardPendingTag(
  database: DatabaseSync,
  userId: string,
  id: number
): void {
  requirePending(database, userId, id);
  removePending(database, userId, id);
}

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
