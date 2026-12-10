import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import sharp from "sharp";

import {
  coverPromptPlaceholders,
  defaultCoverPromptTemplate,
  maxCoverPromptLength,
} from "./prompt.ts";

/**
 * 封面：收藏卡片和详情页顶上那张 2:1 的图。
 * 来源按优先级：用户上传 > AI 生成 > 项目自带 > README 第一张图 > 仓库里第一张图；都没有时页面自己画星图
 * （兜底封面，不存图）。AI 图只在用户点了「重新生成封面」时才有，所以排在作者的图前面。
 * 存进来的图一律裁成 2:1、缩到 1280×640、压成 WebP（画质 0.8），和收藏数据放在同一个数据库文件里。
 * 其他模块只通过这里读写封面，不直接碰图片数据。
 */

export const coverSources = [
  "upload",
  "ai",
  "project",
  "readme",
  "repository",
] as const;
export type CoverSource = (typeof coverSources)[number];

export interface CoverInfo {
  collectionId: number;
  source: CoverSource;
  /** 图片内容的指纹，放进图片地址里：图一换地址就变，浏览器可以放心长期缓存 */
  version: string;
}

export class CoverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CoverError";
  }
}

/**
 * 封面任务：收藏入库后在后台给它找封面，一条收藏一条任务。
 * 先取项目自带封面，没有就取 README 第一张图，再没有就取仓库里第一张图；存到了记 saved，都没有记 no_cover；
 * 用户点了「重新生成封面」时排的任务让 AI 画。
 */
export type CoverTaskStatus =
  "waiting" | "processing" | "saved" | "no_cover" | "failed";

export interface CoverTask {
  collectionId: number;
  /** 收藏的主人：后台用他自己的 GitHub 授权去取封面 */
  userId: string;
  status: CoverTaskStatus;
  errorMessage: string | null;
  /** 已经查过项目没有自带封面：再排时不再去查，直接找 README 图片（每条收藏只查一次） */
  projectChecked: boolean;
  /** 用户点了「重新生成封面」：让 AI 画一张 */
  regenerate: boolean;
}

export interface CoverStore {
  /** 这些收藏现在各显示哪张图片封面；没有图片封面的不在结果里 */
  current(collectionIds: number[]): Map<number, CoverInfo>;
  /** 某条收藏现在显示的那张图片 */
  image(collectionId: number): { version: string; data: Uint8Array } | null;
  /** 存一张用户上传的封面；不是支持的图片或太大时抛出 CoverError */
  saveUpload(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 去掉上传的封面，回到下一优先级 */
  removeUpload(collectionId: number): void;
  /** 收藏被删掉了：它的封面图片和封面任务一起清掉 */
  forget(collectionId: number): void;
  /** 存项目自带的封面（从 GitHub 下载来的原图），规格和上传的一样 */
  saveProject(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 存 README 里的第一张图当封面，规格和上传的一样 */
  saveReadmeImage(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 存仓库里的第一张图当封面（README 里没有能用的图时），规格和上传的一样 */
  saveRepositoryImage(
    collectionId: number,
    file: Uint8Array
  ): Promise<CoverInfo>;
  /** 存 AI 画的封面，规格和上传的一样；再画一张就替换掉上一张 */
  saveGenerated(collectionId: number, file: Uint8Array): Promise<CoverInfo>;
  /** 去掉 AI 画的封面，换回原来的（作者的封面、README 图片或仓库里的图，都没有就是星图） */
  removeGenerated(collectionId: number): void;
  /** 这条收藏存着哪几种封面，按优先级排 */
  storedSources(collectionId: number): CoverSource[];
  /**
   * 给还没有封面的收藏排封面任务，返回排了几条。每条收藏只查一次：
   * 从没排过的排上，上次失败的（比如网络不通、主人登录过期）重排，
   * 已经有结果的（存到了、或确认两样都没有）不再排。
   */
  queueTasks(
    collections: Array<{ collectionId: number; userId: string }>
  ): number;
  /**
   * 用户点了「重新生成封面」：不管之前有没有结果，都排一条直接让 AI 画的任务；
   * 正在排队或正在画的不再多排一次，免得同时画两张、扣两次钱
   */
  queueRegenerate(collectionId: number, userId: string): void;
  /** 查过了，项目没有自带封面：这条收藏以后再排都不再去查 */
  rememberProjectChecked(collectionId: number): void;
  /** 领下一条等着的任务，新排的先做；没有了返回 null */
  claimNext(): CoverTask | null;
  /** 还有没有等着的任务 */
  hasWaiting(): boolean;
  /** 记下处理中的任务做完了：存到了封面，或自带封面、README 图片、仓库里的图都没有；不是处理中的不改 */
  markFinished(collectionId: number, outcome: "saved" | "no_cover"): void;
  markFailed(collectionId: number, errorMessage: string): void;
  getTask(collectionId: number): CoverTask | null;
  /** 这个人画封面用的提示词模板：改过就是他自己的，没改过是默认的 */
  promptTemplate(userId: string): string;
  hasCustomPromptTemplate(userId: string): boolean;
  /** 保存自己的提示词模板；少了 {项目名} 或 {项目介绍}、超过 4000 字时抛出 CoverError，原来的不变 */
  savePromptTemplate(userId: string, template: string): void;
  /** 改回默认的提示词 */
  resetPromptTemplate(userId: string): void;
  /** 网站启动时调用：上次领走还没做完的任务放回等待 */
  recoverInterrupted(): void;
  close(): void;
}

export const maxUploadBytes = 10 * 1024 * 1024;
/** 上传规则：给文件选择框和页面提示用，跟下面的检查是同一份 */
export const coverUpload = {
  accept: "image/jpeg,image/png,image/webp,image/gif,image/avif",
  hint: "JPG、PNG、WebP、GIF、AVIF，10MB 以内",
} as const;
const width = 1280;
const height = 640;
const quality = 80;
// 像素再多就不处理了，防止一张超大图把内存吃光
const maxInputPixels = 40_000_000;
// sharp 认出来的格式名；AVIF 和 HEIC 都报成 heif
const acceptedFormats = new Set(["jpeg", "png", "webp", "gif", "heif"]);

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

const coversColumns = `
  collection_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload', 'ai', 'project', 'readme', 'repository')),
  image BLOB NOT NULL,
  version TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, source)`;
const coverTasksColumns = `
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
function upgradeTables(database: DatabaseSync): void {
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

/** 把一张图压成统一的封面规格（2:1、1280×640、WebP）；不是支持的图片或太大时抛出 CoverError */
export async function compressCover(file: Uint8Array): Promise<Uint8Array> {
  if (file.byteLength > maxUploadBytes) {
    throw new CoverError(`图片太大了，支持 ${coverUpload.hint}`);
  }
  let format: string | undefined;
  try {
    format = (
      await sharp(file, { limitInputPixels: maxInputPixels }).metadata()
    ).format;
  } catch {
    throw new CoverError("这不是能识别的图片文件");
  }
  if (!format || !acceptedFormats.has(format)) {
    throw new CoverError(`这种格式不支持，支持 ${coverUpload.hint}`);
  }
  try {
    // 按照片里记的方向转正，再从中间裁成 2:1
    return await sharp(file, { limitInputPixels: maxInputPixels })
      .rotate()
      .resize(width, height, { fit: "cover", position: "centre" })
      .webp({ quality })
      .toBuffer();
  } catch {
    throw new CoverError("这张图片处理不了，换一张试试");
  }
}
