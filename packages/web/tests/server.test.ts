import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import sharp from "sharp";

import {
  categoryColors,
  categoryIcons,
  openCatalog,
  type CatalogStore,
} from "../../catalog/index.ts";
import {
  ImageGenerationError,
  coverPrompt,
  defaultCoverPromptTemplate,
  maxCoverPromptLength,
  openCovers,
  type CoverTask,
  type ImageGeneratorConfiguration,
} from "../../covers/index.ts";
import { GitHubRepositoryError } from "../../github/index.ts";
import { createWebServer, startWebServerFromEnvironment } from "../index.ts";

const temporaryDirectory = await mkdtemp(path.join(tmpdir(), "hotgithub-"));
const databasePath = path.join(temporaryDirectory, "hotgithub.sqlite");
let githubLogin = "owner";
let githubUserId = 42;
let githubUnavailable = false;
const exchangedCodes: string[] = [];
const repositoryReads: Array<{ url: string; accessToken: string }> = [];
let organizationNumber = 0;
// 假整理器最近一次拿到的分类（看分类说明有没有交给 AI）
let lastOrganizerCategories: Array<{ id: string; note?: string }> = [];
let organizerFailing = false;
let failingImportRepository = true;
// 卡住整理，好在导入跑到一半时按下停止；不设时就是原来的即时返回
let organizerGate: Promise<void> | null = null;
let extraStarredRepositories: Array<{
  id: number;
  fullName: string;
  canonicalUrl: string;
}> = [];
const defaultStarredRepositories = () => [
  {
    id: 815_989_61,
    fullName: "openai/openai-node",
    canonicalUrl: "https://github.com/openai/openai-node",
  },
  {
    id: 900,
    fullName: "example/new-tool",
    canonicalUrl: "https://github.com/example/new-tool",
  },
  {
    id: 901,
    fullName: "example/failing-tool",
    canonicalUrl: "https://github.com/example/failing-tool",
  },
];
let starredRepositories = defaultStarredRepositories();
// 假星标列表里每个项目的点星时间：按编号算，每次都一样
const fakeStarredAt = (id: number) =>
  new Date(Date.UTC(2020, 0, 1) + (id % 2000) * 86_400_000).toISOString();
// 记下网站向 GitHub 要了哪些项目的 README，好验证缓存
const readmeRequests: string[] = [];
// 项目自带封面：名字以 own-cover 开头的有，no-cover 开头的没有，broken-cover 开头的下载失败
const projectCoverReads: Array<{ repository: string; accessToken: string }> =
  [];
// 名字里带 readme-image 的项目 README 里有图；在这个名单里的项目查作者封面会失败（模拟登录过期）
const readmeImageReads: string[] = [];
// 名字里带 repo-image 的项目仓库文件里有截图（README 里没有图）
const repositoryImageReads: string[] = [];
const brokenProjectCovers = new Set<string>();
// 在这个名单里的项目，取 README 图片会下载失败
const brokenReadmeImages = new Set<string>();
// 设上时，own-cover-slow 开头的项目取封面会一直等到它放行
let projectCoverGate: Promise<void> | null = null;
const projectCoverPng = await sharp({
  create: {
    width: 1280,
    height: 640,
    channels: 3,
    background: { r: 17, g: 119, b: 187 },
  },
})
  .png()
  .toBuffer();
// 假的生图接口：记下用了哪套配置、哪句提示词；模型叫 broken-model 时报服务商原话；设了闸门就等它放行
const imageGenerations: Array<{
  configuration: ImageGeneratorConfiguration;
  prompt: string;
}> = [];
let imageGate: Promise<void> | null = null;
let imageActive = 0;
let imageMaxActive = 0;
const flakyAttempts = new Map<string, number>();
const coverCaseIds = new Map<string, number>();
const coverCaseId = (name: string): number => {
  if (!coverCaseIds.has(name))
    coverCaseIds.set(name, 7_000 + coverCaseIds.size);
  return coverCaseIds.get(name) ?? 0;
};
const serverOptions: Parameters<typeof createWebServer>[0] = {
  databasePath,
  backupDirectory: path.join(temporaryDirectory, "backups"),
  aiModelName: "test-model",
  authentication: {
    // 留空：整套用例跑的是“谁先登录谁是站主、默认开放注册”；指定站主账号的情况另起一个站点测
    allowedLogin: "",
    sessionSecret: "test-secret-that-is-long-enough-for-authentication",
    githubOAuth: {
      authorizationUrl(input) {
        const url = new URL("https://github.com/login/oauth/authorize");
        url.searchParams.set("state", input.state);
        url.searchParams.set("code_challenge", input.codeChallenge);
        url.searchParams.set("code_challenge_method", "S256");
        url.searchParams.set("redirect_uri", input.redirectUri);
        return url;
      },
      async exchangeCode(input) {
        if (githubUnavailable) {
          throw new Error("GitHub unavailable");
        }
        exchangedCodes.push(input.code);
        return { accessToken: `token-${input.code}` };
      },
      async getUser() {
        return {
          id: githubUserId,
          login: githubLogin,
          name: "示例用户",
          avatarUrl: "https://avatars.githubusercontent.com/u/42?v=4",
        };
      },
    },
  },
  repositories: {
    async readProjectCover(repository, accessToken) {
      projectCoverReads.push({
        repository: `${repository.owner}/${repository.name}`,
        accessToken,
      });
      if (repository.name.startsWith("own-cover-slow") && projectCoverGate) {
        await projectCoverGate;
      }
      if (brokenProjectCovers.has(repository.name)) {
        throw new GitHubRepositoryError(
          "unauthorized",
          "GitHub 登录已失效，请重新登录"
        );
      }
      if (repository.name.startsWith("broken-cover")) {
        throw new GitHubRepositoryError(
          "network",
          "项目封面下载失败（图片服务器返回 404）"
        );
      }
      return repository.name.startsWith("own-cover")
        ? new Uint8Array(projectCoverPng)
        : null;
    },
    async readReadmeImage(repository) {
      readmeImageReads.push(`${repository.owner}/${repository.name}`);
      if (brokenReadmeImages.has(repository.name)) {
        throw new GitHubRepositoryError(
          "network",
          "README 图片下载失败（图片服务器返回 503）"
        );
      }
      return repository.name.includes("readme-image")
        ? new Uint8Array(projectCoverPng)
        : null;
    },
    async readRepositoryImage(repository) {
      repositoryImageReads.push(`${repository.owner}/${repository.name}`);
      return repository.name.includes("repo-image")
        ? new Uint8Array(projectCoverPng)
        : null;
    },
    async readRenderedReadme(repository) {
      readmeRequests.push(`${repository.owner}/${repository.name}`);
      if (repository.name.startsWith("readme-fail")) {
        throw new GitHubRepositoryError(
          "rate_limited",
          "GitHub 请求次数已达上限，请稍后重试"
        );
      }
      if (repository.name.startsWith("readme-missing")) return null;
      return `<p>README of ${repository.name}</p>`;
    },
    async listStarred() {
      return {
        repositories: [...starredRepositories, ...extraStarredRepositories].map(
          (repository) => ({
            ...repository,
            starredAt: fakeStarredAt(repository.id),
          })
        ),
        unavailableCount: 1,
      };
    },
    async read(url, accessToken) {
      repositoryReads.push({ url, accessToken });
      if (url.includes("failing-tool") && failingImportRepository) {
        throw new Error("GitHub 暂时无法读取这个仓库");
      }
      if (url.includes("new-tool")) {
        return repositorySnapshot(900, "new-tool", "Go");
      }
      if (url.includes("failing-tool")) {
        return repositorySnapshot(901, "failing-tool", "Rust");
      }
      if (url.includes("concurrent-tool")) {
        return repositorySnapshot(902, "concurrent-tool", "TypeScript");
      }
      if (url.includes("error-tool")) {
        return repositorySnapshot(903, "error-tool", "Go");
      }
      if (url.includes("slow-tool")) {
        return repositorySnapshot(904, "slow-tool", "Rust");
      }
      if (url.includes("friend-only-tool")) {
        return repositorySnapshot(905, "friend-only-tool", "Go");
      }
      const coverCase =
        /\/example\/((?:own|no|broken)-cover-[a-z0-9-]+)$/u.exec(url)?.[1];
      if (coverCase) {
        return {
          ...repositorySnapshot(coverCaseId(coverCase), coverCase, "Go"),
          readmeIntroduction: coverCase.includes("intro")
            ? `${coverCase} 的 README 简介第一段\n\n第二段`
            : null,
        };
      }
      if (url.includes("starred-time-")) {
        const id = Number.parseInt(
          url.split("starred-time-").at(-1) ?? "0",
          10
        );
        return repositorySnapshot(id, `starred-time-${id}`, "Go");
      }
      if (url.includes("stop-tool-")) {
        const id = Number.parseInt(url.split("stop-tool-").at(-1) ?? "0", 10);
        return repositorySnapshot(id, `stop-tool-${id}`, "Go");
      }
      return {
        id: 815_989_61,
        owner: "openai",
        name: "openai-node",
        fullName: "openai/openai-node",
        canonicalUrl: "https://github.com/openai/openai-node",
        ownerAvatarUrl: "https://avatars.githubusercontent.com/u/14957082?v=4",
        description: "Official JavaScript library for the OpenAI API",
        topics: ["openai", "typescript"],
        primaryLanguage: "TypeScript",
        license: { name: "Apache License 2.0", spdxId: "Apache-2.0" },
        stars: 10_000,
        archived: false,
        updatedAt: "2026-07-20T12:00:00Z",
        readme: "# OpenAI Node",
      };
    },
  },
  coverRetryDelayMs: 1,
  imageGeneratorFor: (configuration) => ({
    async generate(prompt) {
      imageGenerations.push({ configuration, prompt });
      imageActive += 1;
      imageMaxActive = Math.max(imageMaxActive, imageActive);
      try {
        if (imageGate) await imageGate;
        if (configuration.model === "broken-model") {
          throw new ImageGenerationError(
            "生图接口报错（HTTP 401）：令牌无效，请检查 API Key",
            false
          );
        }
        if (configuration.model === "always-flaky-model") {
          throw new ImageGenerationError(
            "生图接口报错（HTTP 503）：upstream overloaded",
            true
          );
        }
        if (configuration.model === "flaky-model") {
          const attempts = (flakyAttempts.get(prompt) ?? 0) + 1;
          flakyAttempts.set(prompt, attempts);
          if (attempts === 1) {
            throw new ImageGenerationError(
              "生图接口报错（HTTP 502）：upstream overloaded",
              true
            );
          }
        }
        return new Uint8Array(projectCoverPng);
      } finally {
        imageActive -= 1;
      }
    },
  }),
  organizer: {
    async organize({ repository, categories }) {
      lastOrganizerCategories = categories;
      if (organizerGate) await organizerGate;
      if (organizerFailing) throw new Error("AI 服务暂时不可用");
      organizationNumber += 1;
      if (repository.id === 902) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (repository.id === 904) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return {
        oneLine: `${repository.name === "openai-node" ? "用于调用 OpenAI API 的 TypeScript 工具包" : `自动整理 ${repository.name} 项目`} ${organizationNumber}`,
        detailedSummary:
          "它为 Node.js 应用提供类型安全的 OpenAI API 调用能力。",
        capabilities: ["流式响应", "类型安全请求"],
        scenarios: ["构建 AI 应用", "接入结构化输出"],
        categoryId: "ai-tools",
        usageTags: ["AI 开发", "API 客户端"],
        techTags: ["TypeScript", "Node.js"],
        newCategorySuggestion: null,
      };
    },
  },
};
const server = createWebServer(serverOptions);

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await rm(temporaryDirectory, { force: true, recursive: true });
});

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
  githubLogin = "friend";
  githubUserId = 77;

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

  githubLogin = "stranger";
  githubUserId = 99;
  const refused = await fetch(
    serverUrl(`/auth/github/callback?code=stranger&state=${await beginLogin()}`)
  );
  assert.equal(refused.status, 403);
  assert.match(await refused.text(), /这是一个私有项目，暂不开放注册/);
  assert.equal(refused.headers.get("set-cookie"), null);

  // 已经注册过的朋友仍然进得来
  githubLogin = "friend";
  githubUserId = 77;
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
  githubLogin = "owner";
  githubUserId = 42;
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
    githubLogin = login;
    githubUserId = id;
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
    const settings = await (
      await fetch(`${origin}/settings/data`, {
        headers: { cookie: cookiePair(owner.headers.get("set-cookie")) },
      })
    ).text();
    assert.match(settings, /注册开关/, "先登录的陌生人没有抢走站主");
    assert.match(
      settings,
      /开放注册<\/button>/,
      "注册默认关闭，站主可以手动开放"
    );

    const late = await signIn("stranger", 99);
    assert.equal(late.status, 403);
    assert.match(await late.text(), /这是一个私有项目，暂不开放注册/);
  } finally {
    githubLogin = "owner";
    githubUserId = 42;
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

  githubUnavailable = true;
  const state = await beginLogin();
  const unavailable = await fetch(
    serverUrl(`/auth/github/callback?code=unavailable&state=${state}`)
  );
  assert.equal(unavailable.status, 502);
  assert.match(await unavailable.text(), /GitHub 暂时无法完成登录/);
  githubUnavailable = false;
});

test("健康检查通过公开入口报告 SQLite 可用", async () => {
  const response = await fetch(serverUrl("/health"));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    database: "ok",
  });
});

test("登录用户粘贴链接后看到仓库事实预览", async () => {
  const sessionCookie = await login();
  const response = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl:
        "https://github.com/openai/openai-node/blob/master/README.md",
    }),
  });
  const html = await waitForOrganized(response, sessionCookie);

  assert.equal(response.status, 200);
  assert.match(html, /openai\/openai-node/);
  assert.match(html, /TypeScript/);
  assert.match(html, /Apache-2.0/);
  assert.match(html, /10,000/);
  assert.match(html, /用于调用 OpenAI API/);
  assert.deepEqual(repositoryReads.at(-1), {
    url: "https://github.com/openai/openai-node/blob/master/README.md",
    accessToken: "token-allowed",
  });
});

test("用户可重新生成、删减标签、改分类并确认收藏", async () => {
  const sessionCookie = await login();
  const previewResponse = await previewRepository(sessionCookie);
  const previewHtml = await waitForOrganized(previewResponse, sessionCookie);
  const draftId = requiredMatch(previewHtml, /\/drafts\/([^/]+)\/save/u);
  const firstOrganizationNumber = organizationNumber;

  const regenerate = await fetch(serverUrl(`/drafts/${draftId}/regenerate`), {
    method: "POST",
    headers: { cookie: sessionCookie },
  });
  assert.equal(regenerate.status, 200);
  assert.match(
    await waitForOrganized(regenerate, sessionCookie),
    new RegExp(`工具包 ${firstOrganizationNumber + 1}`)
  );

  const save = await fetch(serverUrl(`/drafts/${draftId}/save`), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      categoryId: "development",
      usageTag: "AI 开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
  assert.equal(save.status, 303);

  // 存好回首页，直接打开这一条的预览栏，底部提示「保存好了」
  const location = save.headers.get("location") ?? "";
  assert.match(location, /^\/\?open=\d+&saved=1$/u);
  const collectionId = Number(requiredMatch(location, /open=(\d+)/u));
  const item = (await homeData(sessionCookie)).items.find(
    (entry) => entry.id === collectionId
  );
  assert.ok(item);
  assert.equal(item.name, "openai-node");
  assert.equal(item.cat, "development");
  assert.deepEqual(item.utags, ["AI 开发"]);
  assert.deepEqual(item.ttags, ["TypeScript"]);
  assert.match(
    item.face ?? "",
    /^https:\/\/avatars\.githubusercontent\.com\//u,
    "作者头像跟着数据走，封面和预览栏都用"
  );
  assert.equal(item.desc, "Official JavaScript library for the OpenAI API");
  assert.ok(item.caps.length && item.scenes.length && item.sum);
  assert.equal(item.atKind, "collect", "贴链接收的没有点星时间，按收藏时间算");

  // 旧的详情页地址（书签、别处的链接）回首页，打开这一条的预览栏
  const detail = await fetch(serverUrl(`/collections/${collectionId}`), {
    headers: { cookie: sessionCookie },
    redirect: "manual",
  });
  assert.equal(detail.status, 302);
  assert.equal(detail.headers.get("location"), `/?open=${collectionId}`);

  const callsBeforeDuplicate = organizationNumber;
  const duplicate = await previewRepository(sessionCookie);
  assert.equal(
    new URL(duplicate.url).search,
    `?open=${collectionId}&exists=1`,
    "收藏过的不再整理，回首页打开它并说一声"
  );
  assert.equal(organizationNumber, callsBeforeDuplicate);
});

test("同一仓库并发预览只调用一次 AI", async () => {
  const sessionCookie = await login();
  const callsBefore = organizationNumber;
  const request = () =>
    fetch(serverUrl("/repositories/preview"), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        repositoryUrl: "https://github.com/example/concurrent-tool",
      }),
    });
  const [first, second] = await Promise.all([request(), request()]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.match(await waitForOrganized(first, sessionCookie), /concurrent-tool/);
  assert.match(await second.text(), /concurrent-tool/);
  assert.equal(organizationNumber, callsBefore + 1);
});

test("AI 整理进行中先显示自动刷新的等待页", async () => {
  const sessionCookie = await login();
  const post = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl: "https://github.com/example/slow-tool",
    }),
    redirect: "manual",
  });
  assert.equal(post.status, 303);
  const previewPath = post.headers.get("location") ?? "";
  assert.match(previewPath, /^\/drafts\/.+\/preview$/u);

  const pendingPage = await fetch(serverUrl(previewPath), {
    headers: { cookie: sessionCookie },
  });
  const pendingHtml = await pendingPage.text();
  assert.match(pendingHtml, /AI 正在整理/);
  assert.match(pendingHtml, /http-equiv="refresh"/);
  assert.match(pendingHtml, /slow-tool/);
  assert.match(pendingHtml, /href="\/settings\/data"/);
  assert.match(pendingHtml, /href="\/archive"/);
  assert.doesNotMatch(pendingHtml, /regenerate/);

  const organizedHtml = await waitForOrganized(
    await fetch(serverUrl(previewPath), { headers: { cookie: sessionCookie } }),
    sessionCookie
  );
  assert.match(organizedHtml, /自动整理 slow-tool 项目/);
  assert.doesNotMatch(organizedHtml, /http-equiv="refresh"/);
});

test("AI 整理失败时预览页显示错误并可重试成功", async () => {
  const sessionCookie = await login();
  organizerFailing = true;
  const failed = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl: "https://github.com/example/error-tool",
    }),
  });
  const failedHtml = await waitForOrganized(failed, sessionCookie);
  assert.equal(failed.status, 200);
  assert.match(failedHtml, /AI 整理失败，请稍后重试/);
  const draftId = requiredMatch(failedHtml, /\/drafts\/([^/]+)\/regenerate/u);

  organizerFailing = false;
  const regenerate = await fetch(serverUrl(`/drafts/${draftId}/regenerate`), {
    method: "POST",
    headers: { cookie: sessionCookie },
  });
  const recoveredHtml = await waitForOrganized(regenerate, sessionCookie);
  assert.match(recoveredHtml, /自动整理 error-tool 项目/);
  assert.match(recoveredHtml, new RegExp(`/drafts/${draftId}/save`, "u"));
});

test("重新整理在确认前保留旧内容，确认后才替换", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const [first] = (await homeData(sessionCookie)).items;
  assert.ok(first);
  const collectionId = first.id;
  const oldOneLine = first.one;

  const reorganize = await fetch(
    serverUrl(`/collections/${collectionId}/reorganize`),
    { method: "POST", headers: { cookie: sessionCookie } }
  );
  const reorganizeHtml = await waitForOrganized(reorganize, sessionCookie);
  const draftId = requiredMatch(reorganizeHtml, /\/drafts\/([^/]+)\/save/u);
  assert.doesNotMatch(reorganizeHtml, new RegExp(escapeRegex(oldOneLine)));

  assert.equal(
    (await collectionState(sessionCookie, collectionId)).item.one,
    oldOneLine,
    "确认之前原来的简介不动"
  );

  const save = await fetch(serverUrl(`/drafts/${draftId}/save`), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      categoryId: "ai-tools",
      usageTag: "AI 开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
  assert.equal(save.status, 303);

  const updated = (await collectionState(sessionCookie, collectionId)).item;
  assert.notEqual(updated.one, oldOneLine);
  assert.equal(updated.cat, "ai-tools");
});

test("首页带着旧的筛选参数打开也照常给出全部收藏，找和筛都在浏览器里做", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const response = await fetch(
    serverUrl("/?q=不存在的用途&categoryId=ai-tools&sort=stars&view=list"),
    { headers: { cookie: sessionCookie } }
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  const data = readHomeData(html);
  assert.ok(data.items.length > 0, "数据不随网址上的条件变，条件由页面脚本读");
  assert.ok(data.categories.some((category) => category.id === "ai-tools"));
  // 首页不再有排序、语言、视图切换和左侧分类栏
  assert.doesNotMatch(html, /name="sort"|name="language"|view-toggle|sidebar/u);
  assert.match(html, /id="q"/u);
  assert.match(
    html,
    /<script type="module" src="\/assets\/[a-z0-9]+\/home\/main\.js">/u
  );
});

test("分类设置页面可新增分类并显示稳定顺序", async () => {
  const sessionCookie = await login();
  const initial = await fetch(serverUrl("/settings/categories"), {
    headers: { cookie: sessionCookie },
  });
  const initialHtml = await initial.text();
  assert.match(initialHtml, /AI 与智能工具/);
  assert.match(initialHtml, /开发与编程/);
  assert.match(initialHtml, /其他/);

  const created = await fetch(serverUrl("/settings/categories/add"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ name: "阅读工具" }),
    redirect: "manual",
  });
  assert.equal(created.status, 303);

  const updated = await fetch(serverUrl("/settings/categories"), {
    headers: { cookie: sessionCookie },
  });
  assert.match(await updated.text(), /阅读工具/);

  const child = await fetch(serverUrl("/settings/categories/add"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      name: "前端工具",
      parentId: "development",
    }),
    redirect: "manual",
  });
  assert.equal(child.status, 303);
  const categoryPage = await fetch(serverUrl("/settings/categories"), {
    headers: { cookie: sessionCookie },
  });
  const categoryHtml = await categoryPage.text();
  assert.match(categoryHtml, /category-row-child/);
  assert.match(categoryHtml, /前端工具/);

  const child2 = (await homeData(sessionCookie)).categories.find(
    (category) => category.name === "前端工具"
  );
  assert.equal(child2?.parent, "development", "首页的分类条知道它是子分类");
});

test("收藏可以归档并从独立列表恢复", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const collectionId = (await homeItem(sessionCookie, "openai-node"))?.id;
  assert.ok(collectionId);

  const archived = await fetch(
    serverUrl(`/collections/${collectionId}/archive`),
    {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    }
  );
  assert.equal(archived.status, 303);

  const afterArchive = await homeData(sessionCookie);
  assert.equal(
    afterArchive.items.some((item) => item.id === collectionId),
    false,
    "归档的不上墙"
  );
  assert.ok(afterArchive.archivedCount >= 1, "头像菜单里写着归档了几个");

  const archivePage = await fetch(serverUrl("/archive"), {
    headers: { cookie: sessionCookie },
  });
  const archiveHtml = await archivePage.text();
  assert.match(archiveHtml, /openai-node/);
  assert.match(archiveHtml, /恢复收藏/);
  assert.doesNotMatch(archiveHtml, /永久删除/);

  const restored = await fetch(
    serverUrl(`/collections/${collectionId}/restore`),
    {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    }
  );
  assert.equal(restored.status, 303);

  assert.ok(
    (await homeData(sessionCookie)).items.some(
      (item) => item.id === collectionId
    )
  );
});

test("Stars 导入先预览，后台部分失败后可单项重试", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const callsBeforePreview = organizationNumber;
  const preview = await fetch(serverUrl("/imports/preview"), {
    method: "POST",
    headers: { cookie: sessionCookie },
  });
  const previewHtml = await preview.text();

  assert.equal(organizationNumber, callsBeforePreview);
  assert.match(previewHtml, /Stars 总数/);
  assert.match(previewHtml, /待导入/);
  assert.match(previewHtml, /已有收藏/);
  assert.match(previewHtml, /无法处理/);
  assert.match(previewHtml, /预计 AI 调用/);
  const previewId = requiredMatch(
    previewHtml,
    /name="previewId" value="([^"]+)"/u
  );

  const started = await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  assert.equal(started.status, 303);
  const taskUrl = new URL(
    started.headers.get("location") ?? "/imports",
    serverUrl("/")
  );
  const failedHtml = await waitForPage(
    taskUrl,
    sessionCookie,
    (html) =>
      html.includes("example/failing-tool") && html.includes("重试这一项")
  );
  assert.match(failedHtml, /读取 GitHub 失败/);
  assert.match(failedHtml, /成功/);
  assert.match(failedHtml, /失败/);
  const failedItemId = requiredMatch(
    failedHtml,
    /\/imports\/items\/(\d+)\/retry/u
  );

  failingImportRepository = false;
  const retried = await fetch(
    serverUrl(`/imports/items/${failedItemId}/retry`),
    {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    }
  );
  assert.equal(retried.status, 303);
  const completedHtml = await waitForPage(
    taskUrl,
    sessionCookie,
    (html) => !html.includes("重试这一项") && html.includes("最近一次导入")
  );
  assert.doesNotMatch(completedHtml, /example\/failing-tool/);

  const library = await fetch(serverUrl("/"), {
    headers: { cookie: sessionCookie },
  });
  const libraryHtml = await library.text();
  assert.match(libraryHtml, /new-tool/);
  assert.match(libraryHtml, /failing-tool/);
});

test("导入跑到一半可以停下，剩下的排队条目留着随时继续", async () => {
  const sessionCookie = await login();
  extraStarredRepositories = [906, 907].map((id) => ({
    id,
    fullName: `example/stop-tool-${id}`,
    canonicalUrl: `https://github.com/example/stop-tool-${id}`,
  }));
  let releaseOrganizer = (): void => {};
  organizerGate = new Promise<void>((resolve) => {
    releaseOrganizer = resolve;
  });
  try {
    const previewHtml = await (
      await fetch(serverUrl("/imports/preview"), {
        method: "POST",
        headers: { cookie: sessionCookie },
      })
    ).text();
    const previewId = requiredMatch(
      previewHtml,
      /name="previewId" value="([^"]+)"/u
    );
    const started = await fetch(serverUrl("/imports/start"), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ previewId }),
      redirect: "manual",
    });
    assert.equal(started.status, 303);

    // 第一条卡在整理里，这时候按停止
    const stopped = await fetch(serverUrl("/imports/stop"), {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    });
    assert.equal(stopped.status, 303);
    releaseOrganizer();
    organizerGate = null;

    const stoppedHtml = await waitForPage(
      new URL(serverUrl("/imports")),
      sessionCookie,
      (html) => html.includes("已停止")
    );
    assert.match(stoppedHtml, /继续导入/);
    assert.doesNotMatch(stoppedHtml, /停止导入/);

    const resumed = await fetch(serverUrl("/imports/resume"), {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    });
    assert.equal(resumed.status, 303);
    const finishedHtml = await waitForPage(
      new URL(serverUrl("/imports")),
      sessionCookie,
      (html) => html.includes("最近一次导入")
    );
    assert.doesNotMatch(finishedHtml, /继续导入/);

    const libraryHtml = await (
      await fetch(serverUrl("/"), { headers: { cookie: sessionCookie } })
    ).text();
    // 停止只是暂缓，两条最终都得进收藏库，一条都不能丢
    assert.match(libraryHtml, /stop-tool-906/);
    assert.match(libraryHtml, /stop-tool-907/);
  } finally {
    organizerGate = null;
    extraStarredRepositories = [];
  }
});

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

  const settingsHtml = await (
    await fetch(serverUrl("/settings/data"), {
      headers: { cookie: sessionCookie },
    })
  ).text();
  assert.match(settingsHtml, /测试这套配置/);
  assert.match(settingsHtml, /https:\/\/api\.example\.com\/v1/);

  const okHtml = await (
    await fetch(serverUrl("/settings/data/ai/test"), {
      method: "POST",
      headers: { cookie: sessionCookie },
    })
  ).text();
  assert.match(okHtml, /可用，这次整理用了 \d+ 秒/);

  organizerFailing = true;
  try {
    const failedHtml = await (
      await fetch(serverUrl("/settings/data/ai/test"), {
        method: "POST",
        headers: { cookie: sessionCookie },
      })
    ).text();
    assert.match(failedHtml, /AI 服务暂时不可用/);
  } finally {
    organizerFailing = false;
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
  const settings = await fetch(serverUrl("/settings/data"), {
    headers: { cookie: sessionCookie },
  });
  const settingsHtml = await settings.text();
  assert.match(settingsHtml, /后台模型/);
  assert.match(settingsHtml, /https:\/\/ai\.example\.com\/v1/);
  assert.match(settingsHtml, /已配置/);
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
  assert.match(body, /openai-node/);
  assert.match(body, /categories/);
  assert.match(body, /importTasks/);
  assert.doesNotMatch(body, /token-allowed/);
  assert.doesNotMatch(body, /sessionSecret/);
  assert.doesNotMatch(body, /private-ai-key/);
});

async function beginLogin(): Promise<string> {
  const response = await fetch(serverUrl("/login/github"), {
    redirect: "manual",
  });
  const state = new URL(
    response.headers.get("location") ?? ""
  ).searchParams.get("state");
  assert.ok(state);
  return state;
}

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
  starredRepositories = starredRepositories.filter(
    (repository) => repository.id !== 900 && repository.id !== 815_989_61
  );
  extraStarredRepositories = [906, 907].map((id) => ({
    id,
    fullName: `example/stop-tool-${id}`,
    canonicalUrl: `https://github.com/example/stop-tool-${id}`,
  }));
  try {
    const preview = await fetch(serverUrl("/imports/preview"), {
      method: "POST",
      headers: { cookie: sessionCookie },
    });
    const previewHtml = await preview.text();
    assert.match(previewHtml, /已自动归档 1 个取消星标的项目/);
    assert.match(previewHtml, /example\/new-tool/);

    const library = await (
      await fetch(serverUrl("/"), { headers: { cookie: sessionCookie } })
    ).text();
    assert.doesNotMatch(library, /new-tool/, "取消星标的 Stars 收藏应已归档");
    // openai-node 也不在星标列表里，但它是手动收藏，必须原地不动
    assert.match(library, /openai-node/);

    const archivePage = await (
      await fetch(serverUrl("/archive"), { headers: { cookie: sessionCookie } })
    ).text();
    assert.match(archivePage, /new-tool/);
  } finally {
    starredRepositories = defaultStarredRepositories();
    extraStarredRepositories = [];
  }
});

async function login(): Promise<string> {
  githubLogin = "owner";
  const state = await beginLogin();
  const response = await fetch(
    serverUrl(`/auth/github/callback?code=allowed&state=${state}`),
    { redirect: "manual" }
  );
  return cookiePair(response.headers.get("set-cookie"));
}

async function previewRepository(sessionCookie: string): Promise<Response> {
  return fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl: "https://github.com/openai/openai-node",
    }),
  });
}

// AI 整理在后台执行，预览页轮询到"整理中"提示消失为止
async function waitForOrganized(
  response: Response,
  sessionCookie: string
): Promise<string> {
  let html = await response.text();
  for (
    let attempt = 0;
    attempt < 200 && html.includes("AI 正在整理");
    attempt += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const refreshed = await fetch(response.url, {
      headers: { cookie: sessionCookie },
    });
    html = await refreshed.text();
  }
  return html;
}

async function collectRepository(
  sessionCookie: string,
  repositoryUrl: string
): Promise<void> {
  const preview = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ repositoryUrl }),
  });
  const draftId = requiredMatch(
    await waitForOrganized(preview, sessionCookie),
    /\/drafts\/([^/]+)\/save/u
  );
  await fetch(serverUrl(`/drafts/${draftId}/save`), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      categoryId: "ai-tools",
      usageTag: "AI 开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
}

async function ensureMainCollection(sessionCookie: string): Promise<void> {
  if ((await homeData(sessionCookie)).items.length) return;
  const preview = await previewRepository(sessionCookie);
  const draftId = requiredMatch(
    await waitForOrganized(preview, sessionCookie),
    /\/drafts\/([^/]+)\/save/u
  );
  const saved = await fetch(serverUrl(`/drafts/${draftId}/save`), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      categoryId: "ai-tools",
      usageTag: "AI 开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
}

/** 首页嵌在页面里的收藏数据（浏览器里的找、筛、预览都靠它） */
interface HomeTestItem {
  id: number;
  owner: string;
  name: string;
  url: string;
  face: string | null;
  desc: string;
  one: string;
  sum: string;
  caps: string[];
  scenes: string[];
  cat: string;
  utags: string[];
  ttags: string[];
  lang: string | null;
  stars: number;
  at: string;
  atKind: "star" | "collect";
  source: "stars" | "manual";
  cover: string | null;
}
interface HomeTestData {
  viewer: { login: string; isOwner: boolean };
  categories: Array<{
    id: string;
    name: string;
    parent: string | null;
    color: string;
    icon: string;
    enabled: boolean;
    svg: string;
  }>;
  items: HomeTestItem[];
  archivedCount: number;
  notice: string | null;
}

function readHomeData(html: string): HomeTestData {
  const json = requiredMatch(
    html,
    /<script type="application\/json" id="library-data">([\s\S]*?)<\/script>/u
  );
  return JSON.parse(json) as HomeTestData;
}

async function homeData(cookie: string): Promise<HomeTestData> {
  const response = await fetch(serverUrl("/"), { headers: { cookie } });
  assert.equal(response.status, 200);
  return readHomeData(await response.text());
}

async function homeItem(
  cookie: string,
  name: string
): Promise<HomeTestItem | undefined> {
  return (await homeData(cookie)).items.find((item) => item.name === name);
}

/** 预览栏取一条收藏的最新情况（封面在画时它隔一会儿来问一次） */
async function collectionState(cookie: string, id: number) {
  const response = await fetch(serverUrl(`/collections/${id}/state`), {
    headers: { cookie },
  });
  assert.equal(response.status, 200);
  return (await response.json()) as {
    item: HomeTestItem;
    cover: {
      sources: string[];
      task: {
        status: string;
        regenerate: boolean;
        errorMessage: string | null;
      } | null;
      canGenerate: boolean;
    };
  };
}

function requiredMatch(input: string, pattern: RegExp): string {
  const match = pattern.exec(input)?.[1];
  assert.ok(match);
  return match;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

async function waitForPage(
  url: URL,
  cookie: string,
  predicate: (html: string) => boolean
): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await fetch(url, { headers: { cookie } });
    const html = await response.text();
    if (predicate(html)) return html;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("等待后台导入完成超时");
}

function repositorySnapshot(id: number, name: string, language: string) {
  return {
    id,
    owner: "example",
    name,
    fullName: `example/${name}`,
    canonicalUrl: `https://github.com/example/${name}`,
    description: `${name} repository`,
    topics: ["automation"],
    primaryLanguage: language,
    license: { name: "MIT License", spdxId: "MIT" },
    stars: id,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: `# ${name}`,
  };
}

function cookiePair(setCookie: string | null): string {
  assert.ok(setCookie);
  return setCookie.split(";", 1)[0] ?? "";
}

function serverUrl(pathname: string): URL {
  const address = server.address();
  assert(address && typeof address !== "string");
  return new URL(pathname, `http://127.0.0.1:${address.port}`);
}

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

  githubLogin = "friend";
  githubUserId = 77;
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
  const friendSettings = await fetch(serverUrl("/settings/data"), {
    headers: { cookie: friendCookie },
  });
  const friendHtml = await friendSettings.text();
  assert.match(friendHtml, /尚未配置/);
  assert.doesNotMatch(friendHtml, /站主的模型/);
  assert.doesNotMatch(friendHtml, /owner-only-key/);

  githubLogin = "owner";
  githubUserId = 42;
  const ownerSettings = await fetch(serverUrl("/settings/data"), {
    headers: { cookie: ownerCookie },
  });
  assert.match(await ownerSettings.text(), /站主的模型/);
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
    const response = await fetch(serverUrl("/settings/data"), {
      headers: { cookie },
    });
    assert.equal(response.status, 200);
    const html = await response.text();
    const status =
      /自动备份<span class="section-state">([\s\S]*?)<\/span>/u.exec(html)?.[1];
    assert.ok(status);
    assert.match(
      status,
      /^校验失败：缺少业务表：ai_configuration<br>缺少业务表：users/u
    );
    assert.match(status, /<br>schema_version 不匹配：&lt;br&gt;$/u);
  } finally {
    await rm(backupPath, { force: true });
  }
});

test("朋友导入的 Stars 进的是朋友自己的收藏库", async () => {
  const ownerCookie = await login();
  const ownerBefore = await (
    await fetch(serverUrl("/"), { headers: { cookie: ownerCookie } })
  ).text();

  githubLogin = "importer";
  githubUserId = 88;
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

  failingImportRepository = false;
  const previewHtml = await (
    await fetch(serverUrl("/imports/preview"), {
      method: "POST",
      headers: { cookie: friendCookie },
    })
  ).text();
  const previewId = requiredMatch(
    previewHtml,
    /name="previewId" value="([^"]+)"/u
  );
  const started = await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  const taskUrl = new URL(
    started.headers.get("location") ?? "/imports",
    serverUrl("/")
  );
  await waitForPage(taskUrl, friendCookie, (html) =>
    html.includes("最近一次导入")
  );

  const friendLibrary = await (
    await fetch(serverUrl("/"), { headers: { cookie: friendCookie } })
  ).text();
  assert.match(friendLibrary, /new-tool/, "朋友自己的库里出现了导入的仓库");

  githubLogin = "owner";
  githubUserId = 42;
  const ownerAfter = await (
    await fetch(serverUrl("/"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.equal(
    countOccurrences(ownerAfter, "collection-card"),
    countOccurrences(ownerBefore, "collection-card"),
    "站主的收藏数量没有被朋友的导入改变"
  );
});

test("好朋友的收藏只显示别人公开的、且自己还没收藏过的项目", async () => {
  const ownerCookie = await login();
  await ensureMainCollection(ownerCookie);

  githubLogin = "sharer";
  githubUserId = 66;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=sharer&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  // 朋友收藏一个站主也有的仓库，再收藏一个站主没有的
  await collectRepository(
    friendCookie,
    "https://github.com/openai/openai-node"
  );
  await collectRepository(
    friendCookie,
    "https://github.com/example/error-tool"
  );

  githubLogin = "owner";
  githubUserId = 42;
  const friendsPage = await (
    await fetch(serverUrl("/friends"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.match(friendsPage, /error-tool/, "朋友独有的收藏出现在这里");
  assert.doesNotMatch(
    friendsPage,
    /openai-node/,
    "站主自己已经收藏过的仓库不再重复展示"
  );
  assert.match(friendsPage, /我也收藏/);

  // 朋友把分享关掉，页面立刻空了
  await fetch(serverUrl("/settings/sharing"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams({ shared: "0" }),
    redirect: "manual",
  });
  const afterOptOut = await (
    await fetch(serverUrl("/friends"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.doesNotMatch(afterOptOut, /error-tool/);
  assert.match(afterOptOut, /还没有人公开收藏/);
});

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function serverOrigin(): string {
  return serverUrl("/").origin;
}

test("侧栏菜单可以改名、加子分类、删分类，兜底分类删不掉", async () => {
  const sessionCookie = await login();
  const post = async (
    pathname: string,
    fields: Record<string, string>
  ): Promise<Response> =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ ...fields, returnTo: "/" }),
      redirect: "manual",
    });

  const added = await post("/settings/categories/add", { name: "待删分类" });
  assert.equal(added.status, 303);
  assert.equal(added.headers.get("location"), "/", "从侧栏加完回收藏库");

  const categoryNames = async () =>
    (await homeData(sessionCookie)).categories.map((category) => category.name);
  const categoryId = (await homeData(sessionCookie)).categories.find(
    (category) => category.name === "待删分类"
  )?.id;
  assert.ok(categoryId);

  const renamed = await post("/settings/categories/rename", {
    categoryId,
    name: "改过名的分类",
  });
  assert.equal(renamed.status, 303);
  assert.ok((await categoryNames()).includes("改过名的分类"));

  // 兜底分类不能删，并且就地在首页说明原因
  const blocked = await post("/settings/categories/delete", {
    categoryId: "other",
  });
  assert.equal(blocked.status, 400);
  assert.match(
    readHomeData(await blocked.text()).notice ?? "",
    /「其他」是兜底分类/
  );

  const deleted = await post("/settings/categories/delete", { categoryId });
  assert.equal(deleted.status, 303);
  assert.ok(!(await categoryNames()).includes("改过名的分类"));
});

test("把收藏拖到别的分类后，分类立刻变了", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const collectionId = (await homeItem(sessionCookie, "openai-node"))?.id;
  assert.ok(collectionId);

  const moved = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ categoryId: "design", returnTo: "/" }),
      redirect: "manual",
    }
  );
  assert.equal(moved.status, 303);

  assert.equal(
    (await collectionState(sessionCookie, collectionId)).item.cat,
    "design"
  );

  // 预览栏「⋯」里移分类：要的是新数据，不整页跳转
  const viaPreview = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
        "x-hotgithub-json": "1",
      },
      body: new URLSearchParams({ categoryId: "development" }),
    }
  );
  assert.equal(viaPreview.status, 200);
  const changed = (await viaPreview.json()) as { item: HomeTestItem };
  assert.equal(changed.item.cat, "development");
  assert.equal(changed.item.id, collectionId);

  const refusedJson = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
        "x-hotgithub-json": "1",
      },
      body: new URLSearchParams({ categoryId: "不存在" }),
    }
  );
  assert.equal(refusedJson.status, 400);
  assert.match(
    ((await refusedJson.json()) as { error: string }).error,
    /目标分类不存在/
  );

  const rejected = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ categoryId: "不存在", returnTo: "/" }),
      redirect: "manual",
    }
  );
  assert.equal(rejected.status, 400);
  assert.match(
    readHomeData(await rejected.text()).notice ?? "",
    /目标分类不存在/
  );
});

test("侧栏操作完停在原来的筛选上，删掉的分类不再留在筛选条件里", async () => {
  const sessionCookie = await login();
  const post = async (
    pathname: string,
    fields: Record<string, string>
  ): Promise<Response> =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });

  const renamed = await post("/settings/categories/rename", {
    categoryId: "ai-tools",
    name: "AI 与智能工具",
    returnTo: "/",
    returnQuery: "categoryId=ai-tools&sort=stars",
  });
  assert.equal(
    renamed.headers.get("location"),
    "/?categoryId=ai-tools&sort=stars",
    "改完名还停在原来那个分类和排序上"
  );

  const added = await post("/settings/categories/add", {
    name: "临时分类",
    returnTo: "/",
    returnQuery: "q=abc&language=Go",
  });
  assert.equal(added.headers.get("location"), "/?q=abc&language=Go");

  const temporaryId = (await homeData(sessionCookie)).categories.find(
    (category) => category.name === "临时分类"
  )?.id;
  assert.ok(temporaryId);
  const deleted = await post("/settings/categories/delete", {
    categoryId: temporaryId,
    returnTo: "/",
    returnQuery: `categoryId=${temporaryId}&sort=name`,
  });
  assert.equal(
    deleted.headers.get("location"),
    "/?sort=name",
    "刚删掉的分类不会继续留在筛选条件里"
  );

  // 回传的查询串只按白名单重建，塞别的东西进去不会变成跳转目标
  const evil = await post("/settings/categories/rename", {
    categoryId: "ai-tools",
    name: "AI 与智能工具",
    returnTo: "/",
    returnQuery: "categoryId=ai-tools&next=https://evil.example.com",
  });
  assert.equal(evil.headers.get("location"), "/?categoryId=ai-tools");
});

test("注册开关只有站主能看见、能改，朋友改不动", async () => {
  const ownerCookie = await login();
  githubLogin = "outsider";
  githubUserId = 55;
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

  const friendSettings = await (
    await fetch(serverUrl("/settings/data"), {
      headers: { cookie: friendCookie },
    })
  ).text();
  assert.doesNotMatch(friendSettings, /注册开关/, "朋友看不到这一段");
  assert.match(friendSettings, /分享我的收藏/, "分享开关是每个人自己的");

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
  assert.match(await forbidden.text(), /只有站主能改注册开关/);

  // 朋友那一下没生效：新账号照样能注册进来
  githubLogin = "newcomer";
  githubUserId = 56;
  const stillOpen = await fetch(
    serverUrl(
      `/auth/github/callback?code=newcomer&state=${await beginLogin()}`
    ),
    { redirect: "manual" }
  );
  assert.equal(stillOpen.status, 303, "注册开关没有被朋友改掉");

  const ownerSettings = await (
    await fetch(serverUrl("/settings/data"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.match(ownerSettings, /注册开关/, "站主看得到");

  githubLogin = "owner";
  githubUserId = 42;
});

test("业务导出只含自己的导入任务，朋友的导入任务不会混进来", async () => {
  const ownerCookie = await login();

  githubLogin = "exporter";
  githubUserId = 99;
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
  extraStarredRepositories = [
    {
      id: 905,
      fullName: "example/friend-only-tool",
      canonicalUrl: "https://github.com/example/friend-only-tool",
    },
  ];
  const previewId = requiredMatch(
    await (
      await fetch(serverUrl("/imports/preview"), {
        method: "POST",
        headers: { cookie: friendCookie },
      })
    ).text(),
    /name="previewId" value="([^"]+)"/u
  );
  extraStarredRepositories = [];
  await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  await waitForPage(serverUrl("/imports"), friendCookie, (html) =>
    html.includes("最近一次导入")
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

  githubLogin = "owner";
  githubUserId = 42;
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

  githubLogin = "exporter";
  githubUserId = 99;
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

  githubLogin = "owner";
  githubUserId = 42;
});

test("别人的导入任务看不到，也重试不了", async () => {
  const ownerCookie = await login();

  githubLogin = "victim";
  githubUserId = 101;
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
  failingImportRepository = true;
  extraStarredRepositories = [
    {
      id: 909,
      fullName: "example/victim-failing-tool",
      canonicalUrl: "https://github.com/example/victim-failing-tool",
    },
  ];
  const previewId = requiredMatch(
    await (
      await fetch(serverUrl("/imports/preview"), {
        method: "POST",
        headers: { cookie: friendCookie },
      })
    ).text(),
    /name="previewId" value="([^"]+)"/u
  );
  extraStarredRepositories = [];
  const started = await fetch(serverUrl("/imports/start"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ previewId }),
    redirect: "manual",
  });
  const friendTaskUrl = new URL(
    started.headers.get("location") ?? "/imports",
    serverUrl("/")
  );
  assert.ok(friendTaskUrl.searchParams.get("task"));
  const friendHtml = await waitForPage(
    friendTaskUrl,
    friendCookie,
    (html) =>
      html.includes("victim-failing-tool") && html.includes("最近一次导入")
  );

  githubLogin = "owner";
  githubUserId = 42;
  const ownerView = await (
    await fetch(friendTaskUrl, { headers: { cookie: ownerCookie } })
  ).text();
  assert.doesNotMatch(
    ownerView,
    /victim-failing-tool/,
    "拿到朋友的任务编号也看不到朋友的导入任务"
  );

  const friendItemId = requiredMatch(
    friendHtml,
    /victim-failing-tool<\/strong>.*?\/imports\/items\/(\d+)\/retry/u
  );
  const ownerRetry = await fetch(
    serverUrl(`/imports/items/${friendItemId}/retry`),
    {
      method: "POST",
      headers: { cookie: ownerCookie },
      redirect: "manual",
    }
  );
  assert.equal(ownerRetry.status, 400, "朋友的导入项不能由别人重试");

  githubLogin = "victim";
  githubUserId = 101;
  const friendAfter = await (
    await fetch(friendTaskUrl, { headers: { cookie: friendCookie } })
  ).text();
  assert.equal(
    requiredMatch(
      friendAfter,
      /victim-failing-tool<\/strong>.*?已重试 (\d)\/3 次/u
    ),
    "0",
    "朋友那一项的重试次数没有被别人动过"
  );

  githubLogin = "owner";
  githubUserId = 42;
  failingImportRepository = false;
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
  const legacyTaskUrl = serverUrl("/imports?task=legacy-failed-task");
  const retryLegacy = (cookie: string) =>
    fetch(serverUrl(`/imports/items/${legacyItemId}/retry`), {
      method: "POST",
      headers: { cookie },
      redirect: "manual",
    });
  // 先登录站主：空库里第一个注册的账号才是站主
  const ownerCookie = await login();

  githubLogin = "exporter";
  githubUserId = 99;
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
  assert.doesNotMatch(
    await (
      await fetch(legacyTaskUrl, { headers: { cookie: friendCookie } })
    ).text(),
    /single-user-failing-tool/,
    "朋友看不到站主的老导入任务"
  );
  assert.equal(
    (await retryLegacy(friendCookie)).status,
    400,
    "朋友重试不了站主的老导入项"
  );

  githubLogin = "owner";
  githubUserId = 42;
  assert.match(
    await (
      await fetch(legacyTaskUrl, { headers: { cookie: ownerCookie } })
    ).text(),
    /single-user-failing-tool/,
    "站主看得到自己的老导入任务"
  );
  // 让重试后的那次读取照样失败，后台不会往站主收藏库里写东西
  failingImportRepository = true;
  assert.equal(
    (await retryLegacy(ownerCookie)).status,
    303,
    "站主能重试自己的老导入项"
  );
  await waitForPage(legacyTaskUrl, ownerCookie, (html) =>
    html.includes("已重试 1/3 次")
  );
  failingImportRepository = false;
});

test("别人的导入预览不能替他开始导入", async () => {
  const ownerCookie = await login();

  githubLogin = "previewer";
  githubUserId = 102;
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
  const friendPreviewId = requiredMatch(
    await (
      await fetch(serverUrl("/imports/preview"), {
        method: "POST",
        headers: { cookie: friendCookie },
      })
    ).text(),
    /name="previewId" value="([^"]+)"/u
  );

  githubLogin = "owner";
  githubUserId = 42;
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

  githubLogin = "previewer";
  githubUserId = 102;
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

  githubLogin = "owner";
  githubUserId = 42;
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

  githubLogin = "previewer";
  githubUserId = 102;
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

  githubLogin = "owner";
  githubUserId = 42;
  const first = await startLegacy(ownerCookie);
  assert.equal(first.status, 303, "站主能开始自己的老导入预览");
  const second = await startLegacy(ownerCookie);
  assert.equal(
    second.headers.get("location"),
    first.headers.get("location"),
    "重复点确认还是同一个导入任务"
  );
});

test("侧栏每个分类显示自己的颜色和图标，可以在分类设置里修改", async () => {
  const ownerCookie = await login();
  const post = (pathname: string, fields: Record<string, string>) =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie: ownerCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });
  // 首页分类条用的颜色和图标（图标由服务器画好跟着数据走）
  const appearanceOf = async (
    match: (category: { id: string; name: string }) => boolean
  ) => {
    const category = (await homeData(ownerCookie)).categories.find(match);
    assert.ok(category);
    assert.match(category.svg, /^<svg /u);
    return [category.color, category.icon];
  };
  const byId = (id: string) => (category: { id: string }) => category.id === id;
  const byName = (name: string) => (category: { name: string }) =>
    category.name === name;

  assert.deepEqual(await appearanceOf(byId("ai-tools")), [
    "violet",
    "sparkles",
  ]);
  assert.deepEqual(await appearanceOf(byId("other")), ["gray", "folder"]);

  const changed = await post("/settings/categories/appearance", {
    categoryId: "ai-tools",
    color: "teal",
    icon: "globe",
  });
  assert.equal(changed.status, 303);
  assert.deepEqual(await appearanceOf(byId("ai-tools")), ["teal", "globe"]);

  const rejected = await post("/settings/categories/appearance", {
    categoryId: "ai-tools",
    color: "neon",
    icon: "globe",
  });
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /颜色不在色板里/);

  const settings = await (
    await fetch(serverUrl("/settings/categories"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  for (const color of categoryColors) {
    assert.match(
      settings,
      new RegExp(`name="color" value="${color}"`),
      `设置页可以选 ${color}`
    );
  }
  for (const icon of categoryIcons) {
    assert.match(
      settings,
      new RegExp(`name="icon" value="${icon}"`),
      `设置页可以选 ${icon}`
    );
  }

  await post("/settings/categories/add", {
    name: "播客与音频",
    parentId: "",
    color: "pink",
    icon: "music",
  });
  assert.deepEqual(await appearanceOf(byName("播客与音频")), ["pink", "music"]);

  // 颜色选「自动」：由系统从色板里配，图标照用户选的
  await post("/settings/categories/add", {
    name: "有声书",
    parentId: "",
    color: "",
    icon: "book",
  });
  const [autoColor, autoIcon] = await appearanceOf(byName("有声书"));
  assert.ok(
    categoryColors.some((color) => color === autoColor),
    "自动配的颜色来自色板"
  );
  assert.equal(autoIcon, "book");

  // 收回改动，免得影响后面的测试
  await post("/settings/categories/appearance", {
    categoryId: "ai-tools",
    color: "violet",
    icon: "sparkles",
  });
});

test("色板里的每个颜色在设计令牌和样式表里都有对应", async () => {
  const tokens = await (await fetch(serverUrl("/assets/tokens.css"))).text();
  const styles = await (await fetch(serverUrl("/assets/app.css"))).text();
  const paper = await (await fetch(serverUrl("/assets/paper.css"))).text();
  for (const color of categoryColors) {
    assert.match(tokens, new RegExp(`--colors-category-${color}:`), color);
    assert.match(styles, new RegExp(`\\.tone-${color}\\b`), color);
    assert.match(paper, new RegExp(`\\.tone-${color}\\b`), `首页 ${color}`);
  }
  // 反过来：规范里增删了颜色，代码里的色板名单也得跟着改，否则这里报错
  const tokenColors = [...tokens.matchAll(/--colors-category-([a-z]+):/gu)].map(
    (match) => match[1]
  );
  assert.deepEqual(tokenColors.sort(), [...categoryColors].sort());
});

test("封面图片层垫着不透明的白纸：带透明区域的图不会透出底下的星图", async () => {
  const tokens = await (await fetch(serverUrl("/assets/tokens.css"))).text();
  assert.match(
    tokens,
    /--colors-paper-raised: #[\da-f]{6};/iu,
    "纸色本身不透明"
  );
  // 首页的墙和预览栏用 home.css，朋友页、归档页的卡片用 app.css
  for (const file of ["home.css", "app.css"]) {
    const styles = await (await fetch(serverUrl(`/assets/${file}`))).text();
    const rule = /^\.cover-photo \{[^}]*\}/mu.exec(styles)?.[0] ?? "";
    assert.match(
      rule,
      /\n {2}background: var\(--colors-paper-raised\);/u,
      file
    );
  }
});

test("首页把本人在用的收藏整份嵌进页面：预览栏要的内容都在，脚本、样式、字体由本站给", async () => {
  const ownerCookie = await login();
  await ensureMainCollection(ownerCookie);
  const response = await fetch(serverUrl("/"), {
    headers: { cookie: ownerCookie },
  });
  const html = await response.text();
  const data = readHomeData(html);
  const item = data.items.find((entry) => entry.name === "openai-node");
  assert.ok(item);
  assert.equal(item.owner, "openai");
  assert.equal(item.lang, "TypeScript");
  assert.equal(item.url, "https://github.com/openai/openai-node");
  assert.ok(item.one.length > 0);
  assert.ok(Date.parse(item.at) > 0);
  assert.equal(data.viewer.isOwner, true);
  // 页面架子：输入框、分类条、时间轴、封面墙、预览栏，脚本和样式都是本站的
  for (const id of [
    "q",
    "cats",
    "subcats",
    "timeline",
    "wall",
    "inspector",
    "me",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`, "u"), id);
  }
  assert.match(html, /href="\/assets\/paper\.css\?v=/u);
  assert.match(html, /href="\/assets\/home\.css\?v=/u);
  assert.doesNotMatch(html, / style(?==")/u, "页面安全策略不许写行内样式");
  // 收藏里就算写了 </script> 也关不掉数据那一段
  assert.equal(
    countOccurrences(html, "</script>"),
    2,
    "只有模块脚本和数据两段"
  );

  // 首页脚本按版本号地址给，互相引用的模块一起换
  const version = requiredMatch(
    html,
    /src="\/assets\/([a-z0-9]+)\/home\/main\.js"/u
  );
  for (const name of ["main", "search", "timecue", "wall", "inspector"]) {
    const script = await fetch(serverUrl(`/assets/${version}/home/${name}.js`));
    assert.equal(script.status, 200, name);
    assert.match(script.headers.get("content-type") ?? "", /javascript/u);
    assert.match(script.headers.get("cache-control") ?? "", /immutable/u);
  }
  const font = await fetch(serverUrl("/assets/fonts/Geist-latin.woff2"));
  assert.equal(font.status, 200);
  assert.equal(font.headers.get("content-type"), "font/woff2");
  assert.equal(
    (
      await fetch(serverUrl(`/assets/${version}/home/nope.js`), {
        headers: { cookie: ownerCookie },
      })
    ).status,
    404
  );
});

test("好朋友的收藏和归档也用同一种卡片，各自原来的按钮还在", async () => {
  const ownerCookie = await login();
  const store = openCatalog(databasePath);
  const wasOpen = store.isRegistrationOpen();
  store.setRegistrationOpen(true);
  const friend = store.resolveUser({
    githubId: 140,
    login: "card-friend",
    name: "卡片朋友",
    avatarUrl: null,
  });
  store.setRegistrationOpen(wasOpen);
  assert.equal(friend.status, "ok");
  if (friend.status !== "ok") return;
  store.setSharesCollections(friend.user.id, true);
  store.close();
  seedCollections("card-friend", "friend-card-tool", 1);
  seedCollections("owner", "archive-card-tool", 1);

  const friends = await (
    await fetch(serverUrl("/friends?q=friend-card"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  const friendCard = cardWith(friends, "friend-card-tool-1");
  assert.match(
    friendCard,
    /class="cover-star tone-[a-z]+ card-cover" aria-hidden="true"><svg class="constellation"/u
  );
  assert.match(friendCard, /卡片朋友 收藏的/u);
  assert.match(friendCard, /我也收藏/u);
  assert.match(
    friendCard,
    /<h2><a href="https:\/\/github\.com\/example\/friend-card-tool-1"/u
  );
  const friendTag = requiredMatch(
    friendCard,
    /<a class="tag" href="(\/friends\?[^"]+)"/u
  );
  assert.equal(
    [...new URL(htmlDecode(friendTag), serverUrl("/")).searchParams].length,
    1,
    "好朋友页的标签只按这一个标签筛"
  );
  assert.doesNotMatch(friendCard, /data-collection-id/u, "别人的收藏不能拖");

  const collectionId = (await homeItem(ownerCookie, "archive-card-tool-1"))?.id;
  assert.ok(collectionId);
  const archived = await fetch(
    serverUrl(`/collections/${collectionId}/archive`),
    {
      method: "POST",
      headers: { cookie: ownerCookie },
      redirect: "manual",
    }
  );
  assert.equal(archived.status, 303);
  const archive = await (
    await fetch(serverUrl("/archive"), { headers: { cookie: ownerCookie } })
  ).text();
  const archiveCard = cardWith(archive, "archive-card-tool-1");
  assert.match(
    archiveCard,
    /class="cover-star tone-[a-z]+ card-cover" aria-hidden="true"><svg class="constellation"/u
  );
  assert.match(archiveCard, /恢复收藏/u);
  assert.match(archiveCard, /<span class="tag">/u, "标签照样显示");
  assert.doesNotMatch(
    archiveCard,
    /<a [^>]*href="\/(?:collections|\?)/u,
    "归档的收藏点不进详情，标签也不链到收藏库"
  );
});

/** 结果网格里卡片的收藏编号，按页面上的先后顺序 */
function gridCardIds(html: string): string[] {
  return [
    ...html.matchAll(
      /<article class="collection-card[^"]*"[^>]*data-collection-id="(\d+)"/gu
    ),
  ].map((match) => match[1] ?? "");
}

function htmlDecode(value: string): string {
  return value.replaceAll("&amp;", "&");
}

/** 链接里的查询条件，去掉分批用的 limit */
function pairsOf(href: string): string[][] {
  return [...new URL(htmlDecode(href), serverUrl("/")).searchParams]
    .filter(([key]) => key !== "limit")
    .map(([key, value]) => [key, value]);
}

test("好朋友页的标签面板按全部公开收藏数次数，点了在好朋友页里筛（首页不再有标签面板）", async () => {
  const store = openCatalog(databasePath);
  const wasOpen = store.isRegistrationOpen();
  store.setRegistrationOpen(true);
  const created = store.resolveUser({
    githubId: 160,
    login: "tag-counter",
    name: null,
    avatarUrl: null,
  });
  store.setRegistrationOpen(wasOpen);
  store.close();
  assert.equal(created.status, "ok");
  seedCollections("tag-counter", "write-tool", 3, {
    usage: ["写作"],
    tech: ["Go"],
  });
  seedCollections("tag-counter", "translate-tool", 2, {
    // 故意把「排版」写在「翻译」前面：次数一样时要靠按名字排才对得上
    usage: ["排版", "翻译", "写作"],
    tech: ["Rust"],
  });
  seedCollections("tag-counter", "draw-tool", 1, {
    usage: ["绘图"],
    tech: ["Go"],
  });
  const cookie = await loginAs("tag-counter", 160);
  const panel = async (path: string, query = "") =>
    (
      await fetch(serverUrl(`${path}?${query}`), {
        headers: { cookie, "x-hotgithub-partial": "tags" },
      })
    ).text();
  const options = (html: string, kind: "usageTag" | "techTag") =>
    [
      ...requiredMatch(
        html,
        new RegExp(
          `(<section class="tag-filter-section" data-kind="${kind}">[\\s\\S]*?</section>)`,
          "u"
        )
      ).matchAll(
        /<a class="tag-option([^"]*)" href="([^"]+)"[^>]*>([^<]+)<span class="tag-option-count">(\d+)<\/span>/gu
      ),
    ].map((match) => ({
      selected: (match[1] ?? "").includes("is-selected"),
      href: htmlDecode(match[2] ?? ""),
      label: (match[3] ?? "").trim(),
      count: Number(match[4]),
    }));

  // 好朋友页：面板按全部公开收藏统计，筛得一个不剩时标签也还在
  const sharerStore = openCatalog(databasePath);
  sharerStore.setRegistrationOpen(true);
  const sharer = sharerStore.resolveUser({
    githubId: 161,
    login: "tag-sharer",
    name: null,
    avatarUrl: null,
  });
  sharerStore.setRegistrationOpen(wasOpen);
  assert.equal(sharer.status, "ok");
  if (sharer.status === "ok") {
    sharerStore.setSharesCollections(sharer.user.id, true);
  }
  sharerStore.close();
  seedCollections("tag-sharer", "shared-tag-tool", 2, {
    usage: ["共享独有标签"],
    tech: ["Elixir"],
  });
  const friendsPanel = await panel(
    "/friends",
    "q=%E6%B2%A1%E6%9C%89%E8%BF%99%E7%A7%8D%E9%A1%B9%E7%9B%AE"
  );
  const shared = options(friendsPanel, "usageTag").find(
    ({ label }) => label === "共享独有标签"
  );
  assert.equal(shared?.count, 2, "好朋友页按全部公开收藏数次数");
  assert.match(shared?.href ?? "", /^\/friends\?/u, "点了在好朋友页里筛选");
});

/** 用搜索找到某个项目的收藏编号 */
async function collectionIdOf(cookie: string, name: string): Promise<string> {
  const item = await homeItem(cookie, name);
  assert.ok(item, `首页数据里找不到 ${name}`);
  return String(item.id);
}

test("手机框架：首页以外的页面都有底部导航，当前页标出来；顶栏搜索按钮能找到搜索框；设置页能退出登录", async () => {
  const ownerCookie = await login();
  await ensureMainCollection(ownerCookie);
  // 首页换成了自己的顶栏（我的 / 朋友 / 头像菜单），这里查的是其余各页
  const pages: Array<[string, string]> = [
    ["/friends", "/friends"],
    ["/imports", "/imports"],
    ["/archive", "/archive"],
    ["/settings/data", "/settings/data"],
    ["/settings/categories", "/settings/data"],
  ];
  for (const [path, current] of pages) {
    const html = await (
      await fetch(serverUrl(path), { headers: { cookie: ownerCookie } })
    ).text();
    const tabbar = requiredMatch(
      html,
      /(<nav class="mobile-tabbar"[\s\S]*?<\/nav>)/u
    );
    const links = [...tabbar.matchAll(/<a [^>]*href="([^"]+)"/gu)].map(
      (match) => match[1]
    );
    assert.deepEqual(
      links,
      ["/", "/friends", "/imports", "/archive", "/settings/data"],
      `${path} 的底部导航五项齐全`
    );
    assert.match(
      tabbar,
      new RegExp(
        `<a [^>]*href="${escapeRegex(current)}"[^>]*aria-current="page"`,
        "u"
      ),
      `${path} 的底部导航标出当前页`
    );
    assert.equal(countOccurrences(tabbar, 'aria-current="page"'), 1);
    const searchHref = path === "/friends" ? "/friends#search" : "/#search";
    assert.match(
      html,
      new RegExp(
        `<a class="[^"]*\\bmobile-search\\b[^"]*" href="${escapeRegex(searchHref)}"`,
        "u"
      ),
      `${path} 的顶栏有搜索按钮，好朋友页搜好朋友的`
    );
  }

  const home = await (
    await fetch(serverUrl("/"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.match(
    home,
    /<input class="finder-input" id="q"/u,
    "搜索按钮的落点就是输入框"
  );

  const settings = await (
    await fetch(serverUrl("/settings/data"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.match(
    requiredMatch(settings, /(<main class="content-main">[\s\S]*<\/main>)/u),
    /<form action="\/logout" method="post">/u,
    "手机上侧栏收起来了，设置页里也能退出登录"
  );
  assert.match(
    settings,
    /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/u,
    "让页面能避开手机底部的横条"
  );
});

test("上传封面：墙上和预览栏换成这张图；图片地址带版本号、长期缓存，只有能看这条收藏的人拿得到；恢复默认后回到星图", async () => {
  const ownerCookie = await login();
  seedCollections("owner", "cover-tool", 1);
  const id = await collectionIdOf(ownerCookie, "cover-tool-1");
  const page = async (url: string, cookie = ownerCookie) =>
    (await fetch(serverUrl(url), { headers: { cookie } })).text();
  const upload = (file: Blob, name: string) => {
    const form = new FormData();
    form.append("cover", file, name);
    return fetch(serverUrl(`/collections/${id}/cover`), {
      method: "POST",
      headers: { cookie: ownerCookie },
      body: form,
      redirect: "manual",
    });
  };
  const png = await sharp({
    create: {
      width: 1600,
      height: 900,
      channels: 3,
      background: { r: 204, g: 51, b: 102 },
    },
  })
    .png()
    .toBuffer();

  // 预览栏「⋯」靠这份情况决定给不给「恢复默认封面」
  const before = await collectionState(ownerCookie, Number(id));
  assert.ok(!before.cover.sources.includes("upload"), "还没上传时没有恢复默认");
  assert.equal(before.item.cover, null);
  assert.match(
    requiredMatch(await page("/"), /"coverUpload":\{"accept":"([^"]+)"/u),
    /^image\//u,
    "选图片的框只认图片"
  );

  const uploaded = await upload(
    new Blob([png], { type: "image/png" }),
    "cover.png"
  );
  assert.equal(uploaded.status, 303);
  assert.equal(uploaded.headers.get("location"), `/?open=${id}`);

  const src = (await homeItem(ownerCookie, "cover-tool-1"))?.cover ?? "";
  assert.match(src, new RegExp(`^/covers/${id}\\?v=[0-9a-f]+$`, "u"));

  const image = await fetch(serverUrl(src), {
    headers: { cookie: ownerCookie },
  });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/webp");
  assert.match(image.headers.get("cache-control") ?? "", /immutable/u);
  const bytes = new Uint8Array(await image.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(8, 12)), "WEBP");

  const after = await collectionState(ownerCookie, Number(id));
  assert.equal(after.item.cover, src, "预览栏的大封面也换了");
  assert.equal(after.cover.sources[0], "upload", "「⋯」里出现恢复默认封面");

  // 预览栏里上传：要的是新数据，不整页跳转
  const jsonForm = new FormData();
  jsonForm.append("cover", new Blob([png], { type: "image/png" }), "again.png");
  const viaPreview = await fetch(serverUrl(`/collections/${id}/cover`), {
    method: "POST",
    headers: { cookie: ownerCookie, "x-hotgithub-json": "1" },
    body: jsonForm,
  });
  assert.equal(viaPreview.status, 200);
  const fresh = (await viaPreview.json()) as {
    item: HomeTestItem;
    cover: { sources: string[] };
  };
  assert.match(fresh.item.cover ?? "", new RegExp(`^/covers/${id}\\?v=`, "u"));
  assert.equal(fresh.cover.sources[0], "upload");

  assert.equal((await fetch(serverUrl(src))).status, 401, "没登录拿不到");
  const store = openCatalog(databasePath);
  const wasOpen = store.isRegistrationOpen();
  store.setRegistrationOpen(true);
  store.resolveUser({
    githubId: 180,
    login: "cover-stranger",
    name: null,
    avatarUrl: null,
  });
  store.setRegistrationOpen(wasOpen);
  const owner = store.listUsers().find((user) => user.login === "owner");
  assert.ok(owner);
  const ownerShared = owner.sharesCollections;
  store.setSharesCollections(owner.id, false);
  const strangerCookie = await loginAs("cover-stranger", 180);
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: strangerCookie } }))
      .status,
    404,
    "别人没公开的收藏，封面也拿不到"
  );
  store.setSharesCollections(owner.id, true);
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: strangerCookie } }))
      .status,
    200,
    "公开了就能在好朋友页看到封面"
  );
  const strangerForm = new FormData();
  strangerForm.append("cover", new Blob([png], { type: "image/png" }), "x.png");
  for (const [url, body] of [
    [`/collections/${id}/cover`, strangerForm],
    [`/collections/${id}/cover/remove`, undefined],
  ] as const) {
    const attempt = await fetch(serverUrl(url), {
      method: "POST",
      headers: { cookie: strangerCookie },
      ...(body ? { body } : {}),
      redirect: "manual",
    });
    assert.equal(attempt.status, 404, `别人改不了我的封面：${url}`);
  }
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: ownerCookie } })).status,
    200,
    "我的封面还在"
  );
  store.setSharesCollections(owner.id, ownerShared);
  store.close();

  const notImage = await upload(
    new Blob(["不是图片"], { type: "text/plain" }),
    "a.txt"
  );
  assert.equal(notImage.status, 400);
  assert.match(
    readHomeData(await notImage.text()).notice ?? "",
    /不是能识别的图片/u
  );

  const removed = await fetch(serverUrl(`/collections/${id}/cover/remove`), {
    method: "POST",
    headers: { cookie: ownerCookie },
    redirect: "manual",
  });
  assert.equal(removed.status, 303);
  assert.equal(
    (await homeItem(ownerCookie, "cover-tool-1"))?.cover,
    null,
    "恢复默认后回到星图封面"
  );
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: ownerCookie } })).status,
    404
  );
});

test("业务导出只记封面来源，不带图片数据", async () => {
  const ownerCookie = await login();
  seedCollections("owner", "export-cover-tool", 1);
  const id = await collectionIdOf(ownerCookie, "export-cover-tool-1");
  const form = new FormData();
  form.append(
    "cover",
    new Blob(
      [
        await sharp({
          create: {
            width: 1280,
            height: 640,
            channels: 3,
            background: { r: 34, g: 170, b: 102 },
          },
        })
          .png()
          .toBuffer(),
      ],
      { type: "image/png" }
    ),
    "cover.png"
  );
  await fetch(serverUrl(`/collections/${id}/cover`), {
    method: "POST",
    headers: { cookie: ownerCookie },
    body: form,
    redirect: "manual",
  });
  const exported = (await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: ownerCookie },
    })
  ).json()) as { covers?: Array<Record<string, unknown>> };
  assert.deepEqual(
    exported.covers?.find((cover) => cover.collectionId === Number(id)),
    { collectionId: Number(id), source: "upload" },
    "只记哪条收藏用的是哪种封面"
  );
});

async function loginAs(login: string, githubId: number): Promise<string> {
  githubLogin = login;
  githubUserId = githubId;
  try {
    return cookiePair(
      (
        await fetch(
          serverUrl(
            `/auth/github/callback?code=${login}&state=${await beginLogin()}`
          ),
          { redirect: "manual" }
        )
      ).headers.get("set-cookie")
    );
  } finally {
    githubLogin = "owner";
    githubUserId = 42;
  }
}

test("原生表单可给草稿和收藏增删标签并编辑收藏简介", async () => {
  const cookie = await loginAs("collection-editor", 9181);
  const other = await loginAs("collection-edit-other", 9182);
  const name = "no-cover-editable";
  const get = async (pathname: string) =>
    (await fetch(serverUrl(pathname), { headers: { cookie } })).text();
  const post = (
    pathname: string,
    fields: Record<string, string>,
    headers: Record<string, string> = { cookie }
  ) =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers,
      body: new URLSearchParams(fields),
      redirect: "manual",
    });
  const origin = serverOrigin();
  const foreignOrigin = "https://foreign.example";
  const preview = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: { cookie },
    body: new URLSearchParams({
      repositoryUrl: `https://github.com/example/${name}`,
    }),
  });
  const draftHtml = await waitForOrganized(preview, cookie);
  assert.match(draftHtml, /<textarea[^>]*name="usageTagAdded"/u);
  assert.match(draftHtml, /<textarea[^>]*name="techTagAdded"/u);
  const saveDraft = requiredMatch(
    draftHtml,
    /action="(\/drafts\/[^"]+\/save)" method="post"/u
  );
  const draftFields = {
    categoryId: "ai-tools",
    usageTagAdded: "草稿手写标签",
    techTagAdded: "SQLite",
  };
  assert.equal((await post(saveDraft, draftFields, {})).status, 401);
  assert.equal(
    (await post(saveDraft, draftFields, { cookie, origin: foreignOrigin }))
      .status,
    403
  );
  assert.equal(
    (await post(saveDraft, { ...draftFields, usageTagAdded: "长".repeat(13) }))
      .status,
    400
  );
  assert.equal((await post(saveDraft, draftFields)).status, 303);

  const id = await collectionIdOf(cookie, name);
  const editAction = `/collections/${id}/edit`;
  const itemNow = async () => (await collectionState(cookie, Number(id))).item;
  const before = await itemNow();
  assert.deepEqual(before.utags, ["草稿手写标签"]);
  assert.deepEqual(before.ttags, ["SQLite"]);
  assert.match(before.one, /^自动整理/u);
  const fields = {
    oneLine: "手写 <协作> 简介",
    usageTagAdded: " 团队   文档 \n更新记录",
    techTag: "SQLite",
    techTagAdded: "Rust",
  };
  assert.equal((await post(editAction, fields, {})).status, 401);
  assert.equal(
    (await post(editAction, fields, { cookie: other, origin })).status,
    404
  );
  assert.equal(
    (await post(editAction, fields, { cookie, "sec-fetch-site": "cross-site" }))
      .status,
    403
  );
  const blank = await post(editAction, { ...fields, oneLine: "  " });
  assert.equal(blank.status, 400);
  assert.match(readHomeData(await blank.text()).notice ?? "", /简介不能为空/);
  // 预览栏里改：出错时回 JSON 的原因，表单里刚写的留在页面上不丢
  const blankJson = await post(
    editAction,
    { ...fields, oneLine: "  " },
    { cookie, "x-hotgithub-json": "1" }
  );
  assert.equal(blankJson.status, 400);
  assert.match(
    ((await blankJson.json()) as { error: string }).error,
    /简介不能为空/
  );
  assert.equal(
    (await post(editAction, { ...fields, oneLine: "长".repeat(41) })).status,
    400
  );
  assert.equal(
    (await post(editAction, { ...fields, techTagAdded: "  " })).status,
    400
  );
  assert.equal(
    (await post(editAction, { ...fields, techTagAdded: "t".repeat(21) }))
      .status,
    400
  );
  assert.notEqual((await itemNow()).one, fields.oneLine, "没存成的不改");

  const saved = await post(editAction, fields, { cookie, origin });
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get("location"), `/?open=${id}&saved=1`);
  const edited = await itemNow();
  assert.equal(edited.one, "手写 <协作> 简介");
  assert.deepEqual(edited.utags, ["团队 文档", "更新记录"]);
  assert.deepEqual(edited.ttags, ["SQLite", "Rust"]);
  assert.equal((await homeItem(cookie, name))?.one, "手写 <协作> 简介");

  const viaPreview = await post(
    editAction,
    { oneLine: "预览栏里改的", usageTag: "团队 文档", techTag: "Rust" },
    { cookie, "x-hotgithub-json": "1" }
  );
  assert.equal(viaPreview.status, 200);
  const changed = (await viaPreview.json()) as { item: HomeTestItem };
  assert.equal(changed.item.one, "预览栏里改的");
  assert.deepEqual(changed.item.utags, ["团队 文档"]);
  assert.deepEqual(changed.item.ttags, ["Rust"]);

  const reorganized = await fetch(serverUrl(`/collections/${id}/reorganize`), {
    method: "POST",
    headers: { cookie },
  });
  const newDraft = await waitForOrganized(reorganized, cookie);
  assert.equal((await itemNow()).one, "预览栏里改的", "确认之前不替换");
  const confirm = requiredMatch(
    newDraft,
    /action="(\/drafts\/[^"]+\/save)" method="post"/u
  );
  assert.equal(
    (
      await post(confirm, {
        categoryId: "ai-tools",
        usageTag: "AI 开发",
        techTag: "TypeScript",
      })
    ).status,
    303
  );
  const after = await itemNow();
  assert.match(after.one, /自动整理 no-cover-editable 项目/u);
  assert.deepEqual(after.utags, ["AI 开发"]);
});

/** 取出页面里某个项目的那一行（紧凑列表） */
function rowWith(html: string, name: string): string {
  const title = new RegExp(`<h2><a [^>]*>${escapeRegex(name)}</a></h2>`, "u");
  const row = html
    .split('<article class="collection-row')
    .slice(1)
    .find((part) => title.test(part));
  assert.ok(row, `页面里找不到 ${name} 那一行`);
  return row.split("</article>")[0] ?? "";
}

/** 取出页面里某个项目的那张卡片 */
function cardWith(html: string, name: string): string {
  const title = new RegExp(
    `<h2>(?:<a [^>]*>)?${escapeRegex(name)}(?:</a>)?</h2>`,
    "u"
  );
  const card = html
    .split('<article class="collection-card')
    .slice(1)
    .find((part) => title.test(part));
  assert.ok(card, `页面里找不到 ${name} 的卡片`);
  return card.split("</article>")[0] ?? "";
}

// 造出来的仓库编号接着往后排，不和别的测试撞
let seededCount = 0;

/** 直接用收藏数据模块给某人造几条收藏，按顺序先后收进来；返回项目名 */
function seedCollections(
  login: string,
  prefix: string,
  count: number,
  tags: { usage: string[]; tech: string[] } = {
    usage: ["AI 开发", "批量造数", "测试样本", "卡片展示"],
    tech: ["Go", "SQLite"],
  }
): string[] {
  const store: CatalogStore = openCatalog(databasePath);
  try {
    const owner = store.listUsers().find((user) => user.login === login);
    assert.ok(owner, `找不到用户 ${login}`);
    const catalog = store.forUser(owner.id);
    const base = 3000 + seededCount;
    return Array.from({ length: count }, (_, index) => {
      const name = `${prefix}-${index + 1}`;
      const draft = catalog.createDraft(
        repositorySnapshot(base + index, name, "Go")
      );
      catalog.saveDraftOrganization(draft.id, {
        oneLine: `${name} 的中文用途`,
        detailedSummary: `${name} 的详细说明。`,
        capabilities: ["能力一"],
        scenarios: ["场景一"],
        categoryId: "ai-tools",
        usageTags: tags.usage,
        techTags: tags.tech,
        newCategorySuggestion: null,
      });
      catalog.confirmDraft({
        id: draft.id,
        categoryId: "ai-tools",
        usageTags: tags.usage,
        techTags: tags.tech,
      });
      seededCount += 1;
      return name;
    });
  } finally {
    store.close();
  }
}

test("收藏入库后后台取项目自带封面：有就换成图片封面，没有就留星图，下载失败不影响收藏并记下原因；用的是收藏主人自己的 GitHub 授权", async () => {
  const ownerCookie = await login();
  for (const name of [
    "own-cover-manual",
    "no-cover-manual",
    "broken-cover-manual",
  ]) {
    await collectRepository(ownerCookie, `https://github.com/example/${name}`);
  }
  const idOf = async (name: string) =>
    Number(await collectionIdOf(ownerCookie, name));

  const own = await waitForCoverTask(await idOf("own-cover-manual"));
  assert.equal(own.status, "saved");
  const src = (await homeItem(ownerCookie, "own-cover-manual"))?.cover ?? "";
  assert.match(
    src,
    new RegExp(`^/covers/${own.collectionId}\\?v=`, "u"),
    "墙上换成了项目自带的封面"
  );
  const image = await fetch(serverUrl(src), {
    headers: { cookie: ownerCookie },
  });
  const metadata = await sharp(
    new Uint8Array(await image.arrayBuffer())
  ).metadata();
  assert.deepEqual(
    [metadata.format, metadata.width, metadata.height],
    ["webp", 1280, 640],
    "和上传的封面一样压成 1280×640 WebP"
  );

  const none = await waitForCoverTask(await idOf("no-cover-manual"));
  assert.equal(none.status, "no_cover");
  const broken = await waitForCoverTask(await idOf("broken-cover-manual"));
  assert.deepEqual(
    [broken.status, broken.errorMessage],
    ["failed", "项目封面下载失败（图片服务器返回 404）"]
  );
  for (const name of ["no-cover-manual", "broken-cover-manual"]) {
    assert.equal(
      (await homeItem(ownerCookie, name))?.cover,
      null,
      `${name} 仍是色块封面`
    );
  }

  assert.ok(
    projectCoverReads.some(
      (read) =>
        read.repository === "example/own-cover-manual" &&
        read.accessToken === "token-allowed"
    ),
    "用站主自己的 GitHub 授权去问"
  );
});

test("Stars 同步导入的收藏也会自动取项目自带封面", async () => {
  const ownerCookie = await login();
  extraStarredRepositories = [
    {
      id: coverCaseId("own-cover-star"),
      fullName: "example/own-cover-star",
      canonicalUrl: "https://github.com/example/own-cover-star",
    },
  ];
  try {
    const previewId = requiredMatch(
      await (
        await fetch(serverUrl("/imports/preview"), {
          method: "POST",
          headers: { cookie: ownerCookie },
        })
      ).text(),
      /name="previewId" value="([^"]+)"/u
    );
    const started = await fetch(serverUrl("/imports/start"), {
      method: "POST",
      headers: {
        cookie: ownerCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ previewId }),
      redirect: "manual",
    });
    await waitForPage(
      new URL(started.headers.get("location") ?? "/imports", serverUrl("/")),
      ownerCookie,
      (html) => html.includes("最近一次导入")
    );
  } finally {
    extraStarredRepositories = [];
  }
  const id = Number(await collectionIdOf(ownerCookie, "own-cover-star"));
  assert.equal((await waitForCoverTask(id)).status, "saved");
});

test("网站启动时给还没封面的老收藏补排任务、只取项目自带封面；上次领走没做完的接着做", async () => {
  const ownerCookie = await login();
  const [ownOld, noOld, stuck, archived] = [
    ...seedCollections("owner", "own-cover-old", 1),
    ...seedCollections("owner", "no-cover-old", 1),
    ...seedCollections("owner", "own-cover-stuck", 1),
    ...seedCollections("owner", "own-cover-archived", 1),
  ];
  const idOf = async (name: string | undefined) =>
    Number(await collectionIdOf(ownerCookie, name ?? ""));
  const stuckId = await idOf(stuck);
  const archivedId = await idOf(archived);
  const store = openCatalog(databasePath);
  const ownerId =
    store.listUsers().find((user) => user.login === "owner")?.id ?? "";
  store.forUser(ownerId).setCollectionStatus(archivedId, "archived");
  store.close();
  // 假装上次网站领走这条、还没做完就重启了
  const covers = openCovers(databasePath);
  covers.queueTasks([{ collectionId: stuckId, userId: ownerId }]);
  assert.equal(covers.claimNext()?.collectionId, stuckId, "新排的先领到");
  assert.equal(covers.getTask(stuckId)?.status, "processing");
  covers.close();
  assert.equal(
    (await homeItem(ownerCookie, ownOld ?? ""))?.cover,
    null,
    "老收藏原来没有图片封面"
  );

  const restarted = createWebServer(serverOptions);
  await new Promise<void>((resolve) =>
    restarted.listen(0, "127.0.0.1", resolve)
  );
  try {
    assert.equal((await waitForCoverTask(await idOf(ownOld))).status, "saved");
    assert.equal(
      (await waitForCoverTask(await idOf(noOld))).status,
      "no_cover"
    );
    assert.equal((await waitForCoverTask(stuckId)).status, "saved");
    assert.equal(
      (await waitForCoverTask(archivedId)).status,
      "saved",
      "归档的老收藏也补上（归档页同样显示封面）"
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      restarted.close((error) => (error ? reject(error) : resolve()))
    );
  }
  assert.match(
    (await homeItem(ownerCookie, ownOld ?? ""))?.cover ?? "",
    /^\/covers\//u
  );
});

test(
  "取封面慢也不拖慢收藏：保存马上完成，封面稍后才出现",
  { timeout: 10_000 },
  async () => {
    const ownerCookie = await login();
    let release = (): void => undefined;
    projectCoverGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let id = 0;
    try {
      await collectRepository(
        ownerCookie,
        "https://github.com/example/own-cover-slow"
      );
      id = Number(await collectionIdOf(ownerCookie, "own-cover-slow"));
      const covers = openCovers(databasePath);
      const status = covers.getTask(id)?.status;
      covers.close();
      assert.ok(
        status === "waiting" || status === "processing",
        "收藏已经存好，封面还在后台等着"
      );
    } finally {
      release();
      projectCoverGate = null;
    }
    assert.equal((await waitForCoverTask(id)).status, "saved");
  }
);

/** 等某条收藏的封面任务做完（不管成功、没有还是失败） */
async function waitForCoverTask(collectionId: number): Promise<CoverTask> {
  const covers = openCovers(databasePath);
  try {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const task = covers.getTask(collectionId);
      if (task && task.status !== "waiting" && task.status !== "processing") {
        return task;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    covers.close();
  }
  assert.fail(`等收藏 ${collectionId} 的封面任务超时`);
}

test("封面生成配置：每人一份，保存后显示已配置；密钥不回显、加密存放、不进业务导出；同时生成数量默认 4、可以改", async () => {
  const cookie = await login();
  const section = async (sessionCookie = cookie) =>
    requiredMatch(
      await (
        await fetch(serverUrl("/settings/data"), {
          headers: { cookie: sessionCookie },
        })
      ).text(),
      /(<section class="settings-section" id="cover-generation">[\s\S]*?<\/section>)/u
    );
  const save = (fields: Record<string, string>) =>
    fetch(serverUrl("/settings/data/cover"), {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });

  const before = await section();
  assert.match(before, /尚未配置/u);
  assert.match(
    before,
    /name="concurrency"[^>]*value="4"/u,
    "默认同时生成 4 张"
  );
  assert.doesNotMatch(
    before,
    /action="\/settings\/data\/cover\/test"/u,
    "没配置时没有测试按钮"
  );

  const saved = await save({
    baseUrl: "https://img.example.com/v1/",
    model: "test-image-model",
    apiKey: "private-image-key",
    concurrency: "6",
  });
  assert.equal(saved.status, 303);
  const page = await (
    await fetch(new URL(saved.headers.get("location") ?? "/", serverUrl("/")), {
      headers: { cookie },
    })
  ).text();
  assert.match(page, /封面生成配置已保存/u);
  const after = await section();
  assert.match(after, /已配置/u);
  assert.match(after, /value="https:\/\/img\.example\.com\/v1"/u);
  assert.match(after, /value="test-image-model"/u);
  assert.match(after, /name="concurrency"[^>]*value="6"/u);
  assert.match(after, /action="\/settings\/data\/cover\/test"/u);
  assert.doesNotMatch(page, /private-image-key/u, "页面上不回显密钥");

  const inspection = new DatabaseSync(databasePath, { readOnly: true });
  const ciphertext = String(
    inspection
      .prepare("SELECT api_key_ciphertext FROM image_configuration LIMIT 1")
      .get()?.api_key_ciphertext
  );
  inspection.close();
  assert.doesNotMatch(ciphertext, /private-image-key/u, "密钥加密存放");

  const invalid = await save({
    baseUrl: "https://img.example.com/v1",
    model: "test-image-model",
    concurrency: "0",
  });
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /同时生成的数量要在 1 到 8 之间/u);
  const tooMany = await save({
    baseUrl: "https://other.example.com/v1",
    model: "test-image-model",
    concurrency: "9",
  });
  assert.equal(tooMany.status, 400, "超过 8 也不收");
  const refilled = requiredMatch(
    await tooMany.text(),
    /(<section class="settings-section" id="cover-generation">[\s\S]*?<\/section>)/u
  );
  assert.match(
    refilled,
    /value="https:\/\/other\.example\.com\/v1"/u,
    "出错时刚填的内容放回表单"
  );
  assert.match(refilled, /name="concurrency"[^>]*value="9"/u);
  assert.match(refilled, /已配置/u, "状态仍按已经保存的那份显示");

  for (let round = 0; round < 2; round += 1) {
    const toggled = await fetch(serverUrl("/settings/sharing"), {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ shared: round === 0 ? "1" : "0" }),
      redirect: "manual",
    });
    const shown = await (
      await fetch(
        new URL(toggled.headers.get("location") ?? "/", serverUrl("/")),
        { headers: { cookie } }
      )
    ).text();
    assert.match(shown, /分享设置已保存/u, "改分享开关后说的是分享设置");
    assert.doesNotMatch(shown, /AI 配置已保存/u);
  }

  const exported = await (
    await fetch(serverUrl("/exports/data.json"), { headers: { cookie } })
  ).text();
  assert.doesNotMatch(exported, /private-image-key/u, "业务导出不含密钥");

  const friendCookie = await loginAs("cover-config-friend", 191);
  assert.match(
    await section(friendCookie),
    /尚未配置/u,
    "朋友那边是自己的一份"
  );
});

test("封面生成的额外参数：可选，存成 JSON；写错的不收、刚填的放回表单；测试生成带着它", async () => {
  const cookie = await loginAs("cover-extra-user", 195);
  const settings = async () =>
    (await fetch(serverUrl("/settings/data"), { headers: { cookie } })).text();
  const section = async () =>
    requiredMatch(
      await settings(),
      /(<section class="settings-section" id="cover-generation">[\s\S]*?<\/section>)/u
    );
  const extraBox = (html: string) =>
    (
      /<textarea name="extraParameters"[^>]*>([\s\S]*?)<\/textarea>/u.exec(
        html
      )?.[1] ?? "<<没有额外参数框>>"
    ).replaceAll("&quot;", '"');
  const save = (extraParameters: string) =>
    fetch(serverUrl("/settings/data/cover"), {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        baseUrl: "https://img.example.com/v1",
        model: "extra-params-model",
        apiKey: "extra-image-key",
        concurrency: "2",
        extraParameters,
      }),
      redirect: "manual",
    });

  const before = await section();
  assert.equal(extraBox(before), "", "一开始是空的");
  assert.match(before, /2:1/u, "设置页写明封面是 2:1，要选支持 2:1 的模型");

  assert.equal(
    (await save('{ "quality": "high", "resolution": "1k" }')).status,
    303
  );
  const saved = extraBox(await section());
  assert.equal(saved, '{"quality":"high","resolution":"1k"}');

  for (const [typed, message] of [
    ["quality: high", /额外参数要写成 JSON/u],
    ['{"model": "别的模型"}', /额外参数里不能写 model、prompt、n/u],
  ] as const) {
    const rejected = await save(typed);
    assert.equal(rejected.status, 400, typed);
    const page = await rejected.text();
    assert.match(page, message);
    assert.equal(extraBox(page), typed, "刚填的放回表单，不让人重打");
  }
  assert.equal(extraBox(await section()), saved, "写错的不收，原来那份还在");

  await save(saved);
  const started = await fetch(serverUrl("/settings/data/cover/test"), {
    method: "POST",
    headers: { cookie },
    redirect: "manual",
  });
  assert.equal(started.status, 303);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (!(await settings()).includes("正在生成测试封面")) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(
    imageGenerations.at(-1)?.configuration.extraParameters,
    { quality: "high", resolution: "1k" },
    "测试生成带着额外参数"
  );

  assert.equal((await save("")).status, 303);
  assert.equal(extraBox(await section()), "", "留空就是不加额外参数");
});

test(
  "测试生成：后台用示例项目生成，页面先显示正在生成并自动刷新，好了显示压缩好的图片和用时；失败时显示服务商原话",
  { timeout: 10_000 },
  async () => {
    const cookie = await login();
    const settings = async () =>
      (
        await fetch(serverUrl("/settings/data"), { headers: { cookie } })
      ).text();
    const save = (model: string) =>
      fetch(serverUrl("/settings/data/cover"), {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          baseUrl: "https://img.example.com/v1",
          model,
          ...(model === "test-image-model"
            ? { apiKey: "private-image-key" }
            : {}),
          concurrency: "4",
        }),
        redirect: "manual",
      });
    const startTest = () =>
      fetch(serverUrl("/settings/data/cover/test"), {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
    const waitForResult = async () => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const html = await settings();
        if (!html.includes("正在生成测试封面")) return html;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.fail("等测试生成超时");
    };

    await save("test-image-model");
    let release = (): void => undefined;
    imageGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const started = await startTest();
      assert.equal(started.status, 303);
      const running = await settings();
      assert.match(running, /正在生成测试封面/u);
      assert.match(
        running,
        /data-reload-after="3"/u,
        "生成期间页面隔 3 秒整页刷新一次（交给页面脚本：地址带 #位置 时浏览器自带的自动刷新不会真的刷新）"
      );
      assert.doesNotMatch(running, /<meta http-equiv="refresh"/u);
      const invalid = await fetch(serverUrl("/settings/data/cover"), {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          baseUrl: "https://img.example.com/v1",
          model: "test-image-model",
          concurrency: "0",
        }),
        redirect: "manual",
      });
      assert.equal(invalid.status, 400);
      assert.doesNotMatch(
        await invalid.text(),
        /data-reload-after|<meta http-equiv="refresh"/u,
        "保存出错的页面不能自动刷新，不然一刷就丢了报错"
      );
    } finally {
      release();
      imageGate = null;
    }

    const done = await waitForResult();
    assert.doesNotMatch(
      done,
      /data-reload-after|<meta http-equiv="refresh"/u,
      "好了就不再刷新"
    );
    assert.match(done, /用了 \d+ 秒/u);
    const image = Buffer.from(
      requiredMatch(
        done,
        /<img class="cover-test-image" src="data:image\/webp;base64,([^"]+)"/u
      ),
      "base64"
    );
    const metadata = await sharp(image).metadata();
    assert.deepEqual(
      [metadata.format, metadata.width, metadata.height],
      ["webp", 1280, 640],
      "显示的是统一压缩后的样子"
    );
    const samplePrompt = coverPrompt({
      name: "ExampleTool",
      introduction:
        "A command-line tool that turns project notes into a searchable local library.",
    });
    const generation = imageGenerations.find(
      (item) =>
        item.prompt === samplePrompt &&
        item.configuration.model === "test-image-model"
    );
    assert.deepEqual(
      [
        generation?.configuration.baseUrl,
        generation?.configuration.model,
        generation?.configuration.apiKey,
      ],
      ["https://img.example.com/v1", "test-image-model", "private-image-key"]
    );
    assert.ok(generation, "用固定的示例项目，提示词就是那三行");

    await save("broken-model");
    assert.doesNotMatch(
      await settings(),
      /cover-test-image|可以用：这张用了/u,
      "改了配置，上一次的测试结果就清掉"
    );
    assert.equal((await startTest()).status, 303);
    const failed = await waitForResult();
    assert.match(
      failed,
      /生图接口报错（HTTP 401）：令牌无效，请检查 API Key/u,
      "失败时显示服务商原话"
    );
    assert.equal(
      imageGenerations.findLast(
        (item) =>
          item.prompt === samplePrompt &&
          item.configuration.model === "broken-model"
      )?.configuration.apiKey,
      "private-image-key",
      "密钥留空保存时沿用原来的"
    );
  }
);

/** 给当前登录的人保存一份生图配置 */
async function saveImageConfiguration(
  cookie: string,
  model: string,
  concurrency = "4"
): Promise<void> {
  const saved = await fetch(serverUrl("/settings/data/cover"), {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      baseUrl: "https://img.example.com/v1",
      model,
      apiKey: "private-image-key",
      concurrency,
    }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
}

/** 等后台把排着的封面任务都做完（保存生图配置会给还没封面的收藏排一批） */
async function waitForCoversIdle(): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const inspection = new DatabaseSync(databasePath, { readOnly: true });
    const busy = Number(
      inspection
        .prepare(
          "SELECT COUNT(*) AS count FROM cover_tasks WHERE status IN ('waiting', 'processing')"
        )
        .get()?.count
    );
    inspection.close();
    if (busy === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("等后台封面任务做完超时");
}

/** 某条收藏现在存着哪几种封面 */
function storedCoverSources(collectionId: number): string[] {
  const covers = openCovers(databasePath);
  try {
    return covers.storedSources(collectionId);
  } finally {
    covers.close();
  }
}

test("没有自带封面就用 README 第一张图，两样都没有就留星图；配了生图接口也不会自己让 AI 画（不花钱）", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  const before = imageGenerations.length;
  for (const name of ["no-cover-readme-image", "no-cover-nothing"]) {
    await collectRepository(cookie, `https://github.com/example/${name}`);
  }
  const readmeId = Number(
    await collectionIdOf(cookie, "no-cover-readme-image")
  );
  const nothingId = Number(await collectionIdOf(cookie, "no-cover-nothing"));
  assert.equal((await waitForCoverTask(readmeId)).status, "saved");
  assert.deepEqual(storedCoverSources(readmeId), ["readme"]);
  assert.equal((await waitForCoverTask(nothingId)).status, "no_cover");
  assert.deepEqual(storedCoverSources(nothingId), []);
  assert.equal(
    imageGenerations
      .slice(before)
      .filter((item) =>
        /项目名称：no-cover-(readme-image|nothing)/u.test(item.prompt)
      ).length,
    0,
    "自动找封面不让 AI 画"
  );
  assert.match(
    (await homeItem(cookie, "no-cover-readme-image"))?.cover ?? "",
    new RegExp(`^/covers/${readmeId}\\?v=`, "u")
  );
  assert.ok(
    !readmeImageReads.includes("example/own-cover-manual"),
    "有作者封面的不再去找 README 图片"
  );
});

test("README 里没有图、仓库里有截图的项目拿到截图当封面；都没有时不存图（页面画星图），全程不让 AI 画", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  const before = imageGenerations.length;
  for (const name of [
    "no-cover-repo-image",
    "no-cover-readme-image-and-repo-image",
  ]) {
    await collectRepository(cookie, `https://github.com/example/${name}`);
  }
  const repoId = Number(await collectionIdOf(cookie, "no-cover-repo-image"));
  const bothId = Number(
    await collectionIdOf(cookie, "no-cover-readme-image-and-repo-image")
  );
  assert.equal((await waitForCoverTask(repoId)).status, "saved");
  assert.deepEqual(storedCoverSources(repoId), ["repository"]);
  assert.match(
    (await homeItem(cookie, "no-cover-repo-image"))?.cover ?? "",
    new RegExp(`^/covers/${repoId}\\?v=`, "u")
  );
  assert.equal((await waitForCoverTask(bothId)).status, "saved");
  assert.deepEqual(
    storedCoverSources(bothId),
    ["readme"],
    "README 里有图就用 README 的，不再去翻仓库文件"
  );
  assert.ok(
    !repositoryImageReads.includes(
      "example/no-cover-readme-image-and-repo-image"
    )
  );
  const nothingId = Number(await collectionIdOf(cookie, "no-cover-nothing"));
  assert.equal((await waitForCoverTask(nothingId)).status, "no_cover");
  assert.ok(
    repositoryImageReads.includes("example/no-cover-nothing"),
    "三档都找过才算没有"
  );
  assert.equal(
    (await homeItem(cookie, "no-cover-nothing"))?.cover,
    null,
    "没有图片封面，页面画星图"
  );
  assert.equal(
    imageGenerations
      .slice(before)
      .filter((item) => /项目名称：no-cover-/u.test(item.prompt)).length,
    0,
    "找封面不调用生图接口"
  );
});

test("README 的图下载不下来、仓库里有截图时先用仓库里的截图，不停在星图上", async () => {
  const name = "no-cover-repo-image-dead-readme-host";
  brokenReadmeImages.add(name);
  try {
    const cookie = await login();
    await collectRepository(cookie, `https://github.com/example/${name}`);
    const id = Number(await collectionIdOf(cookie, name));
    assert.equal((await waitForCoverTask(id)).status, "saved");
    assert.deepEqual(storedCoverSources(id), ["repository"]);
  } finally {
    brokenReadmeImages.delete(name);
  }
});

test("没配生图接口时，预览栏「⋯」里告诉他重新生成封面要先去哪里填，硬点也不画", async () => {
  const friendCookie = await loginAs("cover-ai-friend", 192);
  await collectRepository(
    friendCookie,
    "https://github.com/example/no-cover-friend-later"
  );
  const id = Number(
    await collectionIdOf(friendCookie, "no-cover-friend-later")
  );
  assert.equal((await waitForCoverTask(id)).status, "no_cover");
  // 预览栏「⋯」看到不能让 AI 画，就把「重新生成」换成去数据设置填生图接口的链接
  assert.equal(
    (await collectionState(friendCookie, id)).cover.canGenerate,
    false
  );
  const refused = await fetch(
    serverUrl(`/collections/${id}/cover/regenerate`),
    {
      method: "POST",
      headers: { cookie: friendCookie, "x-hotgithub-json": "1" },
    }
  );
  assert.equal(refused.status, 409);
  assert.match(
    ((await refused.json()) as { error: string }).error,
    /还没配置生图接口/u
  );
});

test("重新生成封面：作者的封面难看时点一下，AI 画一张盖过它；还能换回原来的封面", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  await collectRepository(cookie, "https://github.com/example/own-cover-regen");
  const id = Number(await collectionIdOf(cookie, "own-cover-regen"));
  assert.equal((await waitForCoverTask(id)).status, "saved");
  assert.deepEqual(storedCoverSources(id), ["project"], "先用作者的封面");

  // 预览栏「⋯」按这份情况给按钮：能让 AI 画就给「重新生成」，AI 画的盖住了原来的才给「换回」
  const state = () => collectionState(cookie, id);
  const initial = await state();
  assert.equal(initial.cover.canGenerate, true);
  assert.deepEqual(initial.cover.sources, ["project"]);

  await waitForCoversIdle();
  let release = (): void => undefined;
  imageGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const regenerated = await fetch(
      serverUrl(`/collections/${id}/cover/regenerate`),
      { method: "POST", headers: { cookie, "x-hotgithub-json": "1" } }
    );
    assert.equal(regenerated.status, 200);
    const drawing = (await regenerated.json()) as {
      cover: { task: { status: string; regenerate: boolean } | null };
    };
    assert.ok(
      ["waiting", "processing"].includes(drawing.cover.task?.status ?? ""),
      "画的时候「⋯」里不给再点，预览栏隔一会儿来问画好没有"
    );
    assert.equal(drawing.cover.task?.regenerate, true);
  } finally {
    release();
    imageGate = null;
  }
  assert.equal((await waitForCoverTask(id)).status, "saved");
  assert.deepEqual(storedCoverSources(id), ["ai", "project"]);
  const covers = openCovers(databasePath);
  const shown = covers.current([id]).get(id);
  covers.close();
  assert.equal(shown?.source, "ai", "AI 画的盖过作者的");
  const after = await state();
  assert.equal(after.item.cover, `/covers/${id}?v=${shown?.version}`);
  assert.deepEqual(after.cover.sources, ["ai", "project"], "可以换回原来的");

  const restored = await fetch(
    serverUrl(`/collections/${id}/cover/use-original`),
    { method: "POST", headers: { cookie }, redirect: "manual" }
  );
  assert.equal(restored.status, 303);
  assert.equal(restored.headers.get("location"), `/?open=${id}`);
  assert.deepEqual(storedCoverSources(id), ["project"]);
  assert.deepEqual((await state()).cover.sources, ["project"]);
});

test("AI 画封面偶发失败自动重试；鉴权这类失败不重试，预览栏显示原因", async () => {
  const cookie = await login();
  await collectRepository(cookie, "https://github.com/example/no-cover-retry");
  const id = Number(await collectionIdOf(cookie, "no-cover-retry"));
  await waitForCoverTask(id);

  const regenerate = async () => {
    await fetch(serverUrl(`/collections/${id}/cover/regenerate`), {
      method: "POST",
      headers: { cookie },
      redirect: "manual",
    });
    return waitForCoverTask(id);
  };
  await saveImageConfiguration(cookie, "flaky-model");
  const before = imageGenerations.length;
  assert.equal((await regenerate()).status, "saved", "第一次 502，重试成功");
  const flaky = imageGenerations
    .slice(before)
    .filter(
      (item) =>
        item.configuration.model === "flaky-model" &&
        item.prompt.includes("项目名称：no-cover-retry")
    );
  assert.equal(flaky.length, 2);

  await saveImageConfiguration(cookie, "always-flaky-model");
  const beforeAlwaysFlaky = imageGenerations.length;
  assert.equal((await regenerate()).status, "failed");
  assert.equal(
    imageGenerations
      .slice(beforeAlwaysFlaky)
      .filter((item) => item.prompt.includes("项目名称：no-cover-retry"))
      .length,
    4,
    "偶发失败最多重试 3 次，一共试 4 次"
  );

  await saveImageConfiguration(cookie, "broken-model");
  const beforeBroken = imageGenerations.length;
  const failed = await regenerate();
  assert.equal(failed.status, "failed");
  assert.equal(
    imageGenerations
      .slice(beforeBroken)
      .filter((item) => item.prompt.includes("项目名称：no-cover-retry"))
      .length,
    1,
    "鉴权失败只试一次"
  );
  // 预览栏拿到原因，写成「封面没生成成功：……」
  const task = (await collectionState(cookie, id)).cover.task;
  assert.deepEqual(
    [task?.status, task?.errorMessage],
    ["failed", "生图接口报错（HTTP 401）：令牌无效，请检查 API Key"]
  );
  await saveImageConfiguration(cookie, "test-image-model");
});

test("同时画的封面不超过设置里的数量", { timeout: 10_000 }, async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model", "2");
  const names = seedCollections("owner", "parallel-cover", 4);
  const ids = await Promise.all(
    names.map(async (name) => Number(await collectionIdOf(cookie, name)))
  );
  let release = (): void => undefined;
  imageGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  imageMaxActive = imageActive;
  try {
    for (const id of ids) {
      await fetch(serverUrl(`/collections/${id}/cover/regenerate`), {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
    }
    for (let attempt = 0; attempt < 100 && imageActive < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(imageMaxActive, 2, "设的 2 张，就最多同时画 2 张");
  } finally {
    release();
    imageGate = null;
  }
  for (const id of ids) {
    assert.equal((await waitForCoverTask(id)).status, "saved");
  }
  await saveImageConfiguration(cookie, "test-image-model");
});

test("用的是自己上传的封面时，不显示「重新生成」，硬点也不画（画了也被上传的盖住，白花钱）", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  await collectRepository(
    cookie,
    "https://github.com/example/no-cover-uploaded"
  );
  const id = Number(await collectionIdOf(cookie, "no-cover-uploaded"));
  await waitForCoverTask(id);
  const form = new FormData();
  form.append(
    "cover",
    new Blob([projectCoverPng], { type: "image/png" }),
    "a.png"
  );
  await fetch(serverUrl(`/collections/${id}/cover`), {
    method: "POST",
    headers: { cookie },
    body: form,
    redirect: "manual",
  });
  const page = await (
    await fetch(serverUrl(`/collections/${id}`), { headers: { cookie } })
  ).text();
  assert.doesNotMatch(page, /cover\/regenerate/u);

  const before = imageGenerations.length;
  const refused = await fetch(
    serverUrl(`/collections/${id}/cover/regenerate`),
    {
      method: "POST",
      headers: { cookie },
      redirect: "manual",
    }
  );
  assert.equal(refused.status, 409);
  assert.match(await refused.text(), /先「恢复默认封面」/u);
  assert.equal(imageGenerations.length, before);
});

test("登录过期导致失败的封面任务，重新登录后马上补上；已经查过作者封面的不再查", async () => {
  brokenProjectCovers.add("no-cover-relogin-readme-image");
  const friendCookie = await loginAs("cover-relogin-friend", 193);
  try {
    await collectRepository(
      friendCookie,
      "https://github.com/example/no-cover-relogin-readme-image"
    );
  } finally {
    brokenProjectCovers.delete("no-cover-relogin-readme-image");
  }
  const id = Number(
    await collectionIdOf(friendCookie, "no-cover-relogin-readme-image")
  );
  const failed = await waitForCoverTask(id);
  assert.equal(failed.status, "failed");
  assert.match(failed.errorMessage ?? "", /登录已失效/u);

  await loginAs("cover-relogin-friend", 193);
  assert.equal(
    (await waitForCoverTask(id)).status,
    "saved",
    "重新登录后重排，这回取到了 README 图片"
  );
  assert.deepEqual(storedCoverSources(id), ["readme"]);
});

test("重新生成老收藏的封面：老收藏没存 README 简介，画之前现读 README 截出来交给 AI", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  const [name] = seedCollections("owner", "no-cover-old-intro", 1);
  const id = Number(await collectionIdOf(cookie, name ?? ""));
  await waitForCoversIdle();
  await fetch(serverUrl(`/collections/${id}/cover/regenerate`), {
    method: "POST",
    headers: { cookie },
    redirect: "manual",
  });
  assert.equal((await waitForCoverTask(id)).status, "saved");
  assert.ok(
    imageGenerations.some(
      (item) =>
        item.prompt ===
        coverPrompt({
          name: name ?? "",
          introduction: `${name} 的 README 简介第一段\n\n第二段`,
        })
    ),
    "用的是现读出来的 README 简介"
  );
});

test("每条收藏只查一次作者封面：README 图片下载失败、之后重试时，不再去查作者封面", async () => {
  const name = "no-cover-readme-image-flaky";
  brokenReadmeImages.add(name);
  const friendCookie = await loginAs("cover-once-friend", 194);
  try {
    await collectRepository(friendCookie, `https://github.com/example/${name}`);
    const id = Number(await collectionIdOf(friendCookie, name));
    assert.equal((await waitForCoverTask(id)).status, "failed");
    brokenReadmeImages.delete(name);
    const checks = () =>
      projectCoverReads.filter((read) => read.repository === `example/${name}`)
        .length;
    assert.equal(checks(), 1);

    await loginAs("cover-once-friend", 194);
    assert.equal((await waitForCoverTask(id)).status, "saved");
    assert.deepEqual(storedCoverSources(id), ["readme"]);
    assert.equal(checks(), 1, "作者封面只查过那一次");
  } finally {
    brokenReadmeImages.delete(name);
  }
});

test("分类说明：在分类设置里写、保存后看得到；整理新收藏时交给 AI", async () => {
  const cookie = await login();
  const note = "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。";
  const saved = await fetch(serverUrl("/settings/categories/note"), {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ categoryId: "skills", note }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
  const settings = await (
    await fetch(serverUrl("/settings/categories"), { headers: { cookie } })
  ).text();
  assert.match(
    settings,
    new RegExp(
      `<textarea[^>]*name="note"[^>]*>${escapeRegex(note)}</textarea>`,
      "u"
    )
  );
  assert.match(
    settings,
    new RegExp(
      `<span class="category-note-preview"[^>]*>${escapeRegex(note)}</span>`,
      "u"
    ),
    "分类折叠着也能看到写了什么说明"
  );

  const tooLong = await fetch(serverUrl("/settings/categories/note"), {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ categoryId: "skills", note: "长".repeat(201) }),
    redirect: "manual",
  });
  assert.equal(tooLong.status, 400);
  assert.match(await tooLong.text(), /分类说明最多 200 字/u);

  await collectRepository(
    cookie,
    "https://github.com/example/no-cover-note-skill"
  );
  assert.equal(
    lastOrganizerCategories.find((category) => category.id === "skills")?.note,
    note,
    "整理时 AI 拿到了分类说明"
  );
  assert.equal(
    "note" in
      (lastOrganizerCategories.find((category) => category.id === "other") ??
        {}),
    false,
    "没写说明的分类不带说明"
  );
});

test(
  "封面提示词放在设置里：默认是作者在用的第 3 版；改了保存后，重新生成和测试生成都按自己的画；少了占位符不让存、刚写的不丢；能恢复默认",
  { timeout: 15_000 },
  async () => {
    const cookie = await login();
    await saveImageConfiguration(cookie, "test-image-model");
    const settings = async () =>
      (
        await fetch(serverUrl("/settings/data"), { headers: { cookie } })
      ).text();
    const promptBox = (html: string) =>
      htmlDecode(
        requiredMatch(
          html,
          /<textarea[^>]*name="prompt"[^>]*>([\s\S]*?)<\/textarea>/u
        )
      );
    const post = (path: string, fields: Record<string, string> = {}) =>
      fetch(serverUrl(path), {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(fields),
        redirect: "manual",
      });

    assert.equal(promptBox(await settings()), defaultCoverPromptTemplate);

    const mine = "给 {项目名} 画一张极简封面：{项目介绍}";
    const saved = await post("/settings/data/cover/prompt", { prompt: mine });
    assert.equal(saved.status, 303);
    const afterSave = await (
      await fetch(
        new URL(saved.headers.get("location") ?? "/", serverUrl("/")),
        {
          headers: { cookie },
        }
      )
    ).text();
    assert.match(afterSave, /封面提示词已保存/u);
    assert.equal(promptBox(afterSave), mine);

    await collectRepository(
      cookie,
      "https://github.com/example/no-cover-prompt-custom"
    );
    const id = Number(await collectionIdOf(cookie, "no-cover-prompt-custom"));
    await waitForCoverTask(id);
    await waitForCoversIdle();
    await post(`/collections/${id}/cover/regenerate`);
    assert.equal((await waitForCoverTask(id)).status, "saved");
    assert.ok(
      imageGenerations.some(
        (item) =>
          item.prompt ===
          "给 no-cover-prompt-custom 画一张极简封面：no-cover-prompt-custom repository"
      ),
      "重新生成按自己的提示词画"
    );

    await post("/settings/data/cover/test");
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (!(await settings()).includes("正在生成测试封面")) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(
      imageGenerations.some((item) =>
        item.prompt.startsWith("给 ExampleTool 画一张极简封面：A command-line")
      ),
      "测试生成也按自己的提示词画"
    );

    const broken = await post("/settings/data/cover/prompt", {
      prompt: "画一张好看的封面",
    });
    assert.equal(broken.status, 400);
    const brokenPage = await broken.text();
    assert.match(brokenPage, /要留着 \{项目名\}/u);
    assert.equal(promptBox(brokenPage), "画一张好看的封面", "刚写的不丢");
    assert.equal(promptBox(await settings()), mine, "原来存的不变");

    const reset = await post("/settings/data/cover/prompt/reset");
    assert.equal(reset.status, 303);
    assert.equal(promptBox(await settings()), defaultCoverPromptTemplate);
  }
);

test("封面提示词写满 4000 字也存得下（中文提交时一个字约占 9 个字节）；再长的回到设置页说太长，不跳报错页", async () => {
  const cookie = await login();
  const post = (prompt: string) =>
    fetch(serverUrl("/settings/data/cover/prompt"), {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ prompt }),
      redirect: "manual",
    });
  const full = "{项目名}{项目介绍}".padEnd(maxCoverPromptLength, "汉");
  assert.equal(full.length, maxCoverPromptLength);
  assert.equal((await post(full)).status, 303);
  const settings = await (
    await fetch(serverUrl("/settings/data"), { headers: { cookie } })
  ).text();
  assert.ok(settings.includes(full), "存下的就是这 4000 字");

  const tooLong = await post("{项目名}{项目介绍}".padEnd(8_000, "汉"));
  assert.equal(tooLong.status, 400);
  const page = await tooLong.text();
  assert.match(page, /提示词太长/u);
  assert.doesNotMatch(page, /页面暂时不可用/u);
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

test("分类停用后在设置页显示重新启用入口，支持恢复普通分类与兜底分类并校验层级、隔离与跨站来源", async () => {
  const ownerCookie = await login();
  const postCategory = async (
    cookie: string,
    pathname: string,
    fields: Record<string, string>,
    extraHeaders: Record<string, string> = {}
  ): Promise<Response> =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
        ...extraHeaders,
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });

  // 新增一级父分类与子分类用于验证停用与重新启用
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/add", {
        name: "可恢复父分类",
      })
    ).status,
    303
  );
  const afterParentAdd = await (
    await fetch(serverUrl("/settings/categories"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  const parentId = requiredMatch(
    afterParentAdd,
    /name="categoryId" value="(category-[^"]+)"><label class="visually-hidden" for="rename-\1">重命名 可恢复父分类<\/label>/u
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/add", {
        name: "可恢复子分类",
        parentId,
      })
    ).status,
    303
  );
  const afterChildAdd = await (
    await fetch(serverUrl("/settings/categories"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  const childId = requiredMatch(
    afterChildAdd,
    /name="categoryId" value="(category-[^"]+)"><label class="visually-hidden" for="rename-\1">重命名 可恢复子分类<\/label>/u
  );

  // 先停用子分类，再停用父分类与兜底分类「其他」
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/disable", {
        categoryId: childId,
      })
    ).status,
    303
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/disable", {
        categoryId: parentId,
      })
    ).status,
    303
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/disable", {
        categoryId: "other",
      })
    ).status,
    303
  );

  // 1. SSR HTML：已停用分类渲染重新启用表单，子分类同时提示需先启用父分类
  const disabledPage = await (
    await fetch(serverUrl("/settings/categories"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.match(
    disabledPage,
    new RegExp(
      `<form class="enable-category" action="/settings/categories/enable" method="post"><input type="hidden" name="categoryId" value="${parentId}"><button class="button button-primary" type="submit" aria-label="重新启用 可恢复父分类">重新启用</button></form>`,
      "u"
    ),
    "已停用的一级分类渲染原生重新启用表单"
  );
  assert.match(
    disabledPage,
    new RegExp(
      `<form class="enable-category" action="/settings/categories/enable" method="post"><input type="hidden" name="categoryId" value="${childId}"><button class="button button-primary" type="submit" aria-label="重新启用 可恢复子分类">重新启用</button><span class="category-flag">请先重新启用父分类</span></form>`,
      "u"
    ),
    "父分类停用时子分类同时显示引导提示"
  );
  assert.match(
    disabledPage,
    /<form class="enable-category" action="\/settings\/categories\/enable" method="post"><input type="hidden" name="categoryId" value="other"><button class="button button-primary" type="submit" aria-label="重新启用 其他">重新启用<\/button><\/form>/u,
    "已停用的兜底分类「其他」也渲染重新启用表单"
  );
  assert.doesNotMatch(
    disabledPage,
    new RegExp(
      `action="/settings/categories/disable" method="post"><input type="hidden" name="categoryId" value="${parentId}"`,
      "u"
    ),
    "已停用分类不再渲染停用表单"
  );

  // 2. 未登录与跨站来源防护（CSRF 校验）
  const unauthenticated = await fetch(
    serverUrl("/settings/categories/enable"),
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ categoryId: "other" }),
      redirect: "manual",
    }
  );
  assert.equal(unauthenticated.status, 401);

  const crossSite = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: "other" },
    {
      origin: "https://evil.example.com",
      "sec-fetch-site": "cross-site",
    }
  );
  assert.equal(crossSite.status, 403);
  assert.match(await crossSite.text(), /请求来源不可信/);

  // 3. 父分类停用时直接启用子分类会被拒绝并返回清晰错误
  const blockedChild = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: childId }
  );
  assert.equal(blockedChild.status, 400);
  assert.match(await blockedChild.text(), /请先启用父分类/);

  // 4. 先启用父分类，再启用子分类均成功，重复启用幂等
  const enabledParent = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: parentId }
  );
  assert.equal(enabledParent.status, 303);
  assert.equal(
    enabledParent.headers.get("location"),
    "/settings/categories?saved=1"
  );

  const enabledChild = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: childId }
  );
  assert.equal(enabledChild.status, 303);

  const idempotentEnable = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: childId }
  );
  assert.equal(idempotentEnable.status, 303, "已启用分类重复提交安全幂等");

  // 5. 「其他」停用时删除分类报错提示与按钮一致，重新启用后删除恢复正常
  const deleteBlocked = await postCategory(
    ownerCookie,
    "/settings/categories/delete",
    { categoryId: childId }
  );
  assert.equal(deleteBlocked.status, 400);
  assert.match(
    await deleteBlocked.text(),
    /「其他」分类已停用，无处安放这些收藏；请先在设置页重新启用它/
  );

  const enabledOther = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: "other" }
  );
  assert.equal(enabledOther.status, 303);

  const savedPage = await (
    await fetch(serverUrl("/settings/categories?saved=1"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.match(savedPage, /分类设置已保存。/);
  assert.doesNotMatch(
    savedPage,
    /action="\/settings\/categories\/enable" method="post"><input type="hidden" name="categoryId" value="other"/u,
    "重新启用后「其他」恢复为启用态，不再渲染重新启用表单"
  );

  // 6. 恢复后删除子分类和父分类成功，同时验证无效 ID 与跨用户隔离
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/delete", {
        categoryId: childId,
      })
    ).status,
    303
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/delete", {
        categoryId: parentId,
      })
    ).status,
    303
  );

  const invalid = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: "non-existent-id" }
  );
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /分类不存在/);

  try {
    githubLogin = "enable-peer";
    githubUserId = 808;
    const peerCookie = await login();
    assert.equal(
      (
        await postCategory(peerCookie, "/settings/categories/add", {
          name: "他人私有分类",
        })
      ).status,
      303
    );
    const peerPage = await (
      await fetch(serverUrl("/settings/categories"), {
        headers: { cookie: peerCookie },
      })
    ).text();
    const peerCategoryId = requiredMatch(
      peerPage,
      /name="categoryId" value="(category-[^"]+)"><label class="visually-hidden" for="rename-\1">重命名 他人私有分类<\/label>/u
    );
    assert.equal(
      (
        await postCategory(peerCookie, "/settings/categories/disable", {
          categoryId: peerCategoryId,
        })
      ).status,
      303
    );
    const crossUser = await postCategory(
      ownerCookie,
      "/settings/categories/enable",
      { categoryId: peerCategoryId }
    );
    assert.equal(crossUser.status, 400);
    assert.match(await crossUser.text(), /分类不存在/);
  } finally {
    githubLogin = "owner";
    githubUserId = 42;
  }
});

interface ExportedCollection {
  repository: { id: number; name: string };
  source: "stars" | "manual";
  status: "active" | "archived";
  starredAt: string | null;
}

async function exportedCollections(
  cookie: string
): Promise<ExportedCollection[]> {
  const exported = (await (
    await fetch(serverUrl("/exports/data.json"), { headers: { cookie } })
  ).json()) as { collections: ExportedCollection[] };
  return exported.collections;
}

async function waitUntil(
  check: () => Promise<boolean> | boolean,
  message: string
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("同步星标时记下点星时间：新收进来的、已经收着的都和 GitHub 上一致，数据导出里看得到", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const newIds = [960, 961];
  let collections: ExportedCollection[] = [];
  extraStarredRepositories = newIds.map((id) => ({
    id,
    fullName: `example/starred-time-${id}`,
    canonicalUrl: `https://github.com/example/starred-time-${id}`,
  }));
  try {
    const previewId = requiredMatch(
      await (
        await fetch(serverUrl("/imports/preview"), {
          method: "POST",
          headers: { cookie: sessionCookie },
        })
      ).text(),
      /name="previewId" value="([^"]+)"/u
    );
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
    extraStarredRepositories = [];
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
  extraStarredRepositories = [kept, pasted].map((name) => ({
    id: repositoryIdOf(name),
    fullName: `example/${name}`,
    canonicalUrl: `https://github.com/example/${name}`,
  }));
  const aiCallsBefore = organizationNumber;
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
    extraStarredRepositories = [];
    await new Promise<void>((resolve, reject) =>
      restarted.close((error) => (error ? reject(error) : resolve()))
    );
  }
  const byId = (id: number) => after.find((item) => item.repository.id === id);
  assert.equal(byId(keptId)?.starredAt, fakeStarredAt(keptId));
  assert.equal(byId(pastedId)?.starredAt, fakeStarredAt(pastedId));
  assert.equal(byId(goneId)?.starredAt, null, "不在星标列表里的留空");
  assert.equal(byId(goneId)?.status, "active", "补点星时间不归档任何收藏");
  assert.equal(organizationNumber, aiCallsBefore, "补齐过程没有调用 AI");
  // 除了点星时间，每条收藏的导出数据和升级时一模一样，也没有多出或少掉收藏
  const withoutStarredAt = (items: ExportedCollection[]) =>
    items.map(({ starredAt: _ignored, ...rest }) => rest);
  assert.deepEqual(withoutStarredAt(after), withoutStarredAt(upgraded));
});
