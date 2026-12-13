import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import path from "node:path";
import { test } from "node:test";

import { createWebServer, startWebServerFromEnvironment } from "../index.ts";
import {
  exchangedCodes,
  fake,
  serverOptions,
  serverOrigin,
  serverUrl,
  temporaryDirectory,
} from "./fake-site.ts";
import {
  beginLogin,
  cookiePair,
  login,
  readHomeData,
  settingsOf,
} from "./visitor.ts";

test("未登录用户只看见中文登录入口", async () => {
  const response = await fetch(serverUrl("/"));
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /<title>登录 · HiGitHub<\/title>/u);
  assert.match(html, /星标过的，/u);
  assert.match(
    html,
    /<a class="btn btn--primary login-btn" href="\/login\/github">/u
  );
  assert.match(html, /用 GitHub 登录/);
  assert.match(html, /登录后，从 GitHub 读取你点过的星/u);
  assert.doesNotMatch(html, /library-data/u, "没登录拿不到任何收藏数据");
});

test("白名单账号登录后进入空收藏库并可退出", async () => {
  const loginResponse = await fetch(serverUrl("/login/github"), {
    redirect: "manual",
  });
  const githubUrl = new URL(loginResponse.headers.get("location") ?? "");
  const state = githubUrl.searchParams.get("state");

  assert.equal(loginResponse.status, 302);
  assert.equal(githubUrl.origin, "https://github.com");
  assert.ok(state);
  assert.ok(githubUrl.searchParams.get("code_challenge"));

  const callbackResponse = await fetch(
    serverUrl(`/auth/github/callback?code=allowed&state=${state}`),
    { redirect: "manual" }
  );
  const sessionCookie = cookiePair(callbackResponse.headers.get("set-cookie"));

  assert.equal(callbackResponse.status, 303);
  assert.equal(callbackResponse.headers.get("location"), "/");
  assert.match(sessionCookie, /^hotgithub_session=/);

  const libraryResponse = await fetch(serverUrl("/"), {
    headers: { cookie: sessionCookie },
  });
  const library = readHomeData(await libraryResponse.text());

  assert.deepEqual(library.items, [], "进来是空的收藏库");
  assert.equal(library.viewer.login, "owner");
  assert.equal(libraryResponse.headers.get("cache-control"), "no-store");

  const logoutResponse = await fetch(serverUrl("/logout"), {
    method: "POST",
    headers: { cookie: sessionCookie },
    redirect: "manual",
  });
  assert.equal(logoutResponse.status, 303);
  assert.equal(logoutResponse.headers.get("cache-control"), "no-store");

  const afterLogout = await fetch(serverUrl("/"), {
    headers: { cookie: sessionCookie },
  });
  assert.match(await afterLogout.text(), /用 GitHub 登录/);
});

test("跨站写请求会被拒绝", async () => {
  const sessionCookie = await login();
  const response = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: "https://evil.example.com",
      "sec-fetch-site": "cross-site",
    },
    body: new URLSearchParams({
      repositoryUrl: "https://github.com/openai/openai-node",
    }),
  });
  assert.equal(response.status, 403);
  assert.match(await response.text(), /请求来源不可信/);
});

test("开放注册时新账号进来是自己的空收藏库，关闭注册后被挡在门外", async () => {
  const ownerCookie = await login();
  fake.githubLogin = "friend";
  fake.githubUserId = 77;

  const joined = await fetch(
    serverUrl(
      `/auth/github/callback?code=friend-join&state=${await beginLogin()}`
    ),
    { redirect: "manual" }
  );
  const friendCookie = cookiePair(joined.headers.get("set-cookie"));
  assert.match(friendCookie, /^hotgithub_session=/);
  const friendLibrary = await fetch(serverUrl("/"), {
    headers: { cookie: friendCookie },
  });
  const friendHome = readHomeData(await friendLibrary.text());
  assert.equal(friendHome.viewer.login, "friend");
  assert.deepEqual(friendHome.items, [], "新账号看到的是自己的空收藏库");

  // 站主关掉注册后，没来过的账号连会话都建不了
  const closed = await fetch(serverUrl("/settings/registration"), {
    method: "POST",
    headers: {
      cookie: ownerCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams({ open: "0" }),
    redirect: "manual",
  });
  assert.equal(closed.status, 303);
  // 登录页照实说：新朋友进不来，已经加入的照常登录
  const closedLogin = await (await fetch(serverUrl("/"))).text();
  assert.match(closedLogin, /class="login-page is-closed"/u);
  assert.match(
    closedLogin,
    /这里现在不接受新朋友加入。已经加入的朋友，照常用 GitHub 登录。/u
  );
  assert.match(closedLogin, /还没加入过？请联系这个站的主人。/u);
  assert.match(closedLogin, /href="\/login\/github"/u);

  fake.githubLogin = "stranger";
  fake.githubUserId = 99;
  const refused = await fetch(
    serverUrl(`/auth/github/callback?code=stranger&state=${await beginLogin()}`)
  );
  assert.equal(refused.status, 403);
  assert.match(await refused.text(), /这是一个私有项目，暂不开放注册/);
  assert.equal(refused.headers.get("set-cookie"), null);

  // 已经注册过的朋友仍然进得来
  fake.githubLogin = "friend";
  fake.githubUserId = 77;
  const returning = await fetch(
    serverUrl(
      `/auth/github/callback?code=friend-again&state=${await beginLogin()}`
    ),
    { redirect: "manual" }
  );
  assert.match(
    cookiePair(returning.headers.get("set-cookie")),
    /^hotgithub_session=/
  );

  await fetch(serverUrl("/settings/registration"), {
    method: "POST",
    headers: {
      cookie: ownerCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams({ open: "1" }),
    redirect: "manual",
  });
  fake.githubLogin = "owner";
  fake.githubUserId = 42;
});

test("指定了站主账号的新站点：别人先登录被拒并看到原因，站主本人登录后注册是关着的", async () => {
  const claimedDirectory = path.join(temporaryDirectory, "claimed");
  const claimed = createWebServer({
    ...serverOptions,
    databasePath: path.join(claimedDirectory, "hotgithub.sqlite"),
    backupDirectory: path.join(claimedDirectory, "backups"),
    authentication: { ...serverOptions.authentication, allowedLogin: "Owner" },
  });
  await new Promise<void>((resolve) => claimed.listen(0, "127.0.0.1", resolve));
  const address = claimed.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const signIn = async (login: string, id: number): Promise<Response> => {
    fake.githubLogin = login;
    fake.githubUserId = id;
    const begin = await fetch(`${origin}/login/github`, { redirect: "manual" });
    const state = new URL(begin.headers.get("location") ?? "").searchParams.get(
      "state"
    );
    return fetch(
      `${origin}/auth/github/callback?code=${login}&state=${state}`,
      {
        redirect: "manual",
      }
    );
  };
  try {
    const early = await signIn("stranger", 99);
    assert.equal(early.status, 403);
    assert.match(await early.text(), /这个站点还在等站主首次登录/);
    assert.equal(early.headers.get("set-cookie"), null);

    const owner = await signIn("owner", 42);
    assert.equal(owner.status, 303);
    const settings = await settingsOf(
      cookiePair(owner.headers.get("set-cookie")),
      (pathname) => `${origin}${pathname}`
    );
    assert.equal(settings.isOwner, true, "先登录的陌生人没有抢走站主");
    assert.equal(settings.join, false, "注册默认关闭，站主可以手动开放");

    const late = await signIn("stranger", 99);
    assert.equal(late.status, 403);
    assert.match(await late.text(), /这是一个私有项目，暂不开放注册/);
  } finally {
    fake.githubLogin = "owner";
    fake.githubUserId = 42;
    await new Promise<void>((resolve, reject) =>
      claimed.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("不配置站主账号也能从环境变量正常启动", async () => {
  const names = [
    "GITHUB_ALLOWED_LOGIN",
    "APP_BASE_URL",
    "GITHUB_CLIENT_ID",
    "GITHUB_CLIENT_SECRET",
    "SESSION_SECRET",
    "DATABASE_PATH",
    "BACKUP_DIRECTORY",
    "PORT",
    "HOST",
  ];
  const saved = names.map((name) => [name, process.env[name]] as const);
  const blankDirectory = path.join(temporaryDirectory, "blank-owner");
  Object.assign(process.env, {
    APP_BASE_URL: "http://127.0.0.1:3000",
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
    SESSION_SECRET: "blank-owner-session-secret-at-least-32-characters",
    DATABASE_PATH: path.join(blankDirectory, "hotgithub.sqlite"),
    BACKUP_DIRECTORY: path.join(blankDirectory, "backups"),
    PORT: "0",
    HOST: "127.0.0.1",
  });
  delete process.env.GITHUB_ALLOWED_LOGIN;
  let started: ReturnType<typeof startWebServerFromEnvironment> | undefined;
  try {
    started = startWebServerFromEnvironment();
    if (!started.listening) await once(started, "listening");
    const address = started.address();
    assert(address && typeof address !== "string");
    const health = await fetch(`http://127.0.0.1:${address.port}/health`);
    assert.equal(health.status, 200);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await new Promise<void>((resolve) =>
      started ? started.close(() => resolve()) : resolve()
    );
  }
});

test("取消授权、状态失效和 GitHub 故障分别给出反馈", async () => {
  const cancelled = await fetch(
    serverUrl("/auth/github/callback?error=access_denied")
  );
  assert.match(await cancelled.text(), /你取消了 GitHub 授权/);

  const invalidState = await fetch(
    serverUrl("/auth/github/callback?code=unused&state=invalid")
  );
  assert.equal(invalidState.status, 400);
  assert.match(await invalidState.text(), /登录状态已失效/);
  assert.doesNotMatch(exchangedCodes.join(","), /unused/);

  fake.githubUnavailable = true;
  const state = await beginLogin();
  const unavailable = await fetch(
    serverUrl(`/auth/github/callback?code=unavailable&state=${state}`)
  );
  assert.equal(unavailable.status, 502);
  assert.match(await unavailable.text(), /GitHub 暂时无法完成登录/);
  fake.githubUnavailable = false;
});

test("健康检查通过公开入口报告 SQLite 可用", async () => {
  const response = await fetch(serverUrl("/health"));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    database: "ok",
  });
});

test("注册开关只有站主能看见、能改，朋友改不动", async () => {
  const ownerCookie = await login();
  fake.githubLogin = "outsider";
  fake.githubUserId = 55;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=outsider&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );

  const friendSettings = await settingsOf(friendCookie);
  assert.equal(friendSettings.isOwner, false, "朋友看不到「允许新朋友加入」");
  assert.equal(
    typeof friendSettings.share,
    "boolean",
    "分享开关是每个人自己的"
  );

  const forbidden = await fetch(serverUrl("/settings/registration"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams({ open: "0" }),
    redirect: "manual",
  });
  assert.equal(forbidden.status, 403);
  assert.match(await forbidden.text(), /只有管理员能改「允许新朋友加入」/);

  // 朋友那一下没生效：新账号照样能注册进来
  fake.githubLogin = "newcomer";
  fake.githubUserId = 56;
  const stillOpen = await fetch(
    serverUrl(
      `/auth/github/callback?code=newcomer&state=${await beginLogin()}`
    ),
    { redirect: "manual" }
  );
  assert.equal(stillOpen.status, 303, "注册开关没有被朋友改掉");

  const ownerSettings = await settingsOf(ownerCookie);
  assert.equal(ownerSettings.isOwner, true, "站主看得到");
  assert.equal(ownerSettings.join, true);

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
});

test("换了网址：用旧网址访问的整页跳到新网址的同一页（书签和旧链接还能用），新网址和本机访问照常", async () => {
  const moved = createWebServer({
    ...serverOptions,
    baseUrl: "https://new.example.test",
    redirectHosts: ["old.example.test"],
  });
  await new Promise<void>((resolve) => moved.listen(0, "127.0.0.1", resolve));
  const address = moved.address();
  assert(address && typeof address !== "string");
  const visit = (
    host: string,
    pathname: string,
    method = "GET",
    headers: Record<string, string> = {}
  ) =>
    new Promise<{ status: number; location: string | undefined }>(
      (resolve, reject) => {
        const outgoing = httpRequest(
          {
            host: "127.0.0.1",
            port: address.port,
            path: pathname,
            method,
            headers: { ...headers, host },
          },
          (incoming) => {
            incoming.resume();
            resolve({
              status: incoming.statusCode ?? 0,
              location: incoming.headers.location,
            });
          }
        );
        outgoing.on("error", reject);
        outgoing.end();
      }
    );
  try {
    assert.deepEqual(
      await visit("old.example.test", "/collections/12?view=list"),
      {
        status: 301,
        location: "https://new.example.test/collections/12?view=list",
      }
    );
    assert.equal(
      (await visit("OLD.example.test:443", "/")).location,
      "https://new.example.test/",
      "大小写、端口不影响"
    );
    assert.equal(
      (
        await visit("old.example.test", "/settings/data/cover", "POST", {
          origin: "https://old.example.test",
        })
      ).status,
      301,
      "旧页面上提交的表单也跳过去，不报「请求来源不可信」"
    );
    assert.equal(
      new URL(
        (await visit("old.example.test", "//evil.example/steal")).location ?? ""
      ).host,
      "new.example.test",
      "只跳到自己的新网址，借路径跳不到别的网站"
    );
    assert.equal((await visit("new.example.test", "/health")).status, 200);
    assert.equal(
      (await visit(`127.0.0.1:${address.port}`, "/health")).status,
      200,
      "容器自己的健康检查不受影响"
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      moved.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
