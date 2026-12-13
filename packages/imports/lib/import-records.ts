// 导入任务和条目在表里怎么查、怎么改、怎么读出来
import { DatabaseSync } from "node:sqlite";

import type { StarredAbout } from "../../github/index.ts";
import type {
  ImportFailureStage,
  ImportItem,
  ImportItemStatus,
  ImportPreview,
  ImportShelf,
  ImportTask,
  ImportViewer,
} from "./types.ts";

// 跑完了却还挂着 running 的任务
export const drained = `status = 'running'
  AND NOT EXISTS (
    SELECT 1 FROM import_items
     WHERE import_items.task_id = import_tasks.id
       AND import_items.status IN ('waiting', 'processing')
  )`;

// 库里 shelved 那一列的取值
const shelves: ImportShelf[] = ["fresh", "wall", "history"];

// 「这条记录归不归这个人」：本人的，加上站主名下的无归属老数据。
// 开始导入、查看、重试、导出都用这一处；参数用 viewerParams 按同样顺序传
export function ownedBy(userIdColumn: string): string {
  return `(${userIdColumn} = ? OR (? AND ${userIdColumn} IS NULL))`;
}

export function viewerParams(viewer: ImportViewer): [string, number] {
  return [viewer.userId, viewer.includeUnowned ? 1 : 0];
}

/** 队列内部用：不看归属，按编号直接取任务。 */
export function loadTask(
  database: DatabaseSync,
  id: string
): ImportTask | null {
  const taskRow = database
    .prepare("SELECT id, status, created_at FROM import_tasks WHERE id = ?")
    .get(id) as
    | { id: string; status: "running" | "completed"; created_at: string }
    | undefined;
  return taskRow ? taskFromRow(database, taskRow) : null;
}

export function updateItem(
  database: DatabaseSync,
  itemId: number,
  status: "succeeded" | "failed",
  stage: ImportFailureStage | null,
  errorMessage: string | null
): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    const row = database
      .prepare("SELECT task_id FROM import_items WHERE id = ?")
      .get(itemId) as { task_id: string } | undefined;
    if (!row) throw new Error("导入条目不存在");
    const timestamp = new Date().toISOString();
    database
      .prepare(
        "UPDATE import_items SET status = ?, failure_stage = ?, error_message = ?, solo = 0, updated_at = ? WHERE id = ?"
      )
      .run(status, stage, errorMessage, timestamp, itemId);
    const unfinished = Number(
      database
        .prepare(
          "SELECT COUNT(*) AS value FROM import_items WHERE task_id = ? AND status IN ('waiting', 'processing')"
        )
        .get(row.task_id)?.value ?? 0
    );
    // 只负责收尾，不负责开工：手动停止时最后一条在途条目正好在这里落地，
    // 若按「还有剩余就算 running」写回去，任务就会自己爬起来接着跑。
    if (!unfinished) {
      database
        .prepare(
          "UPDATE import_tasks SET status = 'completed', updated_at = ? WHERE id = ?"
        )
        .run(timestamp, row.task_id);
    }
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

export function taskFromRow(
  database: DatabaseSync,
  row: { id: string; status: "running" | "completed"; created_at: string }
): ImportTask {
  const items = database
    .prepare(
      `SELECT id, task_id, repository_id, full_name, canonical_url, starred_at,
              status, failure_stage, error_message, retry_count, about_json,
              shelved, solo
         FROM import_items WHERE task_id = ? ORDER BY id`
    )
    .all(row.id)
    .map((item) => itemFromRow(item));
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    progress: {
      total: items.length,
      waiting: items.filter((item) => item.status === "waiting").length,
      processing: items.filter((item) => item.status === "processing").length,
      succeeded: items.filter((item) => item.status === "succeeded").length,
      failed: items.filter((item) => item.status === "failed").length,
    },
    items,
  };
}

export function getItem(database: DatabaseSync, id: number): ImportItem | null {
  const row = database
    .prepare(
      `SELECT import_items.id, import_items.task_id, import_tasks.user_id,
              import_items.repository_id, import_items.full_name,
              import_items.canonical_url, import_items.starred_at,
              import_items.status,
              import_items.failure_stage, import_items.error_message,
              import_items.retry_count, import_items.about_json,
              import_items.shelved, import_items.solo
         FROM import_items
         JOIN import_tasks ON import_tasks.id = import_items.task_id
        WHERE import_items.id = ?`
    )
    .get(id);
  return row ? itemFromRow(row) : null;
}

function itemFromRow(row: unknown): ImportItem {
  const item = row as {
    id: number;
    task_id: string;
    user_id?: string | null;
    repository_id: number;
    full_name: string;
    canonical_url: string;
    starred_at: string | null;
    status: ImportItemStatus;
    failure_stage: ImportFailureStage | null;
    error_message: string | null;
    retry_count: number;
    about_json: string | null;
    shelved: number;
    solo: number;
  };
  return {
    id: item.id,
    taskId: item.task_id,
    userId: item.user_id ?? null,
    repository: {
      id: item.repository_id,
      fullName: item.full_name,
      canonicalUrl: item.canonical_url,
      starredAt: item.starred_at,
      ...(item.about_json
        ? { about: JSON.parse(item.about_json) as StarredAbout }
        : {}),
    },
    status: item.status,
    failureStage: item.failure_stage,
    errorMessage: item.error_message,
    retryCount: item.retry_count,
    shelf: shelves[item.shelved] ?? "history",
    solo: item.solo === 1,
  };
}

export function previewFromRow(row: unknown): ImportPreview {
  const preview = row as {
    id: string;
    total_count: number;
    pending_count: number;
    existing_count: number;
    unavailable_count: number;
    estimated_ai_calls: number;
  };
  return {
    id: preview.id,
    totalCount: preview.total_count,
    pendingCount: preview.pending_count,
    existingCount: preview.existing_count,
    unavailableCount: preview.unavailable_count,
    estimatedAiCalls: preview.estimated_ai_calls,
  };
}
