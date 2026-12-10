import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { RepositorySnapshot } from "../../github/index.ts";
import type { Organization } from "../../organizer/index.ts";
import {
  addUsageTag,
  adoptPendingTag,
  canonicalUsageTags,
  deleteUsageTag,
  discardPendingTag,
  hasCollections,
  listPendingTags,
  listUsageTags,
  mergePendingTag,
  mergeUsageTags,
  migrateUsageTags,
  needsUsageTagMigration,
  recordPendingTag,
  renameUsageTag,
  seedDefaultUsageTags,
  setUsageTagNote,
  usageTagSchemaSql,
  type PendingTag,
  type PendingTagResult,
  type UsageTag,
} from "./usage-tags.ts";

export type { PendingTag, PendingTagResult, UsageTag } from "./usage-tags.ts";
export {
  maxUsageTagNoteLength,
  maxUsageTagsPerCollection,
} from "./usage-tags.ts";
export { defaultUsageTags, legacyUsageTagMap } from "./usage-tag-table.ts";

/**
 * 分类可选的颜色和图标。存的是名字不是色值：具体颜色由设计规范的令牌决定，
 * 改色板时全站跟着变；图标的画法在网页层。
 */
export const categoryColors = [
  "violet",
  "blue",
  "pink",
  "orange",
  "cyan",
  "emerald",
  "slate",
  "red",
  "amber",
  "indigo",
  "teal",
  "gray",
] as const;
export type CategoryColor = (typeof categoryColors)[number];

export const categoryIcons = [
  "sparkles",
  "code",
  "palette",
  "play",
  "chart",
  "bolt",
  "server",
  "shield",
  "book",
  "puzzle",
  "chat",
  "folder",
  "terminal",
  "globe",
  "image",
  "music",
] as const;
export type CategoryIcon = (typeof categoryIcons)[number];

export interface CategoryAppearance {
  color: CategoryColor;
  icon: CategoryIcon;
}

export interface Category extends CategoryAppearance {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
  enabled: boolean;
  /** 分类说明：用户写给整理 AI 看的几句话，说清什么样的项目放这里；没写是空字符串 */
  note: string;
}

export interface CategorySuggestion {
  id: number;
  name: string;
}

export interface CollectionDraft {
  id: string;
  repository: RepositorySnapshot;
  organization: Organization | null;
}

/** 用户手改过收藏里的哪几项：批量重新整理时这几项不动。只记在收藏上，AI 整理出来的结果里没有 */
export interface HandEdited {
  oneLine?: true;
  tags?: true;
}

type CollectedOrganization = Organization & { handEdited?: HandEdited };

export interface Collection {
  id: number;
  repository: Omit<RepositorySnapshot, "readme">;
  organization: CollectedOrganization;
  category: Category;
  status: "active" | "archived";
  /** 这条收藏是从 Stars 同步来的，还是手动粘链接加的 */
  source: "stars" | "manual";
  collectedAt: string;
  /**
   * 点星时间：在 GitHub 上点星的时间，同步星标时顺带取。贴链接、「我也收藏」进来的
   * 没有（null），要按时间排时用收藏时间顶上。取消星标被归档后保留原来的值。
   */
  starredAt: string | null;
}

export const maxCollectionOneLineLength = 40;
export const maxUsageTagLength = 12;
export const maxTechTagLength = 20;

type CollectionDetails = Pick<
  Organization,
  "oneLine" | "usageTags" | "techTags"
>;

export interface CollectionSearch {
  query?: string;
  categoryId?: string;
  language?: string;
  usageTags?: string[];
  techTags?: string[];
  /** starred：按点星时间从新到旧，没有点星时间的按收藏时间算 */
  sort: "recent" | "starred" | "stars" | "name";
  status?: "active" | "archived";
}

export interface User {
  id: string;
  githubId: number | null;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  isOwner: boolean;
  sharesCollections: boolean;
}

export interface RelatedCollection {
  collection: Collection;
  score: number;
  /** 为什么推荐它：命中的分类、标签或语言，直接显示给人看。 */
  reasons: string[];
}

export interface SharedCollection {
  owner: Pick<User, "id" | "login" | "name" | "avatarUrl">;
  collection: Collection;
}

/** 单个用户的收藏空间。只能通过 CatalogStore.forUser 拿到，拿不到就查不了任何收藏数据。 */
export interface Catalog {
  listCategories(): Category[];
  createDraft(repository: RepositorySnapshot): CollectionDraft;
  getDraft(id: string): CollectionDraft | null;
  findDraftByRepositoryId(repositoryId: number): CollectionDraft | null;
  saveDraftOrganization(
    id: string,
    organization: Organization
  ): CollectionDraft;
  cancelDraft(id: string): void;
  confirmDraft(input: {
    id: string;
    categoryId: string;
    usageTags: string[];
    techTags: string[];
    /** 不传就是手动收藏；Stars 同步的后台导入传 "stars" */
    source?: "stars" | "manual" | undefined;
    /** Stars 同步带来的点星时间；不传就不写（已有收藏保留原来的） */
    starredAt?: string | null | undefined;
  }): Collection;
  findByRepositoryId(repositoryId: number): Collection | null;
  getCollection(id: number): Collection | null;
  listCollections(): Collection[];
  searchCollections(search: CollectionSearch): Collection[];
  /** 颜色、图标哪项没指定就自动配：颜色取本人用得最少的，图标用文件夹。 */
  addCategory(
    name: string,
    parentId?: string,
    appearance?: Partial<CategoryAppearance>
  ): Category;
  setCategoryAppearance(id: string, appearance: CategoryAppearance): Category;
  /** 写分类说明，最多 200 字；清空就是没有说明 */
  setCategoryNote(id: string, note: string): Category;
  renameCategory(id: string, name: string): Category;
  moveCategory(id: string, direction: "up" | "down"): void;
  disableCategory(id: string, migrateToId?: string): void;
  /** 重新启用已停用的分类；对已启用的分类重复调用安全幂等，子分类需父分类已启用。 */
  enableCategory(id: string): Category;
  /** 真删除。里面的收藏自动移到「其他」，不会丢；下面还有子分类时拒绝。 */
  deleteCategory(id: string): void;
  /** 把一条已保存的收藏换到另一个分类。 */
  setCollectionCategory(collectionId: number, categoryId: string): Collection;
  setCollectionDetails(collectionId: number, details: CollectionDetails): void;
  recordCategorySuggestion(name: string): CategorySuggestion;
  listCategorySuggestions(): CategorySuggestion[];
  adoptCategorySuggestion(id: number): Category;
  ignoreCategorySuggestion(id: number): void;
  setCollectionStatus(id: number, status: "active" | "archived"): void;
  /** 彻底删掉一条已归档的收藏和它的整理结果；在用的不能删（先归档） */
  deleteArchivedCollection(id: number): Collection;
  /** 标签表：按自己排的顺序，带每个标签在用的收藏里贴了几个 */
  listUsageTags(): UsageTag[];
  addUsageTag(name: string, note?: string): UsageTag;
  /** 改名：贴着它的收藏（含已归档的）一起换成新名字 */
  renameUsageTag(name: string, newName: string): void;
  setUsageTagNote(name: string, note: string): void;
  /** 把几个标签并成 into：贴着它们的收藏改贴 into，其余从表里拿掉；返回改了几条收藏 */
  mergeUsageTags(names: string[], into: string): number;
  /** 从表里删掉，贴着它的收藏一起去掉；返回改了几条收藏 */
  deleteUsageTag(name: string): number;
  /** 整理时 AI 想贴、表里没有的标签记成待收；表里已经有同一个时返回 null */
  recordPendingTag(name: string, collectionId: number): PendingTag | null;
  listPendingTags(): PendingTag[];
  /** 收进表：提过它的收藏自动贴上（仍不超过 4 个） */
  adoptPendingTag(id: number, name?: string): PendingTagResult;
  /** 并入已有标签：提过它的收藏贴上那个已有的 */
  mergePendingTag(id: number, into: string): PendingTagResult;
  discardPendingTag(id: number): void;
  /**
   * 同步 Stars 用：来自 Stars 的活跃收藏里，不在当前星标列表里的自动归档，返回被归档的那些。
   * 手动收藏一概不动；重新加星也不会自动恢复——归档列表随时可以手动恢复。
   * 手动恢复过的也不动，直到它重新出现在星标列表里（那以后再取消星标照旧归档）。
   */
  archiveUnstarred(starredRepositoryIds: number[]): Collection[];
  /**
   * 拿到完整的星标列表后，把点星时间写进对得上的收藏（不论来源和是否归档），
   * 返回改了几条；别的数据都不动。写过一次就算这个人的老收藏补齐过了。
   */
  recordStarredTimes(
    starred: Array<{ id: number; starredAt: string | null }>
  ): number;
  /** 这个人有来自 Stars 的收藏、而且还没补过点星时间（升级前收的老收藏） */
  needsStarredTimes(): boolean;
  /** 和这条收藏最像的其他收藏，按标签重合度打分，没有相关项就返回空数组。 */
  listRelated(collectionId: number, limit?: number): RelatedCollection[];
  exportData(): {
    categories: Category[];
    collections: Collection[];
    categorySuggestions: Array<{ id: number; name: string; status: string }>;
    usageTags: UsageTag[];
    pendingTags: PendingTag[];
  };
}

export type UserResolution =
  | { status: "ok"; user: User; created: boolean }
  | { status: "registration_closed" }
  /** 部署时指定了站主账号，而站主本人还没登录过：别的账号先到也进不来 */
  | { status: "awaiting_owner" };

export interface CatalogStore {
  close(): void;
  isHealthy(): boolean;
  /**
   * 按 GitHub 身份找人；找不到时按注册开关决定是新建用户还是拒绝。
   * 全站还没有任何用户时，第一个进来的人是站主：指定了站主账号就只认这个账号，
   * 没指定就谁先到算谁的。
   */
  resolveUser(input: {
    githubId: number;
    login: string;
    name: string | null;
    avatarUrl: string | null;
  }): UserResolution;
  getUser(id: string): User | null;
  listUsers(): User[];
  setSharesCollections(userId: string, shares: boolean): void;
  isRegistrationOpen(): boolean;
  setRegistrationOpen(open: boolean): void;
  forUser(userId: string): Catalog;
  /** 这条收藏这个人能不能看：自己的都能看；别人的只有对方开了分享、而且没归档时能看。 */
  canViewCollection(viewerUserId: string, collectionId: number): boolean;
  /** 其他人公开出来的收藏，已被浏览者收藏过的仓库不再重复展示。 */
  listSharedCollections(
    viewerUserId: string,
    search?: CollectionSearch
  ): SharedCollection[];
  /** 全站每条收藏（含归档）的编号和主人，给后台补排任务用 */
  listCollectionOwners(): Array<{ collectionId: number; userId: string }>;
}

/** 兜底分类：删掉别的分类时，里面的收藏往这里放，所以它自己不能被删。 */
const fallbackCategoryId = "other";

// 每个默认分类带一套固定的颜色和图标
const initialCategories: ReadonlyArray<
  readonly [id: string, name: string, appearance: CategoryAppearance]
> = [
  ["ai-tools", "AI 与智能工具", { color: "violet", icon: "sparkles" }],
  ["development", "开发与编程", { color: "blue", icon: "code" }],
  ["design", "设计与创作", { color: "pink", icon: "palette" }],
  ["content", "内容与媒体", { color: "orange", icon: "play" }],
  ["data", "数据与分析", { color: "cyan", icon: "chart" }],
  ["automation", "自动化与效率", { color: "emerald", icon: "bolt" }],
  ["operations", "运维与部署", { color: "slate", icon: "server" }],
  ["security", "安全与隐私", { color: "red", icon: "shield" }],
  ["learning", "学习与资源", { color: "amber", icon: "book" }],
  ["skills", "SKILL", { color: "indigo", icon: "puzzle" }],
  ["prompts", "提示词", { color: "teal", icon: "chat" }],
  // 「其他」是兜底分类，删别的分类时收藏往这里放，必须留在最后
  ["other", "其他", { color: "gray", icon: "folder" }],
];

// 升级老数据时按编号认，也按名字认：老用户自己建过同名分类（如 SKILL、提示词）时也能配上
const defaultAppearanceById = new Map(
  initialCategories.map(([id, , appearance]) => [id, appearance])
);
const defaultAppearanceByName = new Map(
  initialCategories.map(([, name, appearance]) => [name, appearance])
);

const schemaSql = `
  CREATE TABLE IF NOT EXISTS app_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    github_id INTEGER UNIQUE,
    login TEXT NOT NULL,
    name TEXT,
    avatar_url TEXT,
    is_owner INTEGER NOT NULL CHECK (is_owner IN (0, 1)),
    shares_collections INTEGER NOT NULL CHECK (shares_collections IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS categories (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_id TEXT,
    position INTEGER NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    color TEXT,
    icon TEXT,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, position),
    FOREIGN KEY (user_id, parent_id) REFERENCES categories(user_id, id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS collection_drafts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    repository_json TEXT NOT NULL,
    organization_json TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS category_suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'adopted', 'ignored')),
    created_at TEXT NOT NULL,
    UNIQUE (user_id, normalized_name)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    github_repository_id INTEGER NOT NULL,
    repository_json TEXT NOT NULL,
    organization_json TEXT NOT NULL,
    category_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('stars', 'manual')),
    collected_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    starred_at TEXT,
    keep_unstarred INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, github_repository_id),
    FOREIGN KEY (user_id, category_id) REFERENCES categories(user_id, id)
  ) STRICT;

  CREATE UNIQUE INDEX IF NOT EXISTS categories_user_name_nocase
    ON categories(user_id, name COLLATE NOCASE);
`;

// v4 → v5：收藏记下自己的来源，同步 Stars 时才分得清「谁能自动归档、谁绝不能动」。
// 老库回填的依据是导入队列的历史记录：出现在导入条目里的就是来自 Stars，其余算手动。
function ensureCollectionSource(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(collections)")
    .all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "source")) return;
  database.exec(
    "ALTER TABLE collections ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('stars', 'manual'))"
  );
  const importTables = database
    .prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('import_items', 'import_tasks')"
    )
    .get() as { n: number };
  if (importTables.n < 2) return;
  const taskColumns = database
    .prepare("PRAGMA table_info(import_tasks)")
    .all() as Array<{ name: string }>;
  // 更老的导入任务表没有归属人字段——那是单用户时代，全部算站主的
  const ownerClause = taskColumns.some((column) => column.name === "user_id")
    ? `(import_tasks.user_id = collections.user_id
        OR (import_tasks.user_id IS NULL AND EXISTS (
          SELECT 1 FROM users WHERE users.id = collections.user_id AND users.is_owner = 1
        )))`
    : `EXISTS (SELECT 1 FROM users WHERE users.id = collections.user_id AND users.is_owner = 1)`;
  database.exec(`
    UPDATE collections SET source = 'stars'
     WHERE EXISTS (
       SELECT 1 FROM import_items
       JOIN import_tasks ON import_tasks.id = import_items.task_id
      WHERE import_items.repository_id = collections.github_repository_id
        AND ${ownerClause}
     )`);
}

export function openCatalog(
  databasePath: string,
  options: {
    /** 部署时指定的站主 GitHub 登录名，留空表示不指定 */
    ownerLogin?: string;
    /** 要改动老数据的升级（如换标签表）先把整个库备份到这里；不给就不备份 */
    backupDirectory?: string;
  } = {}
): CatalogStore {
  const ownerLogin = options.ownerLogin?.trim() ?? "";
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const database = new DatabaseSync(databasePath, { timeout: 5_000 });
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  migrateToMultiUser(database, ownerLogin);
  database.exec(schemaSql);
  ensureCollectionSource(database);
  ensureCategoryAppearance(database);
  ensureCategoryNote(database);
  ensureCollectionStarredAt(database);
  ensureCollectionKeepUnstarred(database);
  database.exec(usageTagSchemaSql);
  if (needsUsageTagMigration(database)) {
    if (
      options.backupDirectory &&
      databasePath !== ":memory:" &&
      hasCollections(database)
    ) {
      backupBeforeMigration(database, options.backupDirectory, "tag-table");
    }
    migrateUsageTags(database);
  }
  database
    .prepare(
      "INSERT INTO app_metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run("schema_version", catalogSchemaVersion);

  const store: CatalogStore = {
    close: () => database.close(),
    isHealthy: () => {
      try {
        return database.prepare("SELECT 1 AS ok").get()?.ok === 1;
      } catch {
        return false;
      }
    },
    resolveUser(input) {
      const existing = database
        .prepare(`${userSelect} WHERE github_id = ?`)
        .get(input.githubId);
      if (existing) {
        const user = userFromRow(existing);
        updateProfile(database, user.id, input);
        return {
          status: "ok",
          user: store.getUser(user.id) as User,
          created: false,
        };
      }
      // 单人版升级上来的站主还没绑过 GitHub 数字 ID，用登录名认领一次
      const unbound = database
        .prepare(
          `${userSelect} WHERE github_id IS NULL AND login = ? COLLATE NOCASE`
        )
        .get(input.login);
      if (unbound) {
        const user = userFromRow(unbound);
        database
          .prepare("UPDATE users SET github_id = ? WHERE id = ?")
          .run(input.githubId, user.id);
        updateProfile(database, user.id, input);
        return {
          status: "ok",
          user: store.getUser(user.id) as User,
          created: false,
        };
      }
      // 指定了站主账号的新站点：站主本人登录前谁也进不来，免得先到的陌生人成了站主。
      // 只看“全站还没有用户”这一刻，已经有站主的站点不走这里。
      if (ownerLogin && countUsers(database) === 0) {
        if (
          input.login.toLocaleLowerCase("en-US") !==
          ownerLogin.toLocaleLowerCase("en-US")
        ) {
          return { status: "awaiting_owner" };
        }
        return {
          status: "ok",
          user: createUser(database, input, { closeRegistration: true }),
          created: true,
        };
      }
      if (!store.isRegistrationOpen()) return { status: "registration_closed" };
      return { status: "ok", user: createUser(database, input), created: true };
    },
    getUser(id) {
      const row = database.prepare(`${userSelect} WHERE id = ?`).get(id);
      return row ? userFromRow(row) : null;
    },
    listUsers: () =>
      database
        .prepare(`${userSelect} ORDER BY is_owner DESC, created_at, login`)
        .all()
        .map(userFromRow),
    setSharesCollections(userId, shares) {
      const result = database
        .prepare("UPDATE users SET shares_collections = ? WHERE id = ?")
        .run(shares ? 1 : 0, userId);
      if (result.changes !== 1) throw new Error("用户不存在");
    },
    isRegistrationOpen: () =>
      (database
        .prepare(
          "SELECT value FROM app_metadata WHERE key = 'registration_open'"
        )
        .get()?.value ?? "1") === "1",
    setRegistrationOpen(open) {
      database
        .prepare(
          "INSERT INTO app_metadata (key, value) VALUES ('registration_open', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(open ? "1" : "0");
    },
    forUser: (userId) => createUserCatalog(database, userId),
    listCollectionOwners: () =>
      (
        database
          .prepare("SELECT id, user_id FROM collections ORDER BY id")
          .all() as Array<{ id: number; user_id: string }>
      ).map((row) => ({ collectionId: row.id, userId: row.user_id })),
    canViewCollection(viewerUserId, collectionId) {
      const row = database
        .prepare(
          `SELECT collections.user_id AS owner_id, collections.status AS status,
                  users.shares_collections AS shares
           FROM collections JOIN users ON users.id = collections.user_id
           WHERE collections.id = ?`
        )
        .get(collectionId) as
        { owner_id: string; status: string; shares: number } | undefined;
      if (!row) return false;
      if (row.owner_id === viewerUserId) return true;
      return row.shares === 1 && row.status === "active";
    },
    listSharedCollections(viewerUserId, search) {
      // 仓库读取层只接受公开仓库，所以库里存下来的一定是公开仓库
      const owners = database
        .prepare(
          `${userSelect} WHERE shares_collections = 1 AND id <> ? ORDER BY login`
        )
        .all(viewerUserId)
        .map(userFromRow);
      const mine = new Set(
        database
          .prepare(
            "SELECT github_repository_id AS value FROM collections WHERE user_id = ?"
          )
          .all(viewerUserId)
          .map((row) => Number((row as { value: number }).value))
      );
      // 分类是各人自己的，别人的分类 ID 拿到这里没有意义，不参与筛选
      const { categoryId: _ignoredCategory, ...rest } = search ?? {
        sort: "recent" as const,
      };
      const scoped: CollectionSearch = { ...rest, sort: rest.sort };
      const items = owners.flatMap((owner) =>
        createUserCatalog(database, owner.id)
          .searchCollections(scoped)
          .filter((collection) => !mine.has(collectionRepositoryId(collection)))
          .map((collection) => ({
            owner: {
              id: owner.id,
              login: owner.login,
              name: owner.name,
              avatarUrl: owner.avatarUrl,
            },
            collection,
          }))
      );
      // 每个人的收藏各自排好，拼起来之后还要按同一个规则再排一次
      return sortCollections(items, (item) => item.collection, scoped);
    },
  };
  return store;
}

/** 数据库结构的版本；备份检查要它和这里一致 */
export const catalogSchemaVersion = "8";

/**
 * 改动老数据之前，把整个库原样存一份（SQLite 的 VACUUM INTO，存的是一份完整的库）。
 * 文件名和每天的自动备份不同，不会被按天清理，也不算「最新的自动备份」。
 */
function backupBeforeMigration(
  database: DatabaseSync,
  directory: string,
  reason: string
): void {
  mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  const target = path.join(
    directory,
    `hotgithub-before-${reason}-${stamp}.sqlite`
  );
  database.prepare("VACUUM INTO ?").run(target);
}

function createUserCatalog(database: DatabaseSync, userId: string): Catalog {
  const catalog: Catalog = {
    listCategories: () =>
      database
        .prepare(
          `SELECT id, name, parent_id, position, enabled, color, icon, note FROM categories
            WHERE user_id = ? ORDER BY position, name`
        )
        .all(userId)
        .map(categoryFromRow),
    createDraft(repository) {
      const id = randomUUID();
      database
        .prepare(
          "INSERT INTO collection_drafts (id, user_id, repository_json, organization_json, created_at) VALUES (?, ?, ?, NULL, ?)"
        )
        .run(id, userId, JSON.stringify(repository), new Date().toISOString());
      return { id, repository, organization: null };
    },
    getDraft(id) {
      const row = database
        .prepare(
          "SELECT id, repository_json, organization_json FROM collection_drafts WHERE id = ? AND user_id = ?"
        )
        .get(id, userId) as DraftRow | undefined;
      return row ? draftFromRow(row) : null;
    },
    findDraftByRepositoryId(repositoryId) {
      const row = database
        .prepare(
          `SELECT id, repository_json, organization_json
             FROM collection_drafts
            WHERE user_id = ? AND json_extract(repository_json, '$.id') = ?
            ORDER BY created_at DESC
            LIMIT 1`
        )
        .get(userId, repositoryId) as DraftRow | undefined;
      return row ? draftFromRow(row) : null;
    },
    saveDraftOrganization(id, organization) {
      const result = database
        .prepare(
          "UPDATE collection_drafts SET organization_json = ? WHERE id = ? AND user_id = ?"
        )
        .run(JSON.stringify(organization), id, userId);
      if (result.changes !== 1) throw new Error("收藏预览不存在或已失效");
      const draft = catalog.getDraft(id);
      if (!draft) throw new Error("收藏预览不存在或已失效");
      return draft;
    },
    cancelDraft(id) {
      database
        .prepare("DELETE FROM collection_drafts WHERE id = ? AND user_id = ?")
        .run(id, userId);
    },
    confirmDraft(input) {
      const draft = catalog.getDraft(input.id);
      if (!draft?.organization) throw new Error("收藏预览不存在或尚未整理");
      const category = getEnabledCategory(database, userId, input.categoryId);
      if (!category) throw new Error("所选分类不存在或已停用");
      // 别人那份整理结果（「我也收藏」）里可能带着他的手改记号，那不是我改的
      const { handEdited: _theirs, ...drafted } =
        draft.organization as CollectedOrganization;
      const tags = collectionTags(input, drafted);
      const organization: CollectedOrganization = {
        ...drafted,
        categoryId: category.id,
        ...tags,
        // 确认前在预览里改过标签，也算手改
        ...(sameCollectionTags(tags, collectionTags(drafted, drafted))
          ? {}
          : { handEdited: { tags: true } }),
      };
      const { readme: _discardedReadme, ...repository } = draft.repository;
      const timestamp = new Date().toISOString();

      database.exec("BEGIN IMMEDIATE");
      try {
        const insert = database
          .prepare(
            `INSERT INTO collections (
              user_id, github_repository_id, repository_json, organization_json,
              category_id, status, source, collected_at, updated_at, starred_at
            ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
            ON CONFLICT(user_id, github_repository_id) DO UPDATE SET
              repository_json = excluded.repository_json,
              organization_json = excluded.organization_json,
              category_id = excluded.category_id,
              status = 'active',
              source = excluded.source,
              updated_at = excluded.updated_at,
              starred_at = COALESCE(excluded.starred_at, collections.starred_at)`
          )
          .run(
            userId,
            draft.repository.id,
            JSON.stringify(repository),
            JSON.stringify(organization),
            category.id,
            input.source ?? "manual",
            timestamp,
            timestamp,
            input.starredAt ?? null
          );
        database
          .prepare("DELETE FROM collection_drafts WHERE id = ? AND user_id = ?")
          .run(input.id, userId);
        if (
          organization.categoryId === "other" &&
          organization.newCategorySuggestion
        ) {
          insertCategorySuggestion(
            database,
            userId,
            organization.newCategorySuggestion,
            timestamp
          );
        }
        database.exec("COMMIT");
        const collection = catalog.findByRepositoryId(draft.repository.id);
        if (!collection || (insert.changes !== 1 && !collection)) {
          throw new Error("收藏保存失败");
        }
        return collection;
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    findByRepositoryId(repositoryId) {
      const row = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.github_repository_id = ?`
        )
        .get(userId, repositoryId) as CollectionRow | undefined;
      return row ? collectionFromRow(row) : null;
    },
    getCollection(id) {
      const row = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.id = ?`
        )
        .get(userId, id) as CollectionRow | undefined;
      return row ? collectionFromRow(row) : null;
    },
    listCollections() {
      return catalog.searchCollections({ sort: "recent" });
    },
    searchCollections(search) {
      const status = search.status ?? "active";
      const collections = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.status = ?`
        )
        .all(userId, status)
        .map((row) => collectionFromRow(row as unknown as CollectionRow));
      const query = normalizeSearchValue(search.query ?? "");
      const usageTags = (search.usageTags ?? []).map(normalizeSearchValue);
      const techTags = (search.techTags ?? []).map(normalizeSearchValue);
      const selectedCategoryIds = search.categoryId
        ? new Set(
            catalog
              .listCategories()
              .filter(
                (category) =>
                  category.id === search.categoryId ||
                  category.parentId === search.categoryId
              )
              .map((category) => category.id)
          )
        : null;
      const filtered = collections.filter((collection) => {
        if (
          selectedCategoryIds &&
          !selectedCategoryIds.has(collection.category.id)
        ) {
          return false;
        }
        if (
          search.language &&
          normalizeSearchValue(collection.repository.primaryLanguage ?? "") !==
            normalizeSearchValue(search.language)
        ) {
          return false;
        }
        const collectionUsageTags =
          collection.organization.usageTags.map(normalizeSearchValue);
        if (!usageTags.every((tag) => collectionUsageTags.includes(tag))) {
          return false;
        }
        const collectionTechTags =
          collection.organization.techTags.map(normalizeSearchValue);
        if (!techTags.every((tag) => collectionTechTags.includes(tag))) {
          return false;
        }
        return !query || matchTier(collection, query) !== null;
      });
      return sortCollections(filtered, (collection) => collection, search);
    },
    addCategory(name, parentId, appearance) {
      const normalizedName = normalizeCategoryName(name);
      ensureCategoryNameAvailable(database, userId, normalizedName);
      if (parentId) {
        const parent = getEnabledCategory(database, userId, parentId);
        if (!parent) throw new Error("上级分类不存在或已停用");
        if (parent.parentId) throw new Error("分类最多只能有两级");
      }
      const chosen = validAppearance({
        ...automaticAppearance(database, userId),
        ...appearance,
      });
      const id = `category-${randomUUID()}`;
      database
        .prepare(
          "INSERT INTO categories (user_id, id, name, parent_id, position, enabled, color, icon) VALUES (?, ?, ?, ?, ?, 1, ?, ?)"
        )
        .run(
          userId,
          id,
          normalizedName,
          parentId ?? null,
          nextPosition(database, userId),
          chosen.color,
          chosen.icon
        );
      return getCategory(database, userId, id) as Category;
    },
    setCategoryAppearance(id, appearance) {
      const chosen = validAppearance(appearance);
      const result = database
        .prepare(
          "UPDATE categories SET color = ?, icon = ? WHERE id = ? AND user_id = ?"
        )
        .run(chosen.color, chosen.icon, id, userId);
      if (result.changes !== 1) throw new Error("分类不存在");
      return getCategory(database, userId, id) as Category;
    },
    setCategoryNote(id, note) {
      const trimmed = note.trim();
      if (trimmed.length > maxCategoryNoteLength) {
        throw new Error(`分类说明最多 ${maxCategoryNoteLength} 字`);
      }
      const result = database
        .prepare("UPDATE categories SET note = ? WHERE id = ? AND user_id = ?")
        .run(trimmed, id, userId);
      if (result.changes !== 1) throw new Error("分类不存在");
      return getCategory(database, userId, id) as Category;
    },
    renameCategory(id, name) {
      const normalizedName = normalizeCategoryName(name);
      ensureCategoryNameAvailable(database, userId, normalizedName, id);
      const result = database
        .prepare("UPDATE categories SET name = ? WHERE id = ? AND user_id = ?")
        .run(normalizedName, id, userId);
      if (result.changes !== 1) throw new Error("分类不存在");
      return getCategory(database, userId, id) as Category;
    },
    moveCategory(id, direction) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      const operator = direction === "up" ? "<" : ">";
      const ordering = direction === "up" ? "DESC" : "ASC";
      const neighbor = database
        .prepare(
          `SELECT id, name, parent_id, position, enabled, color, icon, note
             FROM categories
            WHERE user_id = ? AND parent_id IS ? AND position ${operator} ?
            ORDER BY position ${ordering}
            LIMIT 1`
        )
        .get(userId, category.parentId, category.position) as unknown;
      if (!neighbor) return;
      const other = categoryFromRow(neighbor);
      database.exec("BEGIN IMMEDIATE");
      try {
        const setPosition = database.prepare(
          "UPDATE categories SET position = ? WHERE id = ? AND user_id = ?"
        );
        setPosition.run(-1, category.id, userId);
        setPosition.run(category.position, other.id, userId);
        setPosition.run(other.position, category.id, userId);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    disableCategory(id, migrateToId) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      if (!category.enabled) return;
      const enabledChildren = Number(
        database
          .prepare(
            "SELECT COUNT(*) AS value FROM categories WHERE user_id = ? AND parent_id = ? AND enabled = 1"
          )
          .get(userId, id)?.value ?? 0
      );
      if (enabledChildren > 0) {
        throw new Error("请先停用或迁移这个分类下的子分类");
      }
      const references = Number(
        database
          .prepare(
            "SELECT COUNT(*) AS value FROM collections WHERE user_id = ? AND category_id = ?"
          )
          .get(userId, id)?.value ?? 0
      );
      if (references > 0 && !migrateToId) {
        throw new Error("该分类正在使用，请先选择迁移目标");
      }
      if (migrateToId === id) throw new Error("迁移目标不能是当前分类");
      if (migrateToId && !getEnabledCategory(database, userId, migrateToId)) {
        throw new Error("迁移目标不存在或已停用");
      }
      database.exec("BEGIN IMMEDIATE");
      try {
        if (references > 0 && migrateToId) {
          database
            .prepare(
              "UPDATE collections SET category_id = ?, updated_at = ? WHERE user_id = ? AND category_id = ?"
            )
            .run(migrateToId, new Date().toISOString(), userId, id);
        }
        database
          .prepare(
            "UPDATE categories SET enabled = 0 WHERE id = ? AND user_id = ?"
          )
          .run(id, userId);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    enableCategory(id) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      if (category.enabled) return category;
      if (category.parentId) {
        const parent = getEnabledCategory(database, userId, category.parentId);
        if (!parent) {
          throw new Error("请先启用父分类");
        }
      }
      database
        .prepare(
          "UPDATE categories SET enabled = 1 WHERE id = ? AND user_id = ?"
        )
        .run(id, userId);
      return getCategory(database, userId, id) as Category;
    },
    deleteCategory(id) {
      const category = getCategory(database, userId, id);
      if (!category) throw new Error("分类不存在");
      if (id === fallbackCategoryId) {
        throw new Error(
          "「其他」是兜底分类，删别的分类时收藏要往这里放，所以它不能删除"
        );
      }
      const children = Number(
        database
          .prepare(
            "SELECT COUNT(*) AS value FROM categories WHERE user_id = ? AND parent_id = ?"
          )
          .get(userId, id)?.value ?? 0
      );
      if (children > 0) {
        throw new Error("这个分类下面还有子分类，请先删除或移走子分类");
      }
      const fallback = getEnabledCategory(database, userId, fallbackCategoryId);
      if (!fallback) {
        throw new Error(
          "「其他」分类已停用，无处安放这些收藏；请先在设置页重新启用它"
        );
      }
      // 先把收藏挪走再删分类：收藏一条都不能丢
      database.exec("BEGIN IMMEDIATE");
      try {
        database
          .prepare(
            "UPDATE collections SET category_id = ?, updated_at = ? WHERE user_id = ? AND category_id = ?"
          )
          .run(fallback.id, new Date().toISOString(), userId, id);
        database
          .prepare("DELETE FROM categories WHERE user_id = ? AND id = ?")
          .run(userId, id);
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    setCollectionCategory(collectionId, categoryId) {
      const category = getEnabledCategory(database, userId, categoryId);
      if (!category) throw new Error("目标分类不存在或已停用");
      const result = database
        .prepare(
          "UPDATE collections SET category_id = ?, updated_at = ? WHERE id = ? AND user_id = ?"
        )
        .run(categoryId, new Date().toISOString(), collectionId, userId);
      if (result.changes !== 1) throw new Error("收藏不存在");
      return catalog.getCollection(collectionId) as Collection;
    },
    setCollectionDetails(collectionId, details) {
      const collection = catalog.getCollection(collectionId);
      if (collection?.status !== "active") throw new Error("收藏不存在");
      const oneLine = details.oneLine.trim();
      if (!oneLine) throw new Error("简介不能为空");
      if (
        details.oneLine !== collection.organization.oneLine &&
        (oneLine.length > maxCollectionOneLineLength || /[\r\n]/u.test(oneLine))
      ) {
        throw new Error(
          `简介须为一行，最多 ${maxCollectionOneLineLength} 个字符`
        );
      }
      const tags = collectionTags(details, collection.organization);
      const techTags = tags.techTags;
      // 手动加的用途标签：表里有同一个就用表里的写法，没有就当场收进表（自己加的不走待收）
      const usageTags = canonicalUsageTags(database, userId, tags.usageTags);
      // 记下手改过哪几项（只记真的改了的），批量重新整理时跳过
      const previous = collection.organization;
      const handEdited: HandEdited = { ...previous.handEdited };
      if (oneLine !== previous.oneLine) handEdited.oneLine = true;
      if (!sameCollectionTags({ usageTags, techTags }, previous)) {
        handEdited.tags = true;
      }
      const organization: CollectedOrganization = {
        ...previous,
        oneLine,
        usageTags,
        techTags,
        ...(Object.keys(handEdited).length > 0 ? { handEdited } : {}),
      };
      const result = database
        .prepare(
          `UPDATE collections SET organization_json = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'active'`
        )
        .run(
          JSON.stringify(organization),
          new Date().toISOString(),
          collectionId,
          userId
        );
      if (result.changes !== 1) throw new Error("收藏不存在");
    },
    recordCategorySuggestion(name) {
      return insertCategorySuggestion(
        database,
        userId,
        name,
        new Date().toISOString()
      );
    },
    listCategorySuggestions: () =>
      database
        .prepare(
          "SELECT id, name FROM category_suggestions WHERE user_id = ? AND status = 'pending' ORDER BY created_at, id"
        )
        .all(userId)
        .map((row) => row as unknown as CategorySuggestion),
    adoptCategorySuggestion(id) {
      const suggestion = getPendingSuggestion(database, userId, id);
      if (!suggestion) throw new Error("分类建议不存在或已处理");
      database.exec("BEGIN IMMEDIATE");
      try {
        const normalizedName = normalizeCategoryName(suggestion.name);
        ensureCategoryNameAvailable(database, userId, normalizedName);
        const categoryId = `category-${randomUUID()}`;
        const appearance = automaticAppearance(database, userId);
        database
          .prepare(
            "INSERT INTO categories (user_id, id, name, parent_id, position, enabled, color, icon) VALUES (?, ?, ?, NULL, ?, 1, ?, ?)"
          )
          .run(
            userId,
            categoryId,
            normalizedName,
            nextPosition(database, userId),
            appearance.color,
            appearance.icon
          );
        database
          .prepare(
            "UPDATE category_suggestions SET status = 'adopted' WHERE id = ? AND user_id = ?"
          )
          .run(id, userId);
        database.exec("COMMIT");
        return getCategory(database, userId, categoryId) as Category;
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
    },
    ignoreCategorySuggestion(id) {
      const result = database
        .prepare(
          "UPDATE category_suggestions SET status = 'ignored' WHERE id = ? AND user_id = ? AND status = 'pending'"
        )
        .run(id, userId);
      if (result.changes !== 1) throw new Error("分类建议不存在或已处理");
    },
    deleteArchivedCollection(id) {
      const collection = catalog.getCollection(id);
      if (!collection) throw new Error("收藏不存在");
      if (collection.status !== "archived") {
        throw new Error("只能删除已归档的收藏，先归档再删");
      }
      database
        .prepare(
          "DELETE FROM collections WHERE id = ? AND user_id = ? AND status = 'archived'"
        )
        .run(id, userId);
      // 只有它提过的待收标签，没人提了就不再列着
      database
        .prepare(
          `DELETE FROM pending_tags WHERE user_id = ? AND NOT EXISTS (
             SELECT 1 FROM pending_tag_collections WHERE pending_tag_id = pending_tags.id)`
        )
        .run(userId);
      return collection;
    },
    listUsageTags: () => listUsageTags(database, userId),
    addUsageTag: (name, note = "") =>
      addUsageTag(database, userId, name, note, maxUsageTagLength),
    renameUsageTag: (name, newName) =>
      renameUsageTag(database, userId, name, newName, maxUsageTagLength),
    setUsageTagNote: (name, note) =>
      setUsageTagNote(database, userId, name, note),
    mergeUsageTags: (names, into) =>
      mergeUsageTags(database, userId, names, into),
    deleteUsageTag: (name) => deleteUsageTag(database, userId, name),
    recordPendingTag: (name, collectionId) =>
      recordPendingTag(database, userId, name, collectionId, maxUsageTagLength),
    listPendingTags: () => listPendingTags(database, userId),
    adoptPendingTag: (id, name) =>
      adoptPendingTag(database, userId, id, name, maxUsageTagLength),
    mergePendingTag: (id, into) => mergePendingTag(database, userId, id, into),
    discardPendingTag: (id) => discardPendingTag(database, userId, id),
    setCollectionStatus(id, status) {
      const result = database
        .prepare(
          // 右边读到的都是改之前的值：只有「归档 → 在用」这一下记为恢复过
          `UPDATE collections
              SET keep_unstarred = CASE WHEN ?1 = 'active' AND status = 'archived' THEN 1 ELSE keep_unstarred END,
                  status = ?1, updated_at = ?2
            WHERE id = ?3 AND user_id = ?4`
        )
        .run(status, new Date().toISOString(), id, userId);
      if (result.changes !== 1) throw new Error("收藏不存在");
    },
    archiveUnstarred(starredRepositoryIds) {
      const starred = new Set(starredRepositoryIds);
      // 又点上星了：当初「恢复」留下的那一笔到此为止
      database
        .prepare(
          `UPDATE collections SET keep_unstarred = 0
            WHERE user_id = ? AND keep_unstarred = 1
              AND github_repository_id IN (SELECT value FROM json_each(?))`
        )
        .run(userId, JSON.stringify(starredRepositoryIds));
      const rows = database
        .prepare(
          `${collectionSelect} WHERE collections.user_id = ? AND collections.status = 'active' AND collections.source = 'stars' AND collections.keep_unstarred = 0 ORDER BY collections.id`
        )
        .all(userId) as unknown as CollectionRow[];
      const unstarred = rows
        .map(collectionFromRow)
        .filter((collection) => !starred.has(collection.repository.id));
      if (!unstarred.length) return [];
      const timestamp = new Date().toISOString();
      const update = database.prepare(
        "UPDATE collections SET status = 'archived', updated_at = ? WHERE id = ? AND user_id = ?"
      );
      database.exec("BEGIN IMMEDIATE");
      try {
        for (const collection of unstarred) {
          update.run(timestamp, collection.id, userId);
        }
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
      return unstarred.map((collection) => ({
        ...collection,
        status: "archived" as const,
      }));
    },
    recordStarredTimes(starred) {
      const update = database.prepare(
        `UPDATE collections SET starred_at = ?
          WHERE user_id = ? AND github_repository_id = ?
            AND starred_at IS NOT ?`
      );
      let changed = 0;
      database.exec("BEGIN IMMEDIATE");
      try {
        for (const item of starred) {
          if (!item.starredAt) continue;
          changed += Number(
            update.run(item.starredAt, userId, item.id, item.starredAt).changes
          );
        }
        database
          .prepare(
            "INSERT INTO app_metadata (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
          )
          .run(starredTimesRecordedKey(userId));
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw error;
      }
      return changed;
    },
    needsStarredTimes() {
      const recorded = database
        .prepare("SELECT 1 AS ok FROM app_metadata WHERE key = ?")
        .get(starredTimesRecordedKey(userId));
      if (recorded) return false;
      return Boolean(
        database
          .prepare(
            "SELECT 1 AS ok FROM collections WHERE user_id = ? AND source = 'stars' AND starred_at IS NULL LIMIT 1"
          )
          .get(userId)
      );
    },
    listRelated(collectionId, limit = 4) {
      const target = catalog.getCollection(collectionId);
      if (!target) return [];
      return catalog
        .searchCollections({ sort: "recent" })
        .filter((candidate) => candidate.id !== target.id)
        .map((candidate) => scoreRelated(target, candidate))
        .filter((item) => item.score > 0)
        .sort(
          (left, right) =>
            right.score - left.score ||
            right.collection.repository.stars - left.collection.repository.stars
        )
        .slice(0, limit);
    },
    exportData() {
      return {
        categories: catalog.listCategories(),
        collections: [
          ...catalog.searchCollections({ status: "active", sort: "recent" }),
          ...catalog.searchCollections({ status: "archived", sort: "recent" }),
        ],
        categorySuggestions: database
          .prepare(
            "SELECT id, name, status FROM category_suggestions WHERE user_id = ? ORDER BY id"
          )
          .all(userId)
          .map(
            (row) =>
              row as unknown as { id: number; name: string; status: string }
          ),
        usageTags: listUsageTags(database, userId),
        pendingTags: listPendingTags(database, userId),
      };
    },
  };
  return catalog;
}

/**
 * 单人版的四张表没有 user_id，唯一约束也是全站范围的（同一个仓库全站只能收藏一次）。
 * SQLite 改不了约束，只能建新表把数据搬过去，全部现有数据归到站主名下。
 */
function migrateToMultiUser(database: DatabaseSync, ownerLogin: string): void {
  const hasCategories = database
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'categories'"
    )
    .get();
  if (!hasCategories) return;
  const columns = database
    .prepare("PRAGMA table_info(categories)")
    .all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "user_id")) return;
  // 没有登录名就没法把旧数据归给谁，也没法让站主日后凭登录名认领，宁可不启动
  if (!ownerLogin) {
    throw new Error(
      "检测到旧版单人库：请先配置 GITHUB_ALLOWED_LOGIN（站主的 GitHub 用户名）再启动，原有收藏才能归到站主名下"
    );
  }

  const ownerId = randomUUID();
  const timestamp = new Date().toISOString();
  database.exec("PRAGMA foreign_keys = OFF");
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
      DROP INDEX IF EXISTS categories_name_nocase;
      ALTER TABLE categories RENAME TO categories_single_user;
      ALTER TABLE collections RENAME TO collections_single_user;
      ALTER TABLE collection_drafts RENAME TO collection_drafts_single_user;
      ALTER TABLE category_suggestions RENAME TO category_suggestions_single_user;
    `);
    database.exec(schemaSql);
    database
      .prepare(
        `INSERT INTO users (id, github_id, login, name, avatar_url, is_owner, shares_collections, created_at)
         VALUES (?, NULL, ?, NULL, NULL, 1, 1, ?)`
      )
      .run(ownerId, ownerLogin, timestamp);
    database.exec(`
      INSERT INTO categories (user_id, id, name, parent_id, position, enabled)
        SELECT '${ownerId}', id, name, parent_id, position, enabled FROM categories_single_user;
      INSERT INTO collections (id, user_id, github_repository_id, repository_json,
                               organization_json, category_id, status, collected_at, updated_at)
        SELECT id, '${ownerId}', github_repository_id, repository_json,
               organization_json, category_id, status, collected_at, updated_at
          FROM collections_single_user;
      INSERT INTO collection_drafts (id, user_id, repository_json, organization_json, created_at)
        SELECT id, '${ownerId}', repository_json, organization_json, created_at
          FROM collection_drafts_single_user;
      INSERT INTO category_suggestions (id, user_id, name, normalized_name, status, created_at)
        SELECT id, '${ownerId}', name, normalized_name, status, created_at
          FROM category_suggestions_single_user;
      DROP TABLE collections_single_user;
      DROP TABLE collection_drafts_single_user;
      DROP TABLE category_suggestions_single_user;
      DROP TABLE categories_single_user;
    `);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  } finally {
    database.exec("PRAGMA foreign_keys = ON");
  }
}

function countUsers(database: DatabaseSync): number {
  return Number(
    database.prepare("SELECT COUNT(*) AS value FROM users").get()?.value ?? 0
  );
}

function createUser(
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

function updateProfile(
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

function validAppearance(appearance: CategoryAppearance): CategoryAppearance {
  if (!categoryColors.includes(appearance.color)) {
    throw new Error("颜色不在色板里");
  }
  if (!categoryIcons.includes(appearance.icon)) {
    throw new Error("图标不在图标集里");
  }
  return { color: appearance.color, icon: appearance.icon };
}

/** 自动配色：本人分类里用得最少的颜色，同样少时按色板顺序；图标用文件夹。 */
function automaticAppearance(
  database: DatabaseSync,
  userId: string
): CategoryAppearance {
  const used = new Map<string, number>();
  for (const row of database
    .prepare(
      "SELECT color, COUNT(*) AS n FROM categories WHERE user_id = ? AND color IS NOT NULL GROUP BY color"
    )
    .all(userId) as Array<{ color: string; n: number }>) {
    used.set(row.color, Number(row.n));
  }
  const color = [...categoryColors].sort(
    (left, right) => (used.get(left) ?? 0) - (used.get(right) ?? 0)
  )[0] as CategoryColor;
  return { color, icon: "folder" };
}

const maxCategoryNoteLength = 200;

// 分类加上「分类说明」，老分类补成空的
// v6 → v7：收藏记下点星时间。老收藏先空着，等拿到这个人的星标列表再补（recordStarredTimes）
function ensureCollectionStarredAt(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(collections)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "starred_at")) {
    database.exec("ALTER TABLE collections ADD COLUMN starred_at TEXT");
  }
}

// 从「已归档」里恢复过的记一笔，自动归档绕开它。只加列不升版本号：旧版不看这一列
function ensureCollectionKeepUnstarred(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(collections)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "keep_unstarred")) {
    database.exec(
      "ALTER TABLE collections ADD COLUMN keep_unstarred INTEGER NOT NULL DEFAULT 0"
    );
  }
}

// 记在 app_metadata 里：这个人的点星时间已经按完整星标列表补过一次
const starredTimesRecordedKey = (userId: string) =>
  `starred_times_recorded:${userId}`;

function ensureCategoryNote(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(categories)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "note")) {
    database.exec(
      "ALTER TABLE categories ADD COLUMN note TEXT NOT NULL DEFAULT ''"
    );
  }
}

// v5 → v6：分类加上颜色和图标。老数据按编号或名字配默认搭配，其余自动配色
function ensureCategoryAppearance(database: DatabaseSync): void {
  const columns = database
    .prepare("PRAGMA table_info(categories)")
    .all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "color")) {
    database.exec("ALTER TABLE categories ADD COLUMN color TEXT");
  }
  if (!columns.some((column) => column.name === "icon")) {
    database.exec("ALTER TABLE categories ADD COLUMN icon TEXT");
  }
  const missing = database
    .prepare(
      "SELECT user_id, id, name FROM categories WHERE color IS NULL OR icon IS NULL ORDER BY user_id, position"
    )
    .all() as Array<{ user_id: string; id: string; name: string }>;
  const update = database.prepare(
    "UPDATE categories SET color = ?, icon = ? WHERE user_id = ? AND id = ?"
  );
  for (const row of missing) {
    const appearance =
      defaultAppearanceById.get(row.id) ??
      defaultAppearanceByName.get(row.name) ??
      automaticAppearance(database, row.user_id);
    update.run(appearance.color, appearance.icon, row.user_id, row.id);
  }
}

function nextPosition(database: DatabaseSync, userId: string): number {
  return Number(
    database
      .prepare(
        "SELECT COALESCE(MAX(position), -1) + 1 AS value FROM categories WHERE user_id = ?"
      )
      .get(userId)?.value ?? 0
  );
}

const userSelect = `
  SELECT id, github_id, login, name, avatar_url, is_owner, shares_collections, created_at
    FROM users`;

const collectionSelect = `
  SELECT collections.id, collections.repository_json,
         collections.organization_json, collections.status,
         collections.source,
         collections.collected_at, collections.starred_at,
         categories.id AS category_id,
         categories.name AS category_name,
         categories.parent_id AS category_parent_id,
         categories.position AS category_position,
         categories.enabled AS category_enabled,
         categories.color AS category_color,
         categories.icon AS category_icon,
         categories.note AS category_note
    FROM collections
    JOIN categories ON categories.id = collections.category_id
                   AND categories.user_id = collections.user_id`;

interface DraftRow {
  id: string;
  repository_json: string;
  organization_json: string | null;
}

interface CollectionRow {
  id: number;
  repository_json: string;
  organization_json: string;
  status: "active" | "archived";
  source: "stars" | "manual";
  collected_at: string;
  starred_at: string | null;
  category_id: string;
  category_name: string;
  category_parent_id: string | null;
  category_position: number;
  category_enabled: number;
  category_color: string;
  category_icon: string;
  category_note: string;
}

/**
 * 相关度按重合的东西加权：同分类最能说明问题，用途标签说明"拿来干什么"，
 * 技术标签和语言只是弱信号。分数本身不展示，展示的是命中了哪些点。
 */
function scoreRelated(
  target: Collection,
  candidate: Collection
): RelatedCollection {
  const reasons: string[] = [];
  let score = 0;
  // 同一个词（比如技术标签和主要语言都是 JavaScript）只算一次分、只写一次理由
  const counted = new Set<string>();
  const add = (reason: string, weight: number) => {
    const key = normalizeSearchValue(reason);
    if (counted.has(key)) return;
    counted.add(key);
    score += weight;
    reasons.push(reason);
  };
  if (candidate.category.id === target.category.id) {
    add(`同属${candidate.category.name}`, 3);
  } else if (
    candidate.category.parentId &&
    candidate.category.parentId === target.category.parentId
  ) {
    score += 1;
  }
  for (const tag of overlap(
    target.organization.usageTags,
    candidate.organization.usageTags
  )) {
    add(tag, 2);
  }
  for (const tag of overlap(
    target.organization.techTags,
    candidate.organization.techTags
  )) {
    add(tag, 1);
  }
  const language = candidate.repository.primaryLanguage;
  if (language && language === target.repository.primaryLanguage) {
    add(language, 1);
  }
  return { collection: candidate, score, reasons: reasons.slice(0, 3) };
}

function overlap(left: string[], right: string[]): string[] {
  const normalized = new Set(right.map(normalizeSearchValue));
  return left.filter((tag) => normalized.has(normalizeSearchValue(tag)));
}

/**
 * 收藏列表的唯一排序规则：有关键词时先按命中档次（见 matchTier），
 * 同一档里按所选排序，再相同就按编号定先后，保证每次结果一样。
 */
function sortCollections<T>(
  items: T[],
  collectionOf: (item: T) => Collection,
  search: CollectionSearch
): T[] {
  const query = normalizeSearchValue(search.query ?? "");
  return items
    .map((item) => {
      const collection = collectionOf(item);
      // 没有关键词时大家都算第 0 档，只按所选排序
      const tier = query ? (matchTier(collection, query) ?? 0) : 0;
      return { item, collection, tier };
    })
    .sort(
      (left, right) =>
        left.tier - right.tier ||
        compareBySort(left.collection, right.collection, search.sort)
    )
    .map(({ item }) => item);
}

function compareBySort(
  left: Collection,
  right: Collection,
  sort: CollectionSearch["sort"]
): number {
  if (sort === "stars") {
    return (
      right.repository.stars - left.repository.stars ||
      left.repository.fullName.localeCompare(right.repository.fullName) ||
      left.id - right.id
    );
  }
  if (sort === "name") {
    return (
      left.repository.fullName.localeCompare(right.repository.fullName) ||
      left.id - right.id
    );
  }
  if (sort === "starred") {
    // 没有点星时间的（贴链接、「我也收藏」进来的）用收藏时间顶上
    const time = (collection: Collection) =>
      collection.starredAt ?? collection.collectedAt;
    return time(right).localeCompare(time(left)) || right.id - left.id;
  }
  return (
    right.collectedAt.localeCompare(left.collectedAt) || right.id - left.id
  );
}

function collectionRepositoryId(collection: Collection): number {
  return collection.repository.id;
}

function userFromRow(row: unknown): User {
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

function draftFromRow(row: DraftRow): CollectionDraft {
  return {
    id: row.id,
    repository: JSON.parse(row.repository_json) as RepositorySnapshot,
    organization: row.organization_json
      ? (JSON.parse(row.organization_json) as Organization)
      : null,
  };
}

function collectionFromRow(row: CollectionRow): Collection {
  return {
    id: row.id,
    repository: JSON.parse(row.repository_json) as Omit<
      RepositorySnapshot,
      "readme"
    >,
    organization: JSON.parse(row.organization_json) as Organization,
    category: {
      id: row.category_id,
      name: row.category_name,
      parentId: row.category_parent_id,
      position: row.category_position,
      enabled: row.category_enabled === 1,
      color: row.category_color as CategoryColor,
      icon: row.category_icon as CategoryIcon,
      note: row.category_note,
    },
    status: row.status,
    source: row.source,
    collectedAt: row.collected_at,
    starredAt: row.starred_at,
  };
}

function categoryFromRow(row: unknown): Category {
  const category = row as {
    id: string;
    name: string;
    parent_id: string | null;
    position: number;
    enabled: number;
    color: string;
    icon: string;
    note: string;
  };
  return {
    id: category.id,
    name: category.name,
    parentId: category.parent_id,
    position: category.position,
    enabled: category.enabled === 1,
    color: category.color as CategoryColor,
    icon: category.icon as CategoryIcon,
    note: category.note,
  };
}

function getEnabledCategory(
  database: DatabaseSync,
  userId: string,
  categoryId: string
): Category | null {
  const row = database
    .prepare(
      "SELECT id, name, parent_id, position, enabled, color, icon, note FROM categories WHERE user_id = ? AND id = ? AND enabled = 1"
    )
    .get(userId, categoryId);
  return row ? categoryFromRow(row) : null;
}

function getCategory(
  database: DatabaseSync,
  userId: string,
  id: string
): Category | null {
  const row = database
    .prepare(
      "SELECT id, name, parent_id, position, enabled, color, icon, note FROM categories WHERE user_id = ? AND id = ?"
    )
    .get(userId, id);
  return row ? categoryFromRow(row) : null;
}

function normalizeCategoryName(name: string): string {
  const normalized = name.trim().replaceAll(/\s+/gu, " ");
  if (!normalized) throw new Error("分类名称不能为空");
  if (normalized.length > 30) throw new Error("分类名称不能超过 30 个字符");
  return normalized;
}

function ensureCategoryNameAvailable(
  database: DatabaseSync,
  userId: string,
  name: string,
  excludingId?: string
): void {
  const row = excludingId
    ? database
        .prepare(
          "SELECT id FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE AND id <> ?"
        )
        .get(userId, name, excludingId)
    : database
        .prepare(
          "SELECT id FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE"
        )
        .get(userId, name);
  if (row) throw new Error("同名分类已存在");
}

function insertCategorySuggestion(
  database: DatabaseSync,
  userId: string,
  name: string,
  createdAt: string
): CategorySuggestion {
  const normalizedName = normalizeCategoryName(name);
  const key = normalizedName.toLocaleLowerCase("zh-CN");
  database
    .prepare(
      `INSERT INTO category_suggestions (user_id, name, normalized_name, status, created_at)
       VALUES (?, ?, ?, 'pending', ?)
       ON CONFLICT(user_id, normalized_name) DO UPDATE SET
         status = CASE WHEN category_suggestions.status = 'pending' THEN 'pending' ELSE category_suggestions.status END`
    )
    .run(userId, normalizedName, key, createdAt);
  const row = database
    .prepare(
      "SELECT id, name FROM category_suggestions WHERE user_id = ? AND normalized_name = ?"
    )
    .get(userId, key);
  if (!row) throw new Error("分类建议保存失败");
  return row as unknown as CategorySuggestion;
}

function getPendingSuggestion(
  database: DatabaseSync,
  userId: string,
  id: number
): CategorySuggestion | null {
  const row = database
    .prepare(
      "SELECT id, name FROM category_suggestions WHERE id = ? AND user_id = ? AND status = 'pending'"
    )
    .get(id, userId);
  return row ? (row as unknown as CategorySuggestion) : null;
}

function collectionTags(
  tags: Pick<CollectionDetails, "usageTags" | "techTags">,
  previous: Organization
): Pick<CollectionDetails, "usageTags" | "techTags"> {
  return {
    usageTags: normalizeTags(
      tags.usageTags,
      previous.usageTags,
      "用途标签",
      maxUsageTagLength
    ),
    techTags: normalizeTags(
      tags.techTags,
      previous.techTags,
      "技术标签",
      maxTechTagLength
    ),
  };
}

/** 两份标签是不是同一套（顺序不算） */
function sameCollectionTags(
  left: Pick<CollectionDetails, "usageTags" | "techTags">,
  right: Pick<CollectionDetails, "usageTags" | "techTags">
): boolean {
  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((tag) => b.includes(tag));
  return (
    same(left.usageTags, right.usageTags) && same(left.techTags, right.techTags)
  );
}

function normalizeTags(
  tags: string[],
  previous: string[],
  label: string,
  maxLength: number
): string[] {
  const normalized = tags.map((tag) => {
    const value = tag.trim().replaceAll(/\s+/gu, " ");
    if (!value) throw new Error(`${label}不能为空`);
    // 已有标签仍可保留，即使它来自限制生效前的收藏。
    if (value.length > maxLength && !previous.includes(tag)) {
      throw new Error(`${label}最多 ${maxLength} 个字符`);
    }
    return value;
  });
  const unique = [
    ...new Map(
      normalized.map((tag) => [tag.toLocaleLowerCase("zh-CN"), tag])
    ).values(),
  ];
  if (unique.length > 4) throw new Error("每类标签最多保留 4 个");
  return unique;
}

function normalizeSearchValue(value: string): string {
  return value.trim().toLocaleLowerCase("zh-CN");
}

/**
 * 关键词命中在哪一档，没命中返回 null。越靠前越准：
 * 名字里有的最可能就是要找的，GitHub 英文原文里的 open-source 之类最泛。
 */
function matchTier(collection: Collection, query: string): number | null {
  const { repository, organization } = collection;
  const tiers = [
    [repository.name, repository.owner, repository.fullName],
    [organization.oneLine, ...organization.usageTags, ...organization.techTags],
    [
      organization.detailedSummary,
      ...organization.capabilities,
      ...organization.scenarios,
    ],
    [repository.description ?? "", ...repository.topics],
  ];
  const tier = tiers.findIndex((fields) =>
    normalizeSearchValue(fields.join("\n")).includes(query)
  );
  return tier === -1 ? null : tier;
}
