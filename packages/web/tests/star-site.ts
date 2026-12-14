// 带回星标的测试共用：一个真启动的网站，背后的 GitHub 星标和 AI 是假的；每个测试文件各开一个
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";

import { createSearcher, prepareLibrary } from "../finder.ts";
import { createWebServer } from "../index.ts";

// 「带进来」：贴链接、打开首页看一眼新星标、点头才整理、第一次同步边带回边能找。
// 单开一个空站点：第一次同步只有在一个星标都没带回过的账号上才会发生。

interface FakeStar {
  id: number;
  name: string;
  description: string;
}

export const star = (
  id: number,
  name: string,
  description = `${name} 的说明`
) => ({
  id,
  name,
  description,
});

export const full = (name: string) => `example/${name}`;
export const idsByName = new Map<string, number>();

/** 假 GitHub 上现在有哪些星标，新的在前；测试直接改它 */
export const fake = {
  stars: [
    star(103, "newest-tool", "把网页存成 Markdown 的命令行"),
    star(102, "middle-tool"),
    star(101, "oldest-tool"),
  ] as FakeStar[],
};

export let listCalls = 0;
export let aiCalls = 0;
export const unreadable = new Set<string>();

// 整理器按项目名卡住，好停在「做到一半」那一刻
const gates = new Map<string, Promise<void>>();

export function hold(name: string): () => void {
  let release = (): void => {};
  gates.set(
    name,
    new Promise<void>((resolve) => {
      release = () => {
        gates.delete(name);
        resolve();
      };
    })
  );
  return () => release();
}

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-bring-"));

const server = createWebServer({
  databasePath: path.join(directory, "hotgithub.sqlite"),
  backupDirectory: path.join(directory, "backups"),
  aiModelName: "test-model",
  authentication: {
    allowedLogin: "",
    sessionSecret: "test-secret-that-is-long-enough-for-authentication",
    githubOAuth: {
      authorizationUrl(input) {
        const url = new URL("https://github.com/login/oauth/authorize");
        url.searchParams.set("state", input.state);
        return url;
      },
      async exchangeCode() {
        return { accessToken: "token" };
      },
      async getUser() {
        return {
          id: 42,
          login: "owner",
          name: "示例用户",
          avatarUrl: "https://avatars.githubusercontent.com/u/42?v=4",
        };
      },
    },
  },
  repositories: {
    async listStarred() {
      listCalls += 1;
      return {
        repositories: fake.stars.map((entry, index) => ({
          id: entry.id,
          fullName: full(entry.name),
          canonicalUrl: `https://github.com/${full(entry.name)}`,
          starredAt: new Date(Date.UTC(2026, 5, 20 - index)).toISOString(),
          about: {
            description: entry.description,
            language: "Go",
            license: "MIT",
            stars: 1200,
            avatarUrl: "https://avatars.githubusercontent.com/u/1?v=4",
          },
        })),
        unavailableCount: 0,
      };
    },
    async read(url) {
      const name = url.split("/").at(-1) ?? "";
      if (unreadable.has(name)) throw new Error("GitHub 暂时读不到这个仓库");
      const id =
        fake.stars.find((entry) => entry.name === name)?.id ??
        idsByName.get(name) ??
        900;
      return {
        id,
        owner: "example",
        name,
        fullName: full(name),
        canonicalUrl: `https://github.com/${full(name)}`,
        description: `${name} repository`,
        topics: [],
        primaryLanguage: "Go",
        license: { name: "MIT License", spdxId: "MIT" },
        stars: 1200,
        archived: false,
        updatedAt: "2026-06-01T00:00:00Z",
        readme: `# ${name}`,
      };
    },
    async readProjectCover() {
      return null;
    },
    async readReadmeImage() {
      return null;
    },
    async readRepositoryImage() {
      return null;
    },
    async readRenderedReadme() {
      return null;
    },
    async isStarred() {
      return true;
    },
  },
  organizer: {
    async organize({ repository }) {
      await gates.get(repository.name);
      aiCalls += 1;
      return {
        oneLine: `整理好的 ${repository.name}`,
        detailedSummary: "一段摘要。",
        capabilities: ["一件事"],
        scenarios: ["一个场景"],
        categoryId: "ai-tools",
        usageTags: ["自动化工作流"],
        techTags: ["Go"],
        newCategorySuggestion: null,
      };
    },
    async pickTags() {
      throw new Error("这里用不到");
    },
  },
});

server.listen(0, "127.0.0.1");
await once(server, "listening");

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(directory, { force: true, recursive: true });
});

export function serverUrl(pathname: string): URL {
  const address = server.address();
  assert(address && typeof address !== "string");
  return new URL(pathname, `http://127.0.0.1:${address.port}`);
}

let session = "";

export async function cookie(): Promise<string> {
  if (session) return session;
  const begin = await fetch(serverUrl("/login/github"), { redirect: "manual" });
  const state = new URL(begin.headers.get("location") ?? "").searchParams.get(
    "state"
  );
  const done = await fetch(
    serverUrl(`/auth/github/callback?code=ok&state=${state}`),
    { redirect: "manual" }
  );
  session = (done.headers.get("set-cookie") ?? "").split(";", 1)[0] ?? "";
  return session;
}

// 首页嵌的数据和接口回的 JSON，形状由服务器定，测试里按需取字段
export type Json = any;

export async function post(
  pathname: string,
  fields: Record<string, string> = {}
): Promise<{ status: number; body: Json }> {
  const response = await fetch(serverUrl(pathname), {
    method: "POST",
    headers: {
      cookie: await cookie(),
      "x-hotgithub-json": "1",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(fields),
  });
  return { status: response.status, body: await response.json() };
}

export async function home(): Promise<Json> {
  const response = await fetch(serverUrl("/"), {
    headers: { cookie: await cookie() },
  });
  const html = await response.text();
  const json =
    /<script type="application\/json" id="library-data">([\s\S]*?)<\/script>/u.exec(
      html
    )?.[1];
  assert.ok(json, "首页带着收藏数据");
  return JSON.parse(json);
}

/** 设置页「同步记录」那一块的数据 */
export async function syncRecord(): Promise<Json> {
  const response = await fetch(serverUrl("/settings"), {
    headers: { cookie: await cookie(), "x-hotgithub-json": "1" },
  });
  assert.equal(response.status, 200);
  return ((await response.json()) as Json).settings.sync;
}

export const look = async (force = true) =>
  (await post("/stars/check", force ? { force: "1" } : {})).body;

export const bring = async (rids: number[]) =>
  post("/stars/bring", { ids: rids.join(",") });

/** 像页面那样记着：占位换成正式的那些，下次问进度时报上去 */
export const onPage = new Set<number>();

/** 页面拿到过正式卡片的全部编号，收起时随请求报上去 */
export const delivered = new Set<number>();

export const state = async (known: number[] = [...onPage]) => {
  const next = (await post("/imports/state", { known: known.join(",") })).body
    .state;
  for (const entry of next.entries) {
    if (entry.item) delivered.add(entry.rid);
    if (entry.onWall && entry.item) onPage.add(entry.rid);
  }
  return next;
};

export const shelve = (scope = "group") =>
  post("/imports/shelve", { known: [...delivered].join(","), scope });

export async function until(
  predicate: (value: Json) => boolean
): Promise<Json> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const value = await state();
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("等待整理超时");
}

/** 像页面那样在墙上搜一个词 */
export function search(data: Json, query: string): string[] {
  const library = prepareLibrary(data, new Date(2026, 6, 1));
  return [...(createSearcher(library.items)(query) ?? [])].map(
    ([id]) => library.items.find((item: Json) => item.id === id)?.name
  );
}

export const names = (items: Json[]) => items.map((item) => item.name).sort();
