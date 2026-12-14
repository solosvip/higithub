// 待收标签：整理时 AI 想贴、但标签表里没有的词，等用户收进表、并入已有的、或丢掉
import { DatabaseSync } from "node:sqlite";

import {
  cleanName,
  findRow,
  insertRow,
  maxUsageTagsPerCollection,
  requireRow,
  transaction,
  usageTagKey,
} from "./usage-tags.ts";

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
  return transaction(database, () =>
    insertPendingTag(database, userId, value, collectionId)
  );
}

/** 记进待收标签；已经在事务里时直接用它 */
function insertPendingTag(
  database: DatabaseSync,
  userId: string,
  value: string,
  collectionId: number
): PendingTag {
  const timestamp = new Date().toISOString();
  database
    .prepare(
      "INSERT INTO pending_tags (user_id, name, tag_key, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, tag_key) DO NOTHING"
    )
    .run(userId, value, usageTagKey(value), timestamp);
  const id = Number(
    database
      .prepare("SELECT id FROM pending_tags WHERE user_id = ? AND tag_key = ?")
      .get(userId, usageTagKey(value))?.id
  );
  database
    .prepare(
      "INSERT INTO pending_tag_collections (pending_tag_id, collection_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING"
    )
    .run(id, collectionId, timestamp);
  return getPendingTag(database, userId, id) as PendingTag;
}

/** 整理结果存进收藏时，把另提的建议标签一起记成待收（外面已经开了事务）；表里已经有的不记 */
export function insertSuggestedTags(
  database: DatabaseSync,
  userId: string,
  suggestedTags: string[],
  collectionId: number
): void {
  for (const tag of suggestedTags) {
    if (findRow(database, userId, tag)) continue;
    insertPendingTag(database, userId, tag, collectionId);
  }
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
