// 封面表、封面任务表的结构，和老库升级
import { DatabaseSync } from "node:sqlite";

export const coversColumns = `
  collection_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload', 'ai', 'project', 'readme', 'repository')),
  image BLOB NOT NULL,
  version TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, source)`;

export const coverTasksColumns = `
  collection_id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'processing', 'saved', 'no_cover', 'failed')),
  error_message TEXT,
  queued_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  project_checked INTEGER NOT NULL DEFAULT 0,
  regenerate INTEGER NOT NULL DEFAULT 0`;

/**
 * v0.29 建的两张表升级（SQLite 改不了表上的限制，只能建新表把数据搬过去）：
 * 封面表加上「README 图片」这种来源，原来的封面原样搬过去；
 * 任务表加上「已查过作者封面」「重新生成」两项。那时记成「没有自带封面」的都已经查过作者封面，
 * 搬过去时重新排上，去找 README 图片。只在表还是老样子时做一次。
 *
 * v0.40 封面表再加上「仓库里的图」这种来源；之前记成「都没有」的收藏（只要现在还没有任何封面）重新排上，
 * 去补这一档：这时作者封面早已查过，不再查。已经有封面的（包括 AI 画的）不动。同样只做一次。
 */
export function upgradeTables(database: DatabaseSync): void {
  const tableSql = (name: string) =>
    (
      database
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?"
        )
        .get(name) as { sql: string } | undefined
    )?.sql;
  const covers = tableSql("covers");
  const addsRepositoryImages = Boolean(
    covers && !covers.includes("'repository'")
  );
  if (covers && !covers.includes("'readme'")) {
    database.exec(`
      ALTER TABLE covers RENAME TO covers_before_readme;
      CREATE TABLE covers (${coversColumns}) STRICT;
      INSERT INTO covers (collection_id, source, image, version, updated_at)
        SELECT collection_id, source, image, version, updated_at FROM covers_before_readme;
      DROP TABLE covers_before_readme;
    `);
  }
  const tasks = tableSql("cover_tasks");
  if (tasks && !tasks.includes("project_checked")) {
    database.exec(`
      ALTER TABLE cover_tasks RENAME TO cover_tasks_before_readme;
      CREATE TABLE cover_tasks (${coverTasksColumns}) STRICT;
      INSERT INTO cover_tasks (collection_id, user_id, status, error_message, queued_at, updated_at, project_checked, regenerate)
        SELECT collection_id, user_id,
          CASE WHEN status = 'no_project_cover' THEN 'waiting' ELSE status END,
          error_message, queued_at, updated_at,
          CASE WHEN status = 'no_project_cover' THEN 1 ELSE 0 END,
          0
        FROM cover_tasks_before_readme;
      DROP TABLE cover_tasks_before_readme;
    `);
  }
  if (addsRepositoryImages) {
    if (covers?.includes("'readme'")) {
      database.exec(`
        ALTER TABLE covers RENAME TO covers_before_repository;
        CREATE TABLE covers (${coversColumns}) STRICT;
        INSERT INTO covers (collection_id, source, image, version, updated_at)
          SELECT collection_id, source, image, version, updated_at FROM covers_before_repository;
        DROP TABLE covers_before_repository;
      `);
    }
    const timestamp = new Date().toISOString();
    if (tableSql("cover_tasks"))
      database
        .prepare(
          `UPDATE cover_tasks SET status = 'waiting', error_message = NULL, queued_at = ?, updated_at = ?
         WHERE status = 'no_cover'
           AND NOT EXISTS (SELECT 1 FROM covers WHERE covers.collection_id = cover_tasks.collection_id)`
        )
        .run(timestamp, timestamp);
  }
}
