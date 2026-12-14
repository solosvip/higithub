// 网站测试共用：像人一样登录、收藏、改设置，再把页面里的数据读出来
import assert from "node:assert/strict";

import { type CatalogStore, openCatalog } from "../../catalog/index.ts";
import {
  databasePath,
  fake,
  repositorySnapshot,
  serverUrl,
} from "./fake-site.ts";

export async function beginLogin(): Promise<string> {
  const response = await fetch(serverUrl("/login/github"), {
    redirect: "manual",
  });
  const state = new URL(
    response.headers.get("location") ?? ""
  ).searchParams.get("state");
  assert.ok(state);
  return state;
}

export async function login(): Promise<string> {
  fake.githubLogin = "owner";
  const state = await beginLogin();
  const response = await fetch(
    serverUrl(`/auth/github/callback?code=allowed&state=${state}`),
    { redirect: "manual" }
  );
  return cookiePair(response.headers.get("set-cookie"));
}

export async function previewRepository(
  sessionCookie: string
): Promise<Response> {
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
export async function waitForOrganized(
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

export async function collectRepository(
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
      usageTag: "AI 应用开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
}

export async function ensureMainCollection(
  sessionCookie: string
): Promise<void> {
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
      usageTag: "AI 应用开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
}

/** 首页嵌在页面里的收藏数据（浏览器里的找、筛、预览都靠它） */
export interface HomeTestItem {
  id: number;
  rid: number;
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
  share: boolean;
  join: boolean | null;
  friends: number | null;
  usageTags: string[];
  notice: string | null;
}

export function readHomeData(html: string): HomeTestData {
  const json = requiredMatch(
    html,
    /<script type="application\/json" id="library-data">([\s\S]*?)<\/script>/u
  );
  return JSON.parse(json) as HomeTestData;
}

export async function homeData(cookie: string): Promise<HomeTestData> {
  const response = await fetch(serverUrl("/"), { headers: { cookie } });
  assert.equal(response.status, 200);
  return readHomeData(await response.text());
}

export async function homeItem(
  cookie: string,
  name: string
): Promise<HomeTestItem | undefined> {
  return (await homeData(cookie)).items.find((item) => item.name === name);
}

/** 预览栏取一条收藏的最新情况（封面在画时它隔一会儿来问一次） */
export async function collectionState(cookie: string, id: number) {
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

export function requiredMatch(input: string, pattern: RegExp): string {
  const match = pattern.exec(input)?.[1];
  assert.ok(match);
  return match;
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function cookiePair(setCookie: string | null): string {
  assert.ok(setCookie);
  return setCookie.split(";", 1)[0] ?? "";
}

// 设置页的数据：页面脚本带上这个请求头，服务器就回 JSON（整份设置），不回整页
export const jsonHeaders = { "x-hotgithub-json": "1" };

// 设置数据的形状由服务器决定，测试里按需取字段
export type SettingsTestData = any;

export async function settingsOf(
  cookie: string,
  url: (pathname: string) => URL | string = serverUrl
): Promise<SettingsTestData> {
  const response = await fetch(url("/settings"), {
    headers: { cookie, ...jsonHeaders },
  });
  assert.equal(response.status, 200);
  return ((await response.json()) as { settings: SettingsTestData }).settings;
}

/** 像设置页脚本那样提交一件事：回状态码和服务器给的 JSON */
export async function settingsPost(
  cookie: string,
  pathname: string,
  fields: Array<[string, string]> = [],
  url: (pathname: string) => URL | string = serverUrl
): Promise<{ status: number; body: SettingsTestData }> {
  const response = await fetch(url(pathname), {
    method: "POST",
    headers: {
      cookie,
      ...jsonHeaders,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(fields),
  });
  return { status: response.status, body: await response.json() };
}

/** 隔一会儿问一次设置数据，等到后台的事办到想要的那一步 */
export async function waitForSettings(
  cookie: string,
  predicate: (settings: SettingsTestData) => boolean,
  url: (pathname: string) => URL | string = serverUrl
): Promise<SettingsTestData> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const settings = await settingsOf(cookie, url);
    if (predicate(settings)) return settings;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("等待后台的事办完超时");
}

/** 去 GitHub 看一眼星标，拿到这次的导入预览 */
export async function importPreview(cookie: string): Promise<SettingsTestData> {
  const result = await settingsPost(cookie, "/imports/preview");
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}

export function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** 用搜索找到某个项目的收藏编号 */
export async function collectionIdOf(
  cookie: string,
  name: string
): Promise<string> {
  const item = await homeItem(cookie, name);
  assert.ok(item, `首页数据里找不到 ${name}`);
  return String(item.id);
}

export async function loginAs(
  login: string,
  githubId: number
): Promise<string> {
  fake.githubLogin = login;
  fake.githubUserId = githubId;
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
    fake.githubLogin = "owner";
    fake.githubUserId = 42;
  }
}

// 造出来的仓库编号接着往后排，不和别的测试撞
let seededCount = 0;

/** 直接用收藏数据模块给某人造几条收藏，按顺序先后收进来；返回项目名 */
export function seedCollections(
  login: string,
  prefix: string,
  count: number,
  tags: { usage: string[]; tech: string[] } = {
    usage: ["AI 应用开发", "批量造数", "测试样本", "卡片展示"],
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

export interface ExportedCollection {
  repository: { id: number; name: string };
  source: "stars" | "manual";
  status: "active" | "archived";
  starredAt: string | null;
}

export async function exportedCollections(
  cookie: string
): Promise<ExportedCollection[]> {
  const exported = (await (
    await fetch(serverUrl("/exports/data.json"), { headers: { cookie } })
  ).json()) as { collections: ExportedCollection[] };
  return exported.collections;
}

export async function waitUntil(
  check: () => Promise<boolean> | boolean,
  message: string
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 直接在库里给某个人办事（测试准备数据用，比如还没有入口产生的待收标签） */
export function withCatalogOf<T>(
  login: string,
  work: (catalog: ReturnType<CatalogStore["forUser"]>) => T
): T {
  const store: CatalogStore = openCatalog(databasePath);
  try {
    const user = store.listUsers().find((item) => item.login === login);
    assert.ok(user, `找不到用户 ${login}`);
    return work(store.forUser(user.id));
  } finally {
    store.close();
  }
}
