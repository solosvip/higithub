// 封面的存取和封面任务：一张收藏按来源先后显示哪一张，后台排队补封面
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { compressCover } from "./compress.ts";
import {
  coverPromptPlaceholders,
  defaultCoverPromptTemplate,
  maxCoverPromptLength,
} from "./prompt.ts";
import { coverTasksColumns, coversColumns, upgradeTables } from "./schema.ts";
import {
  CoverError,
  type CoverInfo,
  type CoverSource,
  type CoverStore,
  type CoverTaskStatus,
  coverSources,
} from "./types.ts";

export function openCovers(databasePath: string): CoverStore {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const database = new DatabaseSync(databasePath, { timeout: 5_000 });
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("BEGIN IMMEDIATE");
  try {
    upgradeTables(database);
    database.exec(`
      CREATE TABLE IF NOT EXISTS covers (${coversColumns}) STRICT;
      CREATE TABLE IF NOT EXISTS cover_tasks (${coverTasksColumns}) STRICT;
      CREATE TABLE IF NOT EXISTS cover_prompts (
        user_id TEXT PRIMARY KEY,
        template TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
    `);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
  const save = async (
    collectionId: number,
    source: CoverSource,
    file: Uint8Array
  ): Promise<CoverInfo> => {
    const image = await compressCover(file);
    const version = createHash("sha256")
      .update(image)
      .digest("hex")
      .slice(0, 16);
    database
      .prepare(
        `INSERT INTO covers (collection_id, source, image, version, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (collection_id, source) DO UPDATE SET
           image = excluded.image, version = excluded.version, updated_at = excluded.updated_at`
      )
      .run(collectionId, source, image, version, new Date().toISOString());
    return { collectionId, source, version };
  };
  const setTaskStatus = (
    collectionId: number,
    status: CoverTaskStatus,
    errorMessage: string | null
  ) =>
    database
      .prepare(
        "UPDATE cover_tasks SET status = ?, error_message = ?, updated_at = ? WHERE collection_id = ?"
      )
      .run(status, errorMessage, new Date().toISOString(), collectionId);
  // 优先级越靠前数字越小，取每条收藏数字最小的那一行
  const priority = `CASE source ${coverSources
    .map((source, index) => `WHEN '${source}' THEN ${index}`)
    .join(" ")} END`;

  const store: CoverStore = {
    current(collectionIds) {
      const result = new Map<number, CoverInfo>();
      if (!collectionIds.length) return result;
      const rows = database
        .prepare(
          `SELECT collection_id, source, version FROM covers
           WHERE collection_id IN (${collectionIds.map(() => "?").join(", ")})
           ORDER BY collection_id, ${priority}`
        )
        .all(...collectionIds) as Array<{
        collection_id: number;
        source: CoverSource;
        version: string;
      }>;
      for (const row of rows) {
        if (result.has(row.collection_id)) continue;
        result.set(row.collection_id, {
          collectionId: row.collection_id,
          source: row.source,
          version: row.version,
        });
      }
      return result;
    },
    image(collectionId) {
      const row = database
        .prepare(
          `SELECT image, version FROM covers WHERE collection_id = ?
           ORDER BY ${priority} LIMIT 1`
        )
        .get(collectionId) as
        { image: Uint8Array; version: string } | undefined;
      return row ? { version: row.version, data: row.image } : null;
    },
    saveUpload: (collectionId, file) => save(collectionId, "upload", file),
    saveProject: (collectionId, file) => save(collectionId, "project", file),
    saveReadmeImage: (collectionId, file) => save(collectionId, "readme", file),
    saveRepositoryImage: (collectionId, file) =>
      save(collectionId, "repository", file),
    saveGenerated: (collectionId, file) => save(collectionId, "ai", file),
    removeGenerated(collectionId) {
      database
        .prepare("DELETE FROM covers WHERE collection_id = ? AND source = 'ai'")
        .run(collectionId);
    },
    storedSources(collectionId) {
      return (
        database
          .prepare(
            `SELECT source FROM covers WHERE collection_id = ? ORDER BY ${priority}`
          )
          .all(collectionId) as Array<{ source: CoverSource }>
      ).map((row) => row.source);
    },
    copy(fromCollectionId, toCollectionId) {
      const result = database
        .prepare(
          `INSERT INTO covers (collection_id, source, image, version, updated_at)
           SELECT ?, source, image, version, ? FROM covers
           WHERE collection_id = ? AND source <> 'upload'
           ON CONFLICT (collection_id, source) DO NOTHING`
        )
        .run(toCollectionId, new Date().toISOString(), fromCollectionId);
      return result.changes > 0;
    },
    forget(collectionId) {
      database
        .prepare("DELETE FROM covers WHERE collection_id = ?")
        .run(collectionId);
      database
        .prepare("DELETE FROM cover_tasks WHERE collection_id = ?")
        .run(collectionId);
    },
    removeUpload(collectionId) {
      database
        .prepare(
          "DELETE FROM covers WHERE collection_id = ? AND source = 'upload'"
        )
        .run(collectionId);
    },
    queueTasks(collections) {
      const timestamp = new Date().toISOString();
      const insert = database.prepare(
        `INSERT INTO cover_tasks (collection_id, user_id, status, error_message, queued_at, updated_at)
         SELECT ?, ?, 'waiting', NULL, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM covers WHERE collection_id = ?)
         ON CONFLICT (collection_id) DO UPDATE SET
           user_id = excluded.user_id, status = 'waiting', error_message = NULL,
           queued_at = excluded.queued_at, updated_at = excluded.updated_at
         WHERE cover_tasks.status = 'failed'`
      );
      let queued = 0;
      database.exec("BEGIN IMMEDIATE");
      try {
        for (const { collectionId, userId } of collections) {
          queued += Number(
            insert.run(collectionId, userId, timestamp, timestamp, collectionId)
              .changes
          );
        }
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
      return queued;
    },
    queueRegenerate(collectionId, userId) {
      const timestamp = new Date().toISOString();
      database
        .prepare(
          `INSERT INTO cover_tasks (collection_id, user_id, status, error_message, queued_at, updated_at, regenerate)
           VALUES (?, ?, 'waiting', NULL, ?, ?, 1)
           ON CONFLICT (collection_id) DO UPDATE SET
             user_id = excluded.user_id, status = 'waiting', error_message = NULL,
             queued_at = excluded.queued_at, updated_at = excluded.updated_at, regenerate = 1
           WHERE cover_tasks.status NOT IN ('waiting', 'processing')`
        )
        .run(collectionId, userId, timestamp, timestamp);
    },
    rememberProjectChecked(collectionId) {
      database
        .prepare(
          "UPDATE cover_tasks SET project_checked = 1 WHERE collection_id = ?"
        )
        .run(collectionId);
    },
    claimNext() {
      database.exec("BEGIN IMMEDIATE");
      try {
        // 新排的先做：刚收藏的项目不用排在一大批老收藏后面；同一批里编号大的（收得晚的）先做
        const row = database
          .prepare(
            `SELECT collection_id FROM cover_tasks WHERE status = 'waiting'
             ORDER BY queued_at DESC, collection_id DESC LIMIT 1`
          )
          .get() as { collection_id: number } | undefined;
        if (row) setTaskStatus(row.collection_id, "processing", null);
        database.exec("COMMIT");
        return row ? store.getTask(row.collection_id) : null;
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    hasWaiting: () =>
      Boolean(
        database
          .prepare("SELECT 1 FROM cover_tasks WHERE status = 'waiting' LIMIT 1")
          .get()
      ),
    markFinished(collectionId, outcome) {
      database
        .prepare(
          `UPDATE cover_tasks SET status = ?, error_message = NULL, updated_at = ?, regenerate = 0
           WHERE collection_id = ? AND status = 'processing'`
        )
        .run(outcome, new Date().toISOString(), collectionId);
    },
    markFailed(collectionId, errorMessage) {
      database
        .prepare(
          // 「重新生成」只算点的那一次：失败了也清掉，之后重启、重新登录时的补排只自动找封面，不会自己再去画、再花钱
          `UPDATE cover_tasks SET status = 'failed', error_message = ?, updated_at = ?, regenerate = 0
           WHERE collection_id = ? AND status = 'processing'`
        )
        .run(errorMessage, new Date().toISOString(), collectionId);
    },
    getTask(collectionId) {
      const row = database
        .prepare(
          "SELECT collection_id, user_id, status, error_message, project_checked, regenerate FROM cover_tasks WHERE collection_id = ?"
        )
        .get(collectionId) as
        | {
            collection_id: number;
            user_id: string;
            status: CoverTaskStatus;
            error_message: string | null;
            project_checked: number;
            regenerate: number;
          }
        | undefined;
      return row
        ? {
            collectionId: row.collection_id,
            userId: row.user_id,
            status: row.status,
            errorMessage: row.error_message,
            projectChecked: row.project_checked === 1,
            regenerate: row.regenerate === 1,
          }
        : null;
    },
    promptTemplate(userId) {
      const row = database
        .prepare("SELECT template FROM cover_prompts WHERE user_id = ?")
        .get(userId) as { template: string } | undefined;
      return row?.template ?? defaultCoverPromptTemplate;
    },
    hasCustomPromptTemplate: (userId) =>
      Boolean(
        database
          .prepare("SELECT 1 FROM cover_prompts WHERE user_id = ?")
          .get(userId)
      ),
    savePromptTemplate(userId, template) {
      const trimmed = template.trim();
      for (const placeholder of coverPromptPlaceholders) {
        if (!trimmed.includes(placeholder)) {
          throw new CoverError(
            `提示词里要留着 ${placeholder}，画图时会换成每个项目的内容`
          );
        }
      }
      if (trimmed.length > maxCoverPromptLength) {
        throw new CoverError(`提示词最多 ${maxCoverPromptLength} 字`);
      }
      database
        .prepare(
          `INSERT INTO cover_prompts (user_id, template, updated_at) VALUES (?, ?, ?)
           ON CONFLICT (user_id) DO UPDATE SET template = excluded.template, updated_at = excluded.updated_at`
        )
        .run(userId, trimmed, new Date().toISOString());
    },
    resetPromptTemplate(userId) {
      database
        .prepare("DELETE FROM cover_prompts WHERE user_id = ?")
        .run(userId);
    },
    recoverInterrupted() {
      database
        .prepare(
          "UPDATE cover_tasks SET status = 'waiting', updated_at = ? WHERE status = 'processing'"
        )
        .run(new Date().toISOString());
    },
    close() {
      database.close();
    },
  };
  return store;
}
