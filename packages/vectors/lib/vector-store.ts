// 每条收藏的向量，和还等着算的队。都在网站自己的数据库里，重启不丢
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { closestIds } from "./closest.ts";

/** 排着队等算的一条；同一条重新排进来会换一个新编号，算旧内容的那一次收尾时碰不到它 */
export interface QueuedVector {
  id: number;
  collectionId: number;
}

/** userId 一律是「用谁的向量接口算的」：朋友的收藏在我这里也有一份用我的接口算的 */
export interface VectorStore {
  queue(userId: string, collectionIds: number[]): void;
  /** 队里从第 skip 个起的几条，先排先算 */
  next(userId: string, limit: number, skip?: number): QueuedVector[];
  /** 算完了、或收藏不在了：从队里拿掉 */
  settle(items: QueuedVector[]): void;
  queued(userId: string): Set<number>;
  clearQueue(userId: string): void;
  /** 队里还有活儿、也没有停着的人 */
  waitingUsers(): string[];
  /** 接口出了毛病：先停下，把原因记着给人看 */
  pause(userId: string, reason: string): void;
  resume(userId: string): void;
  pauseReason(userId: string): string | null;
  /** 存向量并从队里拿掉；接口不收的那几条存成空的，不再反复去试 */
  save(
    userId: string,
    model: string,
    items: Array<QueuedVector & { vector: Float32Array | null }>
  ): void;
  /** 在这个模型下算过的收藏；rejected 是其中接口不收的 */
  ready(
    userId: string,
    model: string
  ): { done: Set<number>; rejected: Set<number> };
  /** 有没有用别的模型算过：有就是换了模型 */
  hasOtherModel(userId: string, model: string): boolean;
  /** 这些收藏里和这句话意思相近的，最相近的在前 */
  closest(
    userId: string,
    model: string,
    among: ReadonlySet<number>,
    query: Float32Array
  ): number[];
  /** 收藏彻底删除了 */
  forget(collectionId: number): void;
  close(): void;
}

const schemaSql = `
  CREATE TABLE IF NOT EXISTS collection_vectors (
    user_id TEXT NOT NULL,
    collection_id INTEGER NOT NULL,
    model TEXT NOT NULL,
    vector BLOB NOT NULL,
    PRIMARY KEY (user_id, collection_id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS vector_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    collection_id INTEGER NOT NULL,
    UNIQUE (user_id, collection_id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS vector_pauses (
    user_id TEXT PRIMARY KEY,
    reason TEXT NOT NULL
  ) STRICT;
`;

export function openVectors(databasePath: string): VectorStore {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const database = new DatabaseSync(databasePath, { timeout: 5_000 });
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec(schemaSql);

  const transaction = (work: () => void): void => {
    database.exec("BEGIN IMMEDIATE");
    try {
      work();
      database.exec("COMMIT");
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
  };
  const settle = (items: QueuedVector[]): void => {
    const remove = database.prepare("DELETE FROM vector_queue WHERE id = ?");
    for (const { id } of items) remove.run(id);
  };

  return {
    queue(userId, collectionIds) {
      const insert = database.prepare(
        "INSERT OR REPLACE INTO vector_queue (user_id, collection_id) VALUES (?, ?)"
      );
      transaction(() => {
        for (const id of collectionIds) insert.run(userId, id);
      });
    },
    next(userId, limit, skip = 0) {
      return (
        database
          .prepare(
            "SELECT id, collection_id FROM vector_queue WHERE user_id = ? ORDER BY id LIMIT ? OFFSET ?"
          )
          .all(userId, limit, skip) as Array<{
          id: number;
          collection_id: number;
        }>
      ).map((row) => ({ id: row.id, collectionId: row.collection_id }));
    },
    settle(items) {
      transaction(() => settle(items));
    },
    queued(userId) {
      const rows = database
        .prepare(
          "SELECT collection_id AS id FROM vector_queue WHERE user_id = ?"
        )
        .all(userId) as Array<{ id: number }>;
      return new Set(rows.map(({ id }) => id));
    },
    clearQueue(userId) {
      database
        .prepare("DELETE FROM vector_queue WHERE user_id = ?")
        .run(userId);
    },
    waitingUsers() {
      const rows = database
        .prepare(
          `SELECT DISTINCT user_id AS id FROM vector_queue
            WHERE user_id NOT IN (SELECT user_id FROM vector_pauses)`
        )
        .all() as Array<{ id: string }>;
      return rows.map(({ id }) => id);
    },
    pause(userId, reason) {
      database
        .prepare(
          "INSERT OR REPLACE INTO vector_pauses (user_id, reason) VALUES (?, ?)"
        )
        .run(userId, reason);
    },
    resume(userId) {
      database
        .prepare("DELETE FROM vector_pauses WHERE user_id = ?")
        .run(userId);
    },
    pauseReason(userId) {
      const row = database
        .prepare("SELECT reason FROM vector_pauses WHERE user_id = ?")
        .get(userId) as { reason: string } | undefined;
      return row?.reason ?? null;
    },
    save(userId, model, items) {
      const insert = database.prepare(
        "INSERT OR REPLACE INTO collection_vectors (user_id, collection_id, model, vector) VALUES (?, ?, ?, ?)"
      );
      transaction(() => {
        for (const { collectionId, vector } of items)
          insert.run(userId, collectionId, model, vectorBytes(vector));
        settle(items);
      });
    },
    ready(userId, model) {
      const rows = database
        .prepare(
          `SELECT collection_id AS id, length(vector) AS size
             FROM collection_vectors WHERE user_id = ? AND model = ?`
        )
        .all(userId, model) as Array<{ id: number; size: number }>;
      return {
        done: new Set(rows.map(({ id }) => id)),
        rejected: new Set(
          rows.filter(({ size }) => size === 0).map(({ id }) => id)
        ),
      };
    },
    hasOtherModel(userId, model) {
      return Boolean(
        database
          .prepare(
            "SELECT 1 FROM collection_vectors WHERE user_id = ? AND model <> ? LIMIT 1"
          )
          .get(userId, model)
      );
    },
    closest(userId, model, among, query) {
      const rows = database
        .prepare(
          `SELECT collection_id AS id, vector FROM collection_vectors
            WHERE user_id = ? AND model = ? AND length(vector) = ?`
        )
        .all(userId, model, query.byteLength) as Array<{
        id: number;
        vector: Uint8Array;
      }>;
      return closestIds(
        rows
          .filter(({ id }) => among.has(id))
          .map(({ id, vector }) => ({ id, score: similarity(vector, query) }))
      );
    },
    forget(collectionId) {
      transaction(() => {
        for (const table of ["collection_vectors", "vector_queue"])
          database
            .prepare(`DELETE FROM ${table} WHERE collection_id = ?`)
            .run(collectionId);
      });
    },
    close() {
      database.close();
    },
  };
}

function vectorBytes(vector: Float32Array | null): Uint8Array {
  return vector
    ? new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)
    : new Uint8Array();
}

function similarity(stored: Uint8Array, query: Float32Array): number {
  // 数据库给的字节不一定从 4 的倍数开始，换一份对齐的再当小数读
  const values = new Float32Array(stored.slice().buffer);
  let sum = 0;
  for (let at = 0; at < query.length; at += 1)
    sum += (values[at] ?? 0) * (query[at] ?? 0);
  return sum;
}
