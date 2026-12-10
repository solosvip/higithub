import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import sharp from "sharp";

import { openCatalog } from "../../catalog/index.ts";
import {
  createGitHubOAuthClient,
  openAuthentication,
} from "../../auth/index.ts";
import { openCovers } from "../../covers/index.ts";
import { openImportQueue } from "../../imports/index.ts";
import { openBackupManager, verifyBackup } from "../index.ts";

test("每日备份是一致且可在隔离位置读取的 SQLite", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-backup-"));
  const databasePath = path.join(directory, "data", "hotgithub.sqlite");
  const backupDirectory = path.join(directory, "backups");
  await mkdir(path.dirname(databasePath), { recursive: true });
  const store = openCatalog(databasePath);
  const owner = store.resolveUser({
    githubId: 1,
    login: "owner",
    name: null,
    avatarUrl: null,
  });
  if (owner.status !== "ok") throw new Error("测试用户创建失败");
  const catalog = store.forUser(owner.user.id);
  const draft = catalog.createDraft({
    id: 1,
    owner: "owner",
    name: "tool",
    fullName: "owner/tool",
    canonicalUrl: "https://github.com/owner/tool",
    description: "tool",
    topics: [],
    primaryLanguage: "TypeScript",
    license: null,
    stars: 1,
    archived: false,
    updatedAt: "2026-07-21T00:00:00Z",
    readme: "# Tool",
  });
  catalog.saveDraftOrganization(draft.id, {
    oneLine: "用于整理内容的工具",
    detailedSummary: "这是一个用于整理内容的工具。",
    capabilities: ["整理内容"],
    scenarios: ["内容创作"],
    categoryId: "content",
    usageTags: ["内容创作"],
    techTags: ["TypeScript"],
    newCategorySuggestion: null,
  });
  catalog.confirmDraft({
    id: draft.id,
    categoryId: "content",
    usageTags: ["内容创作"],
    techTags: ["TypeScript"],
  });
  store.close();
  const queue = openImportQueue(databasePath);
  const preview = queue.createPreview(owner.user.id, [], new Set(), 0);
  queue.start(preview.id, { userId: owner.user.id, includeUnowned: false });
  queue.close();
  // 封面图片也存在同一个数据库里，备份要一起带上
  const covers = openCovers(databasePath);
  const cover = await covers.saveUpload(
    1,
    await sharp({
      create: { width: 1600, height: 800, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer()
  );
  covers.close();
  const authentication = openAuthentication({
    databasePath,
    allowedLogin: "owner",
    sessionSecret: "backup-test-session-secret-at-least-32-characters",
    githubOAuth: {
      authorizationUrl: () =>
        new URL("https://github.com/login/oauth/authorize"),
      exchangeCode: async () => ({ accessToken: "unused" }),
      getUser: async () => ({
        id: 1,
        login: "owner",
        name: null,
        avatarUrl: "https://avatars.githubusercontent.com/u/1",
      }),
    },
  });
  authentication.saveAiConfiguration(owner.user.id, {
    baseUrl: "https://ai.example.com/v1",
    model: "test-model",
    apiKey: "backup-test-key",
  });
  authentication.close();

  const manager = openBackupManager({
    databasePath,
    backupDirectory,
    now: () => new Date("2026-07-21T23:30:00Z"),
  });
  const result = await manager.runDailyBackup();
  assert.equal(result.ok, true);
  assert.equal(
    path.basename(result.backupPath),
    "hotgithub-2026-07-21.sqlite",
    "默认按 UTC 记备份日期，不固定在作者所在时区"
  );
  const nextDay = await openBackupManager({
    databasePath,
    backupDirectory,
    timeZone: "Etc/GMT-8",
    now: () => new Date("2026-07-21T23:30:00Z"),
  }).runDailyBackup();
  assert.equal(nextDay.ok, true);
  assert.equal(
    path.basename(nextDay.backupPath),
    "hotgithub-2026-07-22.sqlite",
    "部署者选择的时区控制备份归属日期"
  );
  assert.equal((await stat(result.backupPath)).isFile(), true);
  assert.deepEqual(verifyBackup(result.backupPath), {
    ok: true,
    integrity: "ok",
  });

  const restored = new DatabaseSync(result.backupPath, { readOnly: true });
  assert.ok(
    Number(
      restored.prepare("SELECT COUNT(*) AS value FROM categories").get()?.value
    ) >= 1
  );
  assert.equal(
    restored.prepare("SELECT COUNT(*) AS value FROM collections").get()?.value,
    1
  );
  assert.equal(
    restored.prepare("SELECT COUNT(*) AS value FROM import_tasks").get()?.value,
    1
  );
  assert.match(
    String(
      restored.prepare("SELECT organization_json FROM collections").get()
        ?.organization_json
    ),
    /内容创作/
  );
  restored.close();
  const restoredCovers = openCovers(result.backupPath);
  assert.equal(
    restoredCovers.image(1)?.version,
    cover.version,
    "从备份里能取回同一张封面"
  );
  restoredCovers.close();
  await rm(directory, { recursive: true, force: true });
});

function initializeDatabaseWithoutCovers(databasePath: string): void {
  openCatalog(databasePath).close();
  openImportQueue(databasePath).close();
  openAuthentication({
    databasePath,
    allowedLogin: "owner",
    sessionSecret: "backup-test-session-secret-at-least-32-characters",
    githubOAuth: createGitHubOAuthClient({
      clientId: "unused",
      clientSecret: "unused",
    }),
  }).close();
}

test("缺少任一封面表的备份校验失败", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const completePath = path.join(directory, "complete.sqlite");
  initializeDatabaseWithoutCovers(completePath);
  openCovers(completePath).close();
  assert.deepEqual(verifyBackup(completePath), { ok: true, integrity: "ok" });

  for (const table of ["covers", "cover_tasks", "cover_prompts"]) {
    const backupPath = path.join(directory, `${table}.sqlite`);
    await copyFile(completePath, backupPath);
    const incomplete = new DatabaseSync(backupPath);
    try {
      incomplete.exec(`DROP TABLE ${table}`);
    } finally {
      incomplete.close();
    }
    assert.deepEqual(verifyBackup(backupPath), {
      ok: false,
      integrity: `缺少业务表：${table}`,
    });
  }
});

test("旧库启动时补齐封面表，之后生成的每日备份通过校验", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = path.join(directory, "restored.sqlite");
  initializeDatabaseWithoutCovers(databasePath);
  assert.deepEqual(verifyBackup(databasePath), {
    ok: false,
    integrity: [
      "缺少业务表：covers",
      "缺少业务表：cover_tasks",
      "缺少业务表：cover_prompts",
    ].join("\n"),
  });

  openCovers(databasePath).close();
  assert.deepEqual(verifyBackup(databasePath), { ok: true, integrity: "ok" });

  const manager = openBackupManager({
    databasePath,
    backupDirectory: path.join(directory, "backups"),
  });
  const backup = await manager.runDailyBackup();
  assert.equal(backup.ok, true, backup.error ?? "每日备份失败");
  assert.deepEqual(verifyBackup(backup.backupPath), {
    ok: true,
    integrity: "ok",
  });
});

test("备份校验同时报告缺表、版本不匹配和缺少唯一索引", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const backupPath = path.join(directory, "incomplete.sqlite");
  initializeDatabaseWithoutCovers(backupPath);
  openCovers(backupPath).close();
  const database = new DatabaseSync(backupPath);
  try {
    database.exec(`
      DROP TABLE covers;
      DROP TABLE import_tasks;
      UPDATE app_metadata SET value = '5' WHERE key = 'schema_version';
      ALTER TABLE collections RENAME TO collections_before;
      CREATE TABLE collections (id INTEGER PRIMARY KEY);
    `);
  } finally {
    database.close();
  }
  assert.deepEqual(verifyBackup(backupPath), {
    ok: false,
    integrity: [
      "缺少业务表：covers",
      "缺少业务表：import_tasks",
      "schema_version 不匹配：5",
      "collections 缺少唯一索引",
    ].join("\n"),
  });
});

test("空 SQLite 报告所有缺表，跳过依赖缺表的检查", async () => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "hotgithub-invalid-backup-")
  );
  const backupPath = path.join(directory, "empty.sqlite");
  new DatabaseSync(backupPath).close();
  const result = verifyBackup(backupPath);
  assert.deepEqual(result, {
    ok: false,
    integrity: [
      "缺少业务表：app_metadata",
      "缺少业务表：ai_configuration",
      "缺少业务表：users",
      "缺少业务表：categories",
      "缺少业务表：collections",
      "缺少业务表：usage_tags",
      "缺少业务表：pending_tags",
      "缺少业务表：covers",
      "缺少业务表：cover_tasks",
      "缺少业务表：cover_prompts",
      "缺少业务表：import_tasks",
      "缺少业务表：import_items",
    ].join("\n"),
  });
  await rm(directory, { recursive: true, force: true });
});

test("元数据表无法读取版本时仍报告已发现的缺表", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const backupPath = path.join(directory, "invalid-metadata.sqlite");
  initializeDatabaseWithoutCovers(backupPath);
  const database = new DatabaseSync(backupPath);
  try {
    database.exec("ALTER TABLE app_metadata DROP COLUMN value");
  } finally {
    database.close();
  }
  assert.deepEqual(verifyBackup(backupPath), {
    ok: false,
    integrity: [
      "缺少业务表：covers",
      "缺少业务表：cover_tasks",
      "缺少业务表：cover_prompts",
      "无法读取 app_metadata 中的 schema_version",
    ].join("\n"),
  });
});

test("清理只删除超过 30 天且符合命名规则的备份", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-retention-"));
  const backupDirectory = path.join(directory, "backups");
  await mkdir(backupDirectory, { recursive: true });
  const oldBackup = path.join(backupDirectory, "hotgithub-2026-06-01.sqlite");
  const recentBackup = path.join(
    backupDirectory,
    "hotgithub-2026-07-10.sqlite"
  );
  const unrelated = path.join(backupDirectory, "keep-me.sqlite");
  await Promise.all([
    writeFile(oldBackup, "old"),
    writeFile(recentBackup, "recent"),
    writeFile(unrelated, "unrelated"),
  ]);
  const manager = openBackupManager({
    databasePath: path.join(directory, "current.sqlite"),
    backupDirectory,
    now: () => new Date("2026-07-21T03:00:00Z"),
  });

  const removed = await manager.cleanExpiredBackups();
  assert.deepEqual(removed, [oldBackup]);
  await assert.rejects(() => stat(oldBackup));
  assert.equal((await stat(recentBackup)).isFile(), true);
  assert.equal((await stat(unrelated)).isFile(), true);
  await rm(directory, { recursive: true, force: true });
});

test("无效时区在启动备份管理器时明确报错，不进入后台任务", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-timezone-"));
  try {
    const backupDirectory = path.join(directory, "backups");
    assert.throws(
      () =>
        openBackupManager({
          databasePath: path.join(directory, "unused.sqlite"),
          backupDirectory,
          timeZone: "Invalid/Timezone",
        }),
      /备份时区无效.*TZ/u
    );
    await assert.rejects(() => stat(backupDirectory), "无效配置不创建备份目录");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
