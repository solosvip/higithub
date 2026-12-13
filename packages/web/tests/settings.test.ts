import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  databasePath,
  fake,
  serverOptions,
  serverOrigin,
  serverUrl,
} from "./fake-site.ts";
import {
  beginLogin,
  cookiePair,
  ensureMainCollection,
  jsonHeaders,
  login,
  loginAs,
  requiredMatch,
  settingsOf,
  settingsPost,
} from "./visitor.ts";

test("AI 配置可以当场测试，报出可用与否", async () => {
  const sessionCookie = await login();
  await fetch(serverUrl("/settings/data/ai"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      baseUrl: "https://ai.example.com/v1",
      model: "测试模型",
      apiKey: "sk-test-key",
    }),
    redirect: "manual",
  });

  assert.equal(
    (await settingsOf(sessionCookie)).interfaces.chat.filled,
    true,
    "填好了才能测试"
  );

  const ok = await settingsPost(sessionCookie, "/settings/data/ai/test");
  assert.equal(ok.status, 200);
  assert.equal(ok.body.test.ok, true);
  assert.match(ok.body.test.message, /可用，这次整理用了 \d+ 秒/);

  fake.organizerFailing = true;
  try {
    const failed = await settingsPost(sessionCookie, "/settings/data/ai/test");
    assert.equal(failed.body.test.ok, false);
    assert.match(failed.body.test.message, /AI 服务暂时不可用/);
  } finally {
    fake.organizerFailing = false;
  }
});

test("后台保存加密 AI 配置，业务导出不含凭据", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const saved = await fetch(serverUrl("/settings/data/ai"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      baseUrl: "https://ai.example.com/v1/",
      model: "后台模型",
      apiKey: "private-ai-key",
    }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
  const settings = await settingsOf(sessionCookie);
  assert.equal(settings.interfaces.chat.filled, true);
  assert.equal(settings.interfaces.chat.model, "后台模型");
  assert.equal(settings.interfaces.chat.baseUrl, "https://ai.example.com/v1");
  const settingsHtml = await (
    await fetch(serverUrl("/settings"), { headers: { cookie: sessionCookie } })
  ).text();
  assert.match(settingsHtml, /后台模型/);
  assert.doesNotMatch(settingsHtml, /private-ai-key/);
  assert.doesNotMatch(settingsHtml, /test-secret-that-is-long-enough/);
  assert.doesNotMatch(settingsHtml, /token-allowed/);
  const inspection = new DatabaseSync(databasePath, { readOnly: true });
  const ciphertext = String(
    inspection
      .prepare("SELECT api_key_ciphertext FROM ai_configuration LIMIT 1")
      .get()?.api_key_ciphertext
  );
  inspection.close();
  assert.notEqual(ciphertext, "private-ai-key");
  assert.doesNotMatch(ciphertext, /private-ai-key/);

  const exported = await fetch(serverUrl("/exports/data.json"), {
    headers: { cookie: sessionCookie },
  });
  assert.equal(exported.status, 200);
  assert.match(
    exported.headers.get("content-disposition") ?? "",
    /attachment; filename="higithub-export-\d{4}-\d{2}-\d{2}\.json"/u
  );
  assert.equal(exported.headers.get("cache-control"), "no-store");
  const body = await exported.text();
  // 页面带上浏览器本地的今天，下载到的文件名就和页面上写的一样；乱填的不进文件名
  const named = async (day: string) =>
    (
      await fetch(serverUrl(`/exports/data.json?day=${day}`), {
        headers: { cookie: sessionCookie },
      })
    ).headers.get("content-disposition") ?? "";
  assert.match(await named("2026-01-02"), /higithub-export-2026-01-02\.json"/u);
  assert.match(
    await named("..%2F%22x"),
    /filename="higithub-export-\d{4}-\d{2}-\d{2}\.json"$/u
  );
  assert.match(body, /openai-node/);
  assert.match(body, /categories/);
  assert.match(body, /importTasks/);
  assert.doesNotMatch(body, /token-allowed/);
  assert.doesNotMatch(body, /sessionSecret/);
  assert.doesNotMatch(body, /private-ai-key/);
});

test("AI 配置各人一份，站主配好了朋友那边仍是未配置", async () => {
  const ownerCookie = await login();
  await fetch(serverUrl("/settings/data/ai"), {
    method: "POST",
    headers: {
      cookie: ownerCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams({
      baseUrl: "https://ai.example.com/v1",
      model: "站主的模型",
      apiKey: "owner-only-key",
    }),
    redirect: "manual",
  });

  fake.githubLogin = "friend";
  fake.githubUserId = 77;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=friend-ai&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  const friendSettings = await settingsOf(friendCookie);
  assert.equal(friendSettings.interfaces.chat.filled, false);
  assert.doesNotMatch(JSON.stringify(friendSettings), /站主的模型/);
  assert.doesNotMatch(JSON.stringify(friendSettings), /owner-only-key/);

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  assert.equal(
    (await settingsOf(ownerCookie)).interfaces.chat.model,
    "站主的模型"
  );
});

test("数据设置逐行显示备份校验失败原因，并转义原因中的 HTML", async () => {
  const cookie = await login();
  const backupPath = path.join(
    serverOptions.backupDirectory,
    "hotgithub-9999-12-31.sqlite"
  );
  const backup = new DatabaseSync(backupPath);
  try {
    backup.exec(`
      CREATE TABLE app_metadata (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO app_metadata VALUES ('schema_version', '<br>');
    `);
  } finally {
    backup.close();
  }

  try {
    const { backup } = await settingsOf(cookie);
    assert.equal(backup.state, "fail");
    assert.equal(backup.name, "hotgithub-9999-12-31.sqlite");
    assert.equal(
      backup.lines[0],
      "缺少业务表：ai_configuration",
      "一行一条原因"
    );
    assert.equal(backup.lines[1], "缺少业务表：users");
    assert.equal(backup.lines.at(-1), "schema_version 不匹配：<br>");
    // 原因原样放进页面数据，页面上当文字显示，不会被当成网页标签
    const html = await (
      await fetch(serverUrl("/settings"), { headers: { cookie } })
    ).text();
    assert.doesNotMatch(html, /不匹配：<br>/u);
  } finally {
    await rm(backupPath, { force: true });
  }
});

test("设置页：一页装下所有设置，数据嵌在页里、不带密钥；原来各页的地址跳到对应分区", async () => {
  const cookie = await loginAs("settings-page-user", 321);
  await settingsPost(cookie, "/settings/data/ai", [
    ["baseUrl", "https://ai.example.com/v1"],
    ["model", "settings-page-model"],
    ["apiKey", "settings-page-secret"],
  ]);
  const page = await fetch(serverUrl("/settings"), { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(
    html,
    /<script type="application\/json" id="settings-data">/u,
    "页面数据嵌在页里，打开就有内容"
  );
  assert.match(
    html,
    /<script type="module" src="\/assets\/[a-z0-9]+\/settings\/main\.js"/u
  );
  assert.doesNotMatch(html, /settings-page-secret/u, "密钥不进页面");
  const data = await settingsOf(cookie);
  assert.equal(data.interfaces.chat.filled, true);
  assert.equal(data.viewer.login, "settings-page-user");

  const script = await fetch(
    serverUrl(
      requiredMatch(html, /src="(\/assets\/[a-z0-9]+\/settings\/main\.js)"/u)
    )
  );
  assert.equal(script.status, 200, "页面脚本拿得到");

  for (const [from, to] of [
    ["/imports", "/settings#/sync"] as const,
    ["/archive", "/settings#/archive"] as const,
    ["/settings/categories", "/settings#/categories"] as const,
    ["/settings/data", "/settings#/interfaces"] as const,
  ]) {
    const moved = await fetch(serverUrl(from), {
      headers: { cookie },
      redirect: "manual",
    });
    assert.equal(moved.status, 302, from);
    assert.equal(moved.headers.get("location"), to, `${from} 跳到 ${to}`);
  }

  const anonymous = await fetch(serverUrl("/settings"), {
    headers: jsonHeaders,
  });
  assert.equal(anonymous.status, 401, "没登录拿不到设置数据");
});
