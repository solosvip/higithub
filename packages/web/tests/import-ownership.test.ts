import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { databasePath, fake, serverUrl } from "./fake-site.ts";
import {
  type SettingsTestData,
  beginLogin,
  cookiePair,
  countOccurrences,
  importPreview,
  login,
  settingsOf,
  waitForSettings,
  waitUntil,
} from "./visitor.ts";

test("朋友导入的 Stars 进的是朋友自己的收藏库", async () => {
  const ownerCookie = await login();
  const ownerBefore = await (
    await fetch(serverUrl("/"), { headers: { cookie: ownerCookie } })
  ).text();

  fake.githubLogin = "importer";
  fake.githubUserId = 88;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=importer&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );

  fake.failingImportRepository = false;
  const previewId = (await importPreview(friendCookie)).preview.id;
  const started = await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  assert.equal(started.status, 303);
  await waitForSettings(
    friendCookie,
    (settings) => settings.sync.task?.phase === "finished"
  );

  const friendLibrary = await (
    await fetch(serverUrl("/"), { headers: { cookie: friendCookie } })
  ).text();
  assert.match(friendLibrary, /new-tool/, "朋友自己的库里出现了导入的仓库");

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  const ownerAfter = await (
    await fetch(serverUrl("/"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.equal(
    countOccurrences(ownerAfter, "collection-card"),
    countOccurrences(ownerBefore, "collection-card"),
    "站主的收藏数量没有被朋友的导入改变"
  );
});

test("业务导出只含自己的导入任务，朋友的导入任务不会混进来", async () => {
  const ownerCookie = await login();

  fake.githubLogin = "exporter";
  fake.githubUserId = 99;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=exporter&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  // 只有朋友星标了这个仓库，它只会出现在朋友的导入任务里
  fake.extraStarredRepositories = [
    {
      id: 905,
      fullName: "example/friend-only-tool",
      canonicalUrl: "https://github.com/example/friend-only-tool",
    },
  ];
  const previewId = (await importPreview(friendCookie)).preview.id;
  fake.extraStarredRepositories = [];
  await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  await waitForSettings(
    friendCookie,
    (settings) => settings.sync.task?.phase === "finished"
  );

  const friendExport = await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: friendCookie },
    })
  ).text();
  assert.match(
    friendExport,
    /example\/friend-only-tool/,
    "朋友自己的导出里有这次导入"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  const ownerExport = await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.doesNotMatch(
    ownerExport,
    /friend-only-tool/,
    "站主的导出里没有朋友的导入任务"
  );
});

test("单人版留下的、没有归属人的导入任务只出现在站主的导出里", async () => {
  // 单人版的导入任务没有归属人。网页上已经造不出这种数据，只能直接写库模拟老数据
  const legacy = new DatabaseSync(databasePath);
  const timestamp = new Date().toISOString();
  legacy
    .prepare(
      "INSERT INTO import_tasks (id, user_id, status, created_at, updated_at) VALUES (?, NULL, 'completed', ?, ?)"
    )
    .run("legacy-single-user-task", timestamp, timestamp);
  legacy
    .prepare(
      `INSERT INTO import_items (
        task_id, repository_id, full_name, canonical_url, status,
        failure_stage, error_message, retry_count, updated_at
      ) VALUES (?, ?, ?, ?, 'succeeded', NULL, NULL, 0, ?)`
    )
    .run(
      "legacy-single-user-task",
      908,
      "legacy/single-user-tool",
      "https://github.com/legacy/single-user-tool",
      timestamp
    );
  legacy.close();

  const ownerCookie = await login();
  const ownerExport = await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.match(
    ownerExport,
    /legacy\/single-user-tool/,
    "站主的导出里有单人版留下的导入任务"
  );

  fake.githubLogin = "exporter";
  fake.githubUserId = 99;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=exporter-legacy&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  const friendExport = await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: friendCookie },
    })
  ).text();
  assert.doesNotMatch(
    friendExport,
    /single-user-tool/,
    "朋友的导出里没有站主的历史导入任务"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
});

test("别人的导入任务看不到，也重试不了", async () => {
  const ownerCookie = await login();

  fake.githubLogin = "victim";
  fake.githubUserId = 101;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=victim&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  // 只有朋友星标了这个仓库，而且它读取会失败，好留下一个可重试的失败条目
  fake.failingImportRepository = true;
  fake.extraStarredRepositories = [
    {
      id: 909,
      fullName: "example/victim-failing-tool",
      canonicalUrl: "https://github.com/example/victim-failing-tool",
    },
  ];
  const previewId = (await importPreview(friendCookie)).preview.id;
  fake.extraStarredRepositories = [];
  const started = await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  assert.equal(started.status, 303);
  const failedOf = (settings: SettingsTestData) =>
    settings.sync.failed.find(
      (item: { full: string }) => item.full === "example/victim-failing-tool"
    );
  const friendSettings = await waitForSettings(
    friendCookie,
    (settings) =>
      settings.sync.task?.phase === "finished" && Boolean(failedOf(settings))
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  assert.equal(
    failedOf(await settingsOf(ownerCookie)),
    undefined,
    "站主的设置页里看不到朋友的导入任务"
  );

  const friendItemId = failedOf(friendSettings).id;
  const ownerRetry = await fetch(
    serverUrl(`/imports/items/${friendItemId}/retry`),
    {
      method: "POST",
      headers: { cookie: ownerCookie },
      redirect: "manual",
    }
  );
  assert.equal(ownerRetry.status, 400, "朋友的导入项不能由别人重试");

  fake.githubLogin = "victim";
  fake.githubUserId = 101;
  assert.equal(
    failedOf(await settingsOf(friendCookie)).retries,
    0,
    "朋友那一项的重试次数没有被别人动过"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  fake.failingImportRepository = false;
});

test("没有归属人的老导入任务只有站主能看、能重试", async () => {
  // 单人版留下一个带失败导入项的老任务，网页上造不出来，直接写库模拟
  const legacy = new DatabaseSync(databasePath);
  const timestamp = new Date().toISOString();
  legacy
    .prepare(
      "INSERT INTO import_tasks (id, user_id, status, created_at, updated_at) VALUES (?, NULL, 'completed', ?, ?)"
    )
    .run("legacy-failed-task", timestamp, timestamp);
  const legacyItemId = Number(
    legacy
      .prepare(
        `INSERT INTO import_items (
          task_id, repository_id, full_name, canonical_url, status,
          failure_stage, error_message, retry_count, updated_at
        ) VALUES (?, ?, ?, ?, 'failed', 'github', '历史失败', 0, ?)`
      )
      .run(
        "legacy-failed-task",
        910,
        "legacy/single-user-failing-tool",
        "https://github.com/legacy/single-user-failing-tool",
        timestamp
      ).lastInsertRowid
  );
  legacy.close();
  const legacyOf = async (cookie: string) =>
    (await settingsOf(cookie)).sync.failed.find(
      (item: { full: string }) =>
        item.full === "legacy/single-user-failing-tool"
    );
  const retryLegacy = (cookie: string) =>
    fetch(serverUrl(`/imports/items/${legacyItemId}/retry`), {
      method: "POST",
      headers: { cookie },
      redirect: "manual",
    });
  // 先登录站主：空库里第一个注册的账号才是站主
  const ownerCookie = await login();

  fake.githubLogin = "exporter";
  fake.githubUserId = 99;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=exporter-old-task&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  assert.equal(
    await legacyOf(friendCookie),
    undefined,
    "朋友看不到站主的老导入任务"
  );
  assert.equal(
    (await retryLegacy(friendCookie)).status,
    400,
    "朋友重试不了站主的老导入项"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  assert.ok(await legacyOf(ownerCookie), "站主看得到自己的老导入任务");
  // 让重试后的那次读取照样失败，后台不会往站主收藏库里写东西
  fake.failingImportRepository = true;
  assert.equal(
    (await retryLegacy(ownerCookie)).status,
    303,
    "站主能重试自己的老导入项"
  );
  await waitUntil(
    async () => (await legacyOf(ownerCookie))?.retries === 1,
    "站主那一项重试过一次"
  );
  fake.failingImportRepository = false;
});

test("别人的导入预览不能替他开始导入", async () => {
  const ownerCookie = await login();

  fake.githubLogin = "previewer";
  fake.githubUserId = 102;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=previewer&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  const friendPreviewId = (await importPreview(friendCookie)).preview.id;

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  const ownerStart = await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: ownerCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId: friendPreviewId }),
    redirect: "manual",
  });
  assert.equal(ownerStart.status, 400, "别人的导入预览不能替他开始导入");
  assert.match(await ownerStart.text(), /导入预览不存在或已失效/);

  fake.githubLogin = "previewer";
  fake.githubUserId = 102;
  const friendExport = (await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: friendCookie },
    })
  ).json()) as { importTasks: unknown[] };
  assert.equal(
    friendExport.importTasks.length,
    0,
    "朋友那边没有凭空多出导入任务"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
});

test("没有归属人的老导入预览只有站主能开始导入，重复确认还是同一个任务", async () => {
  // 单人版留下的导入预览没有归属人，网页上造不出来，直接写库模拟
  const legacy = new DatabaseSync(databasePath);
  legacy
    .prepare(
      `INSERT INTO import_previews (
        id, user_id, repositories_json, total_count, pending_count,
        existing_count, unavailable_count, estimated_ai_calls, task_id, created_at
      ) VALUES (?, NULL, '[]', 0, 0, 0, 0, 0, NULL, ?)`
    )
    .run("legacy-preview", new Date().toISOString());
  legacy.close();
  const startLegacy = (cookie: string) =>
    fetch(serverUrl("/imports/start"), {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ previewId: "legacy-preview" }),
      redirect: "manual",
    });
  // 先登录站主：空库里第一个注册的账号才是站主
  const ownerCookie = await login();

  fake.githubLogin = "previewer";
  fake.githubUserId = 102;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=previewer-old&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  assert.equal(
    (await startLegacy(friendCookie)).status,
    400,
    "朋友开始不了站主的老导入预览"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  const runs = async () => (await settingsOf(ownerCookie)).sync.runs.length;
  const first = await startLegacy(ownerCookie);
  assert.equal(first.status, 303, "站主能开始自己的老导入预览");
  const afterFirst = await runs();
  const second = await startLegacy(ownerCookie);
  assert.equal(second.status, 303);
  assert.equal(await runs(), afterFirst, "重复点确认还是同一个导入任务");
});
