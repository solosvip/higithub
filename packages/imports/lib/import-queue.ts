// 导入队列：把要带回的星标一条条排队，领取、重试、停下、继续
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { StarredRepository } from "../../github/index.ts";
import {
  drained,
  getItem,
  loadTask,
  ownedBy,
  previewFromRow,
  taskFromRow,
  updateItem,
  viewerParams,
} from "./import-records.ts";
import type {
  ImportItemStatus,
  ImportPreview,
  ImportQueue,
  ImportTask,
} from "./types.ts";

export function openImportQueue(databasePath: string): ImportQueue {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const database = new DatabaseSync(databasePath, { timeout: 5_000 });
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  database.exec(`
    CREATE TABLE IF NOT EXISTS import_previews (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      repositories_json TEXT NOT NULL,
      total_count INTEGER NOT NULL,
      pending_count INTEGER NOT NULL,
      existing_count INTEGER NOT NULL,
      unavailable_count INTEGER NOT NULL,
      estimated_ai_calls INTEGER NOT NULL,
      task_id TEXT UNIQUE,
      created_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS import_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS import_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL REFERENCES import_tasks(id) ON DELETE CASCADE,
      repository_id INTEGER NOT NULL,
      full_name TEXT NOT NULL,
      canonical_url TEXT NOT NULL,
      starred_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('waiting', 'processing', 'succeeded', 'failed')),
      failure_stage TEXT CHECK (failure_stage IN ('github', 'ai', 'save')),
      error_message TEXT,
      retry_count INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      about_json TEXT,
      shelved INTEGER NOT NULL DEFAULT 0,
      solo INTEGER NOT NULL DEFAULT 0,
      UNIQUE(task_id, repository_id)
    ) STRICT;
  `);
  // 单人版留下的任务表没有归属人，补一列即可，历史任务留空
  for (const table of ["import_previews", "import_tasks"]) {
    const columns = database
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "user_id")) {
      database.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT`);
    }
  }
  // 导入条目记下点星时间，入库时写进收藏；升级前排进来的条目留空，同步星标时再补
  const itemColumns = database
    .prepare("PRAGMA table_info(import_items)")
    .all() as Array<{ name: string }>;
  if (!itemColumns.some((column) => column.name === "starred_at")) {
    database.exec("ALTER TABLE import_items ADD COLUMN starred_at TEXT");
  }
  if (!itemColumns.some((column) => column.name === "about_json")) {
    database.exec("ALTER TABLE import_items ADD COLUMN about_json TEXT");
  }
  // 升级前跑完的导入不该突然摆到墙顶上；还在跑的照常显示
  if (!itemColumns.some((column) => column.name === "shelved")) {
    // 加列和回填一起成败：只加了列就中断的话，下次启动不会再补
    database.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE import_items ADD COLUMN shelved INTEGER NOT NULL DEFAULT 0;
      UPDATE import_items SET shelved = 2
       WHERE task_id IN (SELECT id FROM import_tasks WHERE status = 'completed');
      COMMIT;
    `);
  }
  if (!itemColumns.some((column) => column.name === "solo")) {
    database.exec(
      "ALTER TABLE import_items ADD COLUMN solo INTEGER NOT NULL DEFAULT 0"
    );
  }

  const queue: ImportQueue = {
    createPreview(
      userId,
      repositories,
      existingRepositoryIds,
      unavailableCount
    ) {
      const unique = [
        ...new Map(
          repositories.map((repository) => [repository.id, repository])
        ).values(),
      ];
      const pending = unique.filter(
        (repository) => !existingRepositoryIds.has(repository.id)
      );
      const existingCount = unique.length - pending.length;
      const preview: ImportPreview = {
        id: randomUUID(),
        totalCount: unique.length + unavailableCount,
        pendingCount: pending.length,
        existingCount,
        unavailableCount,
        estimatedAiCalls: pending.length,
      };
      database
        .prepare(
          `INSERT INTO import_previews (
            id, user_id, repositories_json, total_count, pending_count,
            existing_count, unavailable_count, estimated_ai_calls, task_id,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(
          preview.id,
          userId,
          JSON.stringify(pending),
          preview.totalCount,
          preview.pendingCount,
          preview.existingCount,
          preview.unavailableCount,
          preview.estimatedAiCalls,
          new Date().toISOString()
        );
      return preview;
    },
    getPreview(id) {
      const row = database
        .prepare(
          `SELECT id, total_count, pending_count, existing_count,
                  unavailable_count, estimated_ai_calls
             FROM import_previews WHERE id = ?`
        )
        .get(id);
      return row ? previewFromRow(row) : null;
    },
    start(previewId, viewer) {
      const previewRow = database
        .prepare(
          `SELECT user_id, repositories_json, task_id FROM import_previews WHERE id = ? AND ${ownedBy("import_previews.user_id")}`
        )
        .get(previewId, ...viewerParams(viewer)) as
        | {
            user_id: string | null;
            repositories_json: string;
            task_id: string | null;
          }
        | undefined;
      if (!previewRow) throw new Error("导入预览不存在或已失效");
      if (previewRow.task_id) {
        const existing = loadTask(database, previewRow.task_id);
        if (!existing) throw new Error("导入任务数据不完整");
        return existing;
      }
      const repositories = JSON.parse(
        previewRow.repositories_json
      ) as StarredRepository[];
      const taskId = randomUUID();
      const timestamp = new Date().toISOString();
      database.exec("BEGIN IMMEDIATE");
      try {
        database
          .prepare(
            "INSERT INTO import_tasks (id, user_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
          )
          .run(
            taskId,
            previewRow.user_id,
            repositories.length ? "running" : "completed",
            timestamp,
            timestamp
          );
        const insertItem = database.prepare(
          `INSERT INTO import_items (
            task_id, repository_id, full_name, canonical_url, starred_at,
            status, failure_stage, error_message, retry_count, updated_at,
            about_json
          ) VALUES (?, ?, ?, ?, ?, 'waiting', NULL, NULL, 0, ?, ?)`
        );
        for (const repository of repositories) {
          insertItem.run(
            taskId,
            repository.id,
            repository.fullName,
            repository.canonicalUrl,
            // 升级前生成的导入预览里没有这一项
            repository.starredAt ?? null,
            timestamp,
            repository.about ? JSON.stringify(repository.about) : null
          );
        }
        database
          .prepare("UPDATE import_previews SET task_id = ? WHERE id = ?")
          .run(taskId, previewId);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
      return loadTask(database, taskId) as ImportTask;
    },
    getTask(id, viewer) {
      const taskRow = database
        .prepare(
          `SELECT id, status, created_at FROM import_tasks WHERE id = ? AND ${ownedBy("import_tasks.user_id")}`
        )
        .get(id, ...viewerParams(viewer)) as
        | { id: string; status: "running" | "completed"; created_at: string }
        | undefined;
      return taskRow ? taskFromRow(database, taskRow) : null;
    },
    getLatestTask(userId) {
      const row = database
        .prepare(
          "SELECT id, status, created_at FROM import_tasks WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1"
        )
        .get(userId) as
        | { id: string; status: "running" | "completed"; created_at: string }
        | undefined;
      return row ? taskFromRow(database, row) : null;
    },
    listOpen(userId) {
      const rows = database
        .prepare(
          `SELECT id, status, created_at FROM import_tasks
            WHERE user_id = ?
              AND EXISTS (
                SELECT 1 FROM import_items
                 WHERE import_items.task_id = import_tasks.id
                   AND import_items.shelved < 2
              )
            ORDER BY created_at, id`
        )
        .all(userId) as unknown as Array<{
        id: string;
        status: "running" | "completed";
        created_at: string;
      }>;
      return rows.map((row) => taskFromRow(database, row));
    },
    shelve(userId, taskIds, knownRepositoryIds) {
      database
        .prepare(
          // 页面已经拿到正式卡片的就此了结；别的跟着留在墙上（刚整理好的下一次问进度时交给页面）
          `UPDATE import_items
              SET shelved = CASE
                    WHEN status = 'succeeded' AND repository_id IN (SELECT value FROM json_each(?)) THEN 2
                    ELSE 1
                  END
            WHERE shelved = 0
              AND task_id IN (
                SELECT id FROM import_tasks
                 WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))
              )
              AND (
                status IN ('succeeded', 'failed')
                OR task_id IN (SELECT id FROM import_tasks WHERE status <> 'running')
              )`
        )
        .run(
          JSON.stringify(knownRepositoryIds),
          userId,
          JSON.stringify(taskIds)
        );
    },
    dropUnstarred(userId, starredRepositoryIds) {
      database
        .prepare(
          // 还在排队的一并记成没整理成：不然「接着整理」会照样替它花一次钱
          `UPDATE import_items
              SET shelved = 2,
                  failure_stage = CASE status WHEN 'waiting' THEN 'github' ELSE failure_stage END,
                  error_message = CASE status WHEN 'waiting' THEN '已经在 GitHub 上取消了星标' ELSE error_message END,
                  status = 'failed'
            WHERE shelved = 1 AND status IN ('waiting', 'failed')
              AND task_id IN (SELECT id FROM import_tasks WHERE user_id = ?)
              AND repository_id NOT IN (SELECT value FROM json_each(?))`
        )
        .run(userId, JSON.stringify(starredRepositoryIds));
      // 排着队的撤光了就没有下一条来给任务收尾，这里补上
      database
        .prepare(
          `UPDATE import_tasks SET status = 'completed', updated_at = ?
            WHERE user_id = ? AND ${drained}`
        )
        .run(new Date().toISOString(), userId);
    },
    resumeOpen(userId, taskIds) {
      database
        .prepare(
          `UPDATE import_tasks SET status = 'running', updated_at = ?
            WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))
              AND EXISTS (
                SELECT 1 FROM import_items
                 WHERE import_items.task_id = import_tasks.id
                   AND import_items.status = 'waiting'
                   AND import_items.shelved < 2
              )`
        )
        .run(new Date().toISOString(), userId, JSON.stringify(taskIds));
    },
    claimNext() {
      database.exec("BEGIN IMMEDIATE");
      try {
        const row = database
          .prepare(
            `SELECT import_items.id
               FROM import_items
               JOIN import_tasks ON import_tasks.id = import_items.task_id
              WHERE import_items.status = 'waiting'
                AND (import_tasks.status = 'running' OR import_items.solo = 1)
              ORDER BY import_tasks.created_at, import_items.id
              LIMIT 1`
          )
          .get() as { id: number } | undefined;
        if (!row) {
          database.exec("COMMIT");
          return null;
        }
        database
          .prepare(
            "UPDATE import_items SET status = 'processing', failure_stage = NULL, error_message = NULL, updated_at = ? WHERE id = ?"
          )
          .run(new Date().toISOString(), row.id);
        database.exec("COMMIT");
        return getItem(database, row.id);
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    markSucceeded(itemId) {
      updateItem(database, itemId, "succeeded", null, null);
    },
    markFailed(itemId, stage, errorMessage) {
      updateItem(database, itemId, "failed", stage, errorMessage);
    },
    retry(itemId, viewer) {
      const row = database
        .prepare(
          `SELECT import_items.task_id, import_items.status, import_items.retry_count
             FROM import_items
             JOIN import_tasks ON import_tasks.id = import_items.task_id
            WHERE import_items.id = ? AND ${ownedBy("import_tasks.user_id")}`
        )
        .get(itemId, ...viewerParams(viewer)) as
        | { task_id: string; status: ImportItemStatus; retry_count: number }
        | undefined;
      if (!row) throw new Error("导入条目不存在");
      if (row.status === "waiting" || row.status === "processing") return;
      if (row.status === "succeeded") return;
      if (row.retry_count >= 3) throw new Error("该项目已达到 3 次重试上限");
      const timestamp = new Date().toISOString();
      // 停下的那批里还有没轮到的：整批开跑就会多花钱，只放这一个出去
      const solo = Boolean(
        database
          .prepare(
            `SELECT 1 FROM import_tasks
              WHERE id = ? AND status <> 'running'
                AND EXISTS (
                  SELECT 1 FROM import_items
                   WHERE task_id = import_tasks.id AND status = 'waiting'
                )`
          )
          .get(row.task_id)
      );
      database
        .prepare(
          "UPDATE import_items SET status = 'waiting', failure_stage = NULL, error_message = NULL, " +
            "retry_count = retry_count + 1, solo = ?, updated_at = ? WHERE id = ?"
        )
        .run(solo ? 1 : 0, timestamp, itemId);
      if (solo) return;
      database
        .prepare(
          "UPDATE import_tasks SET status = 'running', updated_at = ? WHERE id = ?"
        )
        .run(timestamp, row.task_id);
    },
    stopAll(userId) {
      database
        .prepare(
          `UPDATE import_items SET solo = 0
            WHERE task_id IN (SELECT id FROM import_tasks WHERE user_id = ?)`
        )
        .run(userId);
      database
        .prepare(
          "UPDATE import_tasks SET status = 'completed', updated_at = ? WHERE user_id = ? AND status = 'running'"
        )
        .run(new Date().toISOString(), userId);
    },
    resume(taskId) {
      database
        .prepare(
          `UPDATE import_tasks SET status = 'running', updated_at = ?
            WHERE id = ?
              AND EXISTS (
                SELECT 1 FROM import_items
                 WHERE import_items.task_id = import_tasks.id
                   AND import_items.status = 'waiting'
              )`
        )
        .run(new Date().toISOString(), taskId);
    },
    recoverInterrupted() {
      const timestamp = new Date().toISOString();
      database.exec("BEGIN IMMEDIATE");
      try {
        database
          .prepare(
            "UPDATE import_items SET status = 'waiting', failure_stage = NULL, error_message = NULL, updated_at = ? WHERE status = 'processing'"
          )
          .run(timestamp);
        // 只把「跑完了却还挂着 running」的任务收尾，绝不把任务重新拉回 running：
        // 用户手动停下的任务也是 completed 加一堆 waiting 条目，拉回去就等于重启一次就自动重开。
        database
          .prepare(
            `UPDATE import_tasks SET status = 'completed', updated_at = ? WHERE ${drained}`
          )
          .run(timestamp);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    exportData(viewer) {
      const rows = database
        .prepare(
          `SELECT id, status, created_at FROM import_tasks WHERE ${ownedBy("import_tasks.user_id")} ORDER BY created_at, id`
        )
        .all(...viewerParams(viewer)) as unknown as Array<{
        id: string;
        status: "running" | "completed";
        created_at: string;
      }>;
      return { tasks: rows.map((row) => taskFromRow(database, row)) };
    },
    close() {
      database.close();
    },
  };
  return queue;
}
