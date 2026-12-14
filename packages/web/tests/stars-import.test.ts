import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { createWebServer } from "../index.ts";
import {
  databasePath,
  defaultStarredRepositories,
  fake,
  fakeStarredAt,
  serverOptions,
  serverUrl,
} from "./fake-site.ts";
import {
  type ExportedCollection,
  collectRepository,
  ensureMainCollection,
  exportedCollections,
  homeData,
  importPreview,
  login,
  seedCollections,
  settingsOf,
  settingsPost,
  waitForSettings,
  waitUntil,
} from "./visitor.ts";

test("Stars 导入先预览，后台部分失败后可单项重试", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const callsBeforePreview = fake.organizationNumber;
  const { preview } = await importPreview(sessionCookie);

  assert.equal(
    fake.organizationNumber,
    callsBeforePreview,
    "只是看一眼，不调用 AI"
  );
  assert.equal(
    preview.existingCount + preview.pendingCount + preview.unavailableCount,
    preview.totalCount,
    "已经在的、要带回的、带不回来的加起来是全部"
  );
  assert.equal(preview.unavailableCount, 1, "带不回来的单独说");
  assert.equal(preview.estimatedAiCalls, preview.pendingCount);
  assert.deepEqual(
    preview.incoming.map((item: { full: string }) => item.full),
    ["example/new-tool", "example/failing-tool"].filter((full) =>
      preview.incoming.some((item: { full: string }) => item.full === full)
    ),
    "带回前列出要带回哪几个"
  );
  assert.ok(
    preview.incoming.some(
      (item: { full: string }) => item.full === "example/failing-tool"
    )
  );

  const started = await settingsPost(sessionCookie, "/imports/start", [
    ["previewId", preview.id],
  ]);
  assert.equal(started.status, 200);
  const failed = await waitForSettings(
    sessionCookie,
    (settings) =>
      settings.sync.task?.phase === "finished" &&
      settings.sync.failed.some(
        (item: { full: string }) => item.full === "example/failing-tool"
      )
  );
  const failedItem = failed.sync.failed.find(
    (item: { full: string }) => item.full === "example/failing-tool"
  );
  assert.equal(failedItem.stage, "github", "写明是读取 GitHub 失败");
  assert.equal(failed.sync.task.progress.failed, 1);
  assert.equal(failed.sync.runs[0].failed, 1, "带回的记录里有这一次");
  assert.match(
    failed.sync.runs[0].at,
    /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/u,
    "带时间和时区交给页面，哪一天按看的人本地时间算"
  );
  assert.equal(failed.sync.runs[0].done, failed.sync.task.progress.succeeded);

  fake.failingImportRepository = false;
  const retried = await settingsPost(
    sessionCookie,
    `/imports/items/${failedItem.id}/retry`
  );
  assert.equal(retried.status, 200);
  await waitForSettings(
    sessionCookie,
    (settings) =>
      settings.sync.task?.phase === "finished" &&
      settings.sync.failed.length === 0
  );

  const library = await fetch(serverUrl("/"), {
    headers: { cookie: sessionCookie },
  });
  const libraryHtml = await library.text();
  assert.match(libraryHtml, /new-tool/);
  assert.match(libraryHtml, /failing-tool/);
});

test("导入跑到一半可以停下，剩下的排队条目留着随时继续", async () => {
  const sessionCookie = await login();
  fake.extraStarredRepositories = [906, 907].map((id) => ({
    id,
    fullName: `example/stop-tool-${id}`,
    canonicalUrl: `https://github.com/example/stop-tool-${id}`,
  }));
  let releaseOrganizer = (): void => {};
  fake.organizerGate = new Promise<void>((resolve) => {
    releaseOrganizer = resolve;
  });
  try {
    const { preview } = await importPreview(sessionCookie);
    const started = await settingsPost(sessionCookie, "/imports/start", [
      ["previewId", preview.id],
    ]);
    assert.equal(started.status, 200);
    assert.equal(started.body.settings.sync.task.phase, "running");

    // 第一条卡在整理里，这时候按停止
    const stopped = await settingsPost(sessionCookie, "/imports/stop");
    assert.equal(stopped.status, 200);
    assert.equal(
      stopped.body.settings.sync.busy,
      true,
      "手头那个还在整理，页面要接着问进度"
    );
    releaseOrganizer();
    fake.organizerGate = null;

    const pausedAt = await waitForSettings(
      sessionCookie,
      (settings) =>
        settings.sync.task?.phase === "stopped" &&
        settings.sync.task.progress.processing === 0
    );
    assert.ok(pausedAt.sync.task.progress.waiting > 0, "剩下的排队留着");
    assert.equal(pausedAt.sync.busy, false, "停稳了就不用再问");

    const resumed = await settingsPost(sessionCookie, "/imports/resume");
    assert.equal(resumed.status, 200);
    await waitForSettings(
      sessionCookie,
      (settings) => settings.sync.task?.phase === "finished"
    );

    const libraryHtml = await (
      await fetch(serverUrl("/"), { headers: { cookie: sessionCookie } })
    ).text();
    // 停止只是暂缓，两条最终都得进收藏库，一条都不能丢
    assert.match(libraryHtml, /stop-tool-906/);
    assert.match(libraryHtml, /stop-tool-907/);
  } finally {
    fake.organizerGate = null;
    fake.extraStarredRepositories = [];
  }
});

test("带回两次都没成的只列最近一次；后来贴链接收进来了，就不再说没整理成", async () => {
  const sessionCookie = await login();
  const url = "https://github.com/example/stop-tool-908";
  fake.extraStarredRepositories = [906, 907, 908].map((id) => ({
    id,
    fullName: `example/stop-tool-${id}`,
    canonicalUrl: `https://github.com/example/stop-tool-${id}`,
  }));
  const bringFailing = async () => {
    const { preview } = await importPreview(sessionCookie);
    await settingsPost(sessionCookie, "/imports/start", [
      ["previewId", preview.id],
    ]);
    const { sync } = await waitForSettings(
      sessionCookie,
      (settings) => settings.sync.task?.phase === "finished"
    );
    return sync.failed.filter(
      (item: { full: string }) => item.full === "example/stop-tool-908"
    );
  };
  try {
    fake.organizerFailing = true;
    const first = await bringFailing();
    assert.equal(first.length, 1);
    const second = await bringFailing();
    assert.equal(second.length, 1, "同一个项目只列一次");
    assert.notEqual(second[0].id, first[0].id, "再试的是最近那一次");

    fake.organizerFailing = false;
    await collectRepository(sessionCookie, url);
    const { sync } = await settingsOf(sessionCookie);
    assert.deepEqual(sync.failed, []);
    assert.deepEqual(
      sync.runs.slice(0, 2).map((run: { failed: number }) => run.failed),
      [1, 1],
      "每次带回的记录照实留着"
    );
  } finally {
    fake.organizerFailing = false;
    fake.extraStarredRepositories = [];
  }
});

test("同步 Stars 自动归档取消星标的项目，手动收藏一根手指都不碰", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const before = await (
    await fetch(serverUrl("/"), { headers: { cookie: sessionCookie } })
  ).text();
  assert.match(before, /new-tool/, "前置条件：new-tool 已作为 Stars 导入");
  assert.match(before, /openai-node/, "前置条件：openai-node 是手动收藏");

  // 模拟在 GitHub 上取消了 new-tool 和 openai-node 的星标；
  // 此前 stop-tool 两个是 Stars 导入的，星标要保持住，否则会被一起归档
  fake.starredRepositories = fake.starredRepositories.filter(
    (repository) => repository.id !== 900 && repository.id !== 815_989_61
  );
  fake.extraStarredRepositories = [906, 907].map((id) => ({
    id,
    fullName: `example/stop-tool-${id}`,
    canonicalUrl: `https://github.com/example/stop-tool-${id}`,
  }));
  try {
    const preview = await importPreview(sessionCookie);
    assert.deepEqual(
      preview.archived,
      ["example/new-tool"],
      "说清自动归档了哪几个取消星标的"
    );

    const library = await homeData(sessionCookie);
    assert.ok(
      !library.items.some((item) => item.name === "new-tool"),
      "取消星标的 Stars 收藏应已归档"
    );
    // openai-node 也不在星标列表里，但它是手动收藏，必须原地不动
    assert.ok(library.items.some((item) => item.name === "openai-node"));

    assert.ok(
      (await settingsOf(sessionCookie)).archived.some(
        (item: { name: string }) => item.name === "new-tool"
      )
    );
  } finally {
    fake.starredRepositories = defaultStarredRepositories();
    fake.extraStarredRepositories = [];
  }
});

test("同步星标时记下点星时间：新收进来的、已经收着的都和 GitHub 上一致，数据导出里看得到", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const newIds = [960, 961];
  let collections: ExportedCollection[] = [];
  fake.extraStarredRepositories = newIds.map((id) => ({
    id,
    fullName: `example/starred-time-${id}`,
    canonicalUrl: `https://github.com/example/starred-time-${id}`,
  }));
  try {
    const previewId = (await importPreview(sessionCookie)).preview.id;
    await fetch(serverUrl("/imports/start"), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ previewId }),
      redirect: "manual",
    });
    await waitUntil(async () => {
      collections = await exportedCollections(sessionCookie);
      return newIds.every((id) =>
        collections.some((item) => item.repository.id === id)
      );
    }, "星标导入没有完成");
  } finally {
    fake.extraStarredRepositories = [];
  }
  const byId = (id: number) =>
    collections.find((item) => item.repository.id === id);
  for (const id of newIds) {
    assert.equal(byId(id)?.source, "stars");
    assert.equal(byId(id)?.starredAt, fakeStarredAt(id), `${id} 的点星时间`);
  }
  // openai-node 是早先手动贴链接收的，但它也在 GitHub 星标列表里：同步时补上真实的点星时间
  assert.equal(byId(815_989_61)?.source, "manual");
  assert.equal(byId(815_989_61)?.starredAt, fakeStarredAt(815_989_61));
});

test("老库升级后网站启动时补上点星时间：只读 GitHub 星标列表，不调用 AI，不新增、不归档收藏", async () => {
  const ownerCookie = await login();
  const [kept, gone, pasted] = seedCollections("owner", "starred-backfill", 3);
  const before = await exportedCollections(ownerCookie);
  const repositoryIdOf = (name: string | undefined) =>
    before.find((item) => item.repository.name === name)?.repository.id ?? 0;
  const keptId = repositoryIdOf(kept);
  const goneId = repositoryIdOf(gone);
  const pastedId = repositoryIdOf(pasted);
  // 退回升级前的样子：从 Stars 来、还没有点星时间，也没补过
  const raw = new DatabaseSync(databasePath);
  raw
    .prepare(
      "UPDATE collections SET source = 'stars', starred_at = NULL WHERE github_repository_id IN (?, ?)"
    )
    .run(keptId, goneId);
  raw.exec(
    "DELETE FROM app_metadata WHERE key LIKE 'starred_times_recorded:%'"
  );
  raw.close();
  // 星标列表里有 kept（Stars 来的）和 pasted（手动收的，后来也点了星）；gone 已在 GitHub 上取消
  fake.extraStarredRepositories = [kept, pasted].map((name) => ({
    id: repositoryIdOf(name),
    fullName: `example/${name}`,
    canonicalUrl: `https://github.com/example/${name}`,
  }));
  const aiCallsBefore = fake.organizationNumber;
  const upgraded = await exportedCollections(ownerCookie);

  const restarted = createWebServer(serverOptions);
  await new Promise<void>((resolve) =>
    restarted.listen(0, "127.0.0.1", resolve)
  );
  let after: ExportedCollection[] = [];
  try {
    await waitUntil(async () => {
      after = await exportedCollections(ownerCookie);
      return (
        after.find((item) => item.repository.id === keptId)?.starredAt !== null
      );
    }, "启动后没有补上点星时间");
  } finally {
    fake.extraStarredRepositories = [];
    await new Promise<void>((resolve, reject) =>
      restarted.close((error) => (error ? reject(error) : resolve()))
    );
  }
  const byId = (id: number) => after.find((item) => item.repository.id === id);
  assert.equal(byId(keptId)?.starredAt, fakeStarredAt(keptId));
  assert.equal(byId(pastedId)?.starredAt, fakeStarredAt(pastedId));
  assert.equal(byId(goneId)?.starredAt, null, "不在星标列表里的留空");
  assert.equal(byId(goneId)?.status, "active", "补点星时间不归档任何收藏");
  assert.equal(fake.organizationNumber, aiCallsBefore, "补齐过程没有调用 AI");
  // 除了点星时间，每条收藏的导出数据和升级时一模一样，也没有多出或少掉收藏
  const withoutStarredAt = (items: ExportedCollection[]) =>
    items.map(({ starredAt: _ignored, ...rest }) => rest);
  assert.deepEqual(withoutStarredAt(after), withoutStarredAt(upgraded));
});
