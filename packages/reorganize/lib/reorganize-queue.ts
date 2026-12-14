// 「全部重新整理」的后台排队：先跑样品停下，再跑剩下的；可停可继续，重启不丢
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  ReorganizeMode,
  ReorganizePhase,
  ReorganizeQueue,
  ReorganizeRun,
} from "./types.ts";

interface RunRow {
  id: number;
  mode: ReorganizeMode;
  stage: "samples" | "rest";
  stopped: number;
  note: string | null;
}

interface ItemRow {
  id: number;
  collection_id: number;
  sample: number;
  retrying: number;
  status: "waiting" | "processing" | "succeeded" | "failed";
  reason: string | null;
}

// retrying：用户单独点了「再试一次」的。它不算进这一段的进度，停下时也照样跑
const schemaSql = `
  CREATE TABLE IF NOT EXISTS reorganize_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL CHECK (mode IN ('all', 'tags')),
    stage TEXT NOT NULL CHECK (stage IN ('samples', 'rest')),
    stopped INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    served_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS reorganize_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES reorganize_runs(id) ON DELETE CASCADE,
    collection_id INTEGER NOT NULL,
    sample INTEGER NOT NULL,
    retrying INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('waiting', 'processing', 'succeeded', 'failed')),
    reason TEXT,
    UNIQUE (run_id, collection_id)
  ) STRICT;
`;

export function openReorganizeQueue(databasePath: string): ReorganizeQueue {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const database = new DatabaseSync(databasePath, { timeout: 5_000 });
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  database.exec(schemaSql);

  const transaction = <T>(work: () => T): T => {
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
  };

  const findRun = (userId: string): RunRow | undefined =>
    database
      .prepare(
        "SELECT id, mode, stage, stopped, note FROM reorganize_runs WHERE user_id = ?"
      )
      .get(userId) as RunRow | undefined;

  const requireRun = (userId: string): RunRow => {
    const run = findRun(userId);
    if (!run) throw new Error("没有在跑的重新整理");
    return run;
  };

  const describe = (run: RunRow): ReorganizeRun => {
    const items = database
      .prepare(
        "SELECT id, collection_id, sample, retrying, status, reason FROM reorganize_items WHERE run_id = ? ORDER BY id"
      )
      .all(run.id) as unknown as ItemRow[];
    const open = (item: ItemRow) =>
      !item.retrying &&
      (item.status === "waiting" || item.status === "processing");
    const target =
      run.stage === "samples" ? items.filter((item) => item.sample) : items;
    const left = target.filter(open).length;
    return {
      mode: run.mode,
      phase: phaseOf(run, left, items.some(open)),
      target: target.length,
      done: target.length - left,
      left,
      total: items.length,
      current:
        items.find((item) => item.status === "processing")?.collection_id ??
        null,
      note: run.note,
      samples: items
        .filter((item) => item.sample && item.status === "succeeded")
        .map((item) => item.collection_id),
      failed: items
        .filter((item) => item.status === "failed" || item.retrying)
        .map((item) => ({
          id: item.id,
          collectionId: item.collection_id,
          reason: item.reason ?? "",
          retrying: Boolean(item.retrying),
        })),
      busy:
        (left > 0 && !run.stopped) ||
        items.some((item) => item.status === "processing" || item.retrying),
    };
  };

  const finishItem = (
    itemId: number,
    status: "succeeded" | "failed",
    reason: string | null
  ): void => {
    database
      .prepare(
        "UPDATE reorganize_items SET status = ?, reason = ?, retrying = 0 WHERE id = ?"
      )
      .run(status, reason, itemId);
  };

  return {
    start(userId, mode, collectionIds, sampleSize) {
      const previous = findRun(userId);
      if (previous && describe(previous).busy) {
        throw new Error("上一趟还在跑，先停下再开始新的");
      }
      if (!collectionIds.length) throw new Error("没有要整理的收藏");
      transaction(() => {
        database
          .prepare("DELETE FROM reorganize_runs WHERE user_id = ?")
          .run(userId);
        const runId = database
          .prepare(
            "INSERT INTO reorganize_runs (user_id, mode, stage, served_at) VALUES (?, ?, 'samples', ?)"
          )
          .run(userId, mode, new Date().toISOString()).lastInsertRowid;
        const insert = database.prepare(
          "INSERT INTO reorganize_items (run_id, collection_id, sample, status) VALUES (?, ?, ?, 'waiting')"
        );
        collectionIds.forEach((id, index) =>
          insert.run(runId, id, index < sampleSize ? 1 : 0)
        );
      });
    },
    current(userId) {
      const run = findRun(userId);
      return run ? describe(run) : null;
    },
    proceed(userId) {
      const run = requireRun(userId);
      const { phase } = describe(run);
      if (phase !== "sampled" && phase !== "stopped") return;
      database
        .prepare(
          "UPDATE reorganize_runs SET stopped = 0, note = NULL, stage = ? WHERE id = ?"
        )
        .run(phase === "sampled" ? "rest" : run.stage, run.id);
    },
    stop(userId, note) {
      database
        .prepare(
          "UPDATE reorganize_runs SET stopped = 1, note = ? WHERE user_id = ?"
        )
        .run(note ?? null, userId);
    },
    finish(userId) {
      database
        .prepare("DELETE FROM reorganize_runs WHERE user_id = ?")
        .run(userId);
    },
    retry(userId, itemId) {
      const run = requireRun(userId);
      database
        .prepare(
          "UPDATE reorganize_items SET status = 'waiting', retrying = 1 WHERE id = ? AND run_id = ? AND status = 'failed'"
        )
        .run(itemId, run.id);
    },
    claimNext() {
      return transaction(() => {
        // 单独再试的先跑；几个人同时在跑时轮着来，谁等得最久轮到谁
        const row = database
          .prepare(
            `SELECT items.id, items.collection_id, items.retrying,
                    runs.id AS run_id, runs.user_id, runs.mode
               FROM reorganize_items AS items
               JOIN reorganize_runs AS runs ON runs.id = items.run_id
              WHERE items.status = 'waiting'
                AND (items.retrying = 1
                     OR (runs.stopped = 0 AND (runs.stage = 'rest' OR items.sample = 1)))
              ORDER BY items.retrying DESC, runs.served_at, items.id
              LIMIT 1`
          )
          .get() as
          | {
              id: number;
              collection_id: number;
              retrying: number;
              run_id: number;
              user_id: string;
              mode: ReorganizeMode;
            }
          | undefined;
        if (!row) return null;
        database
          .prepare(
            "UPDATE reorganize_items SET status = 'processing' WHERE id = ?"
          )
          .run(row.id);
        database
          .prepare("UPDATE reorganize_runs SET served_at = ? WHERE id = ?")
          .run(new Date().toISOString(), row.run_id);
        return {
          id: row.id,
          userId: row.user_id,
          mode: row.mode,
          collectionId: row.collection_id,
          retry: Boolean(row.retrying),
        };
      });
    },
    markSucceeded(itemId) {
      finishItem(itemId, "succeeded", null);
    },
    markFailed(itemId, reason) {
      finishItem(itemId, "failed", reason);
    },
    drop(itemId) {
      database.prepare("DELETE FROM reorganize_items WHERE id = ?").run(itemId);
    },
    putBack(itemId) {
      database
        .prepare("UPDATE reorganize_items SET status = 'waiting' WHERE id = ?")
        .run(itemId);
    },
    recoverInterrupted() {
      database.exec(
        "UPDATE reorganize_items SET status = 'waiting' WHERE status = 'processing'"
      );
    },
    close() {
      database.close();
    },
  };
}

/** 现在到哪一步：全靠「这一段还剩几个、后面还有没有」算出来，不另存，不会和实际对不上 */
function phaseOf(run: RunRow, left: number, more: boolean): ReorganizePhase {
  if (left > 0) {
    if (run.stopped) return "stopped";
    return run.stage === "samples" ? "sampling" : "running";
  }
  return run.stage === "samples" && more ? "sampled" : "done";
}
