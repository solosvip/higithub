import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import {
  chipState,
  createSearcher,
  freshNote,
  parseLink,
  pendingItem,
  prepareLibrary,
} from "../finder.ts";
import { createWebServer } from "../index.ts";

// 「带进来」：贴链接、打开首页看一眼新星标、点头才整理、第一次同步边带回边能找。
// 单开一个空站点：第一次同步只有在一个星标都没带回过的账号上才会发生。

interface FakeStar {
  id: number;
  name: string;
  description: string;
}

const star = (id: number, name: string, description = `${name} 的说明`) => ({
  id,
  name,
  description,
});
const full = (name: string) => `example/${name}`;
const idsByName = new Map<string, number>();

let stars: FakeStar[] = [
  star(103, "newest-tool", "把网页存成 Markdown 的命令行"),
  star(102, "middle-tool"),
  star(101, "oldest-tool"),
];
let listCalls = 0;
let aiCalls = 0;
const unreadable = new Set<string>();
// 整理器按项目名卡住，好停在「做到一半」那一刻
const gates = new Map<string, Promise<void>>();
function hold(name: string): () => void {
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
        repositories: stars.map((entry, index) => ({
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
        stars.find((entry) => entry.name === name)?.id ??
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
        usageTags: ["自动化"],
        techTags: ["Go"],
        newCategorySuggestion: null,
      };
    },
  },
});

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(directory, { force: true, recursive: true });
});

function serverUrl(pathname: string): URL {
  const address = server.address();
  assert(address && typeof address !== "string");
  return new URL(pathname, `http://127.0.0.1:${address.port}`);
}

let session = "";
async function cookie(): Promise<string> {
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
type Json = any;

async function post(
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

async function home(): Promise<Json> {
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

const look = async (force = true) =>
  (await post("/stars/check", force ? { force: "1" } : {})).body;

const bring = async (rids: number[]) =>
  post("/stars/bring", { ids: rids.join(",") });

/** 像页面那样记着：占位换成正式的那些，下次问进度时报上去 */
const onPage = new Set<number>();
/** 页面拿到过正式卡片的全部编号，收起时随请求报上去 */
const delivered = new Set<number>();
const state = async (known: number[] = [...onPage]) => {
  const next = (await post("/imports/state", { known: known.join(",") })).body
    .state;
  for (const entry of next.entries) {
    if (entry.item) delivered.add(entry.rid);
    if (entry.onWall && entry.item) onPage.add(entry.rid);
  }
  return next;
};

const shelve = (scope = "group") =>
  post("/imports/shelve", { known: [...delivered].join(","), scope });

async function until(predicate: (value: Json) => boolean): Promise<Json> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const value = await state();
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("等待整理超时");
}

/** 像页面那样在墙上搜一个词 */
function search(data: Json, query: string): string[] {
  const library = prepareLibrary(data, new Date(2026, 6, 1));
  return [...(createSearcher(library.items)(query) ?? [])].map(
    ([id]) => library.items.find((item: Json) => item.id === id)?.name
  );
}

const names = (items: Json[]) => items.map((item) => item.name).sort();

test("首页用到的脚本一个不少地取得到", async () => {
  const html = await (
    await fetch(serverUrl("/"), { headers: { cookie: await cookie() } })
  ).text();
  const entry = /src="(\/assets\/[^"]+\/home\/main\.js)"/u.exec(html)?.[1];
  assert.ok(entry);
  const queue = [serverUrl(entry).href];
  const seen = new Set(queue);
  for (const url of queue) {
    const response = await fetch(url);
    assert.equal(response.status, 200, url);
    const source = await response.text();
    for (const [, specifier = ""] of source.matchAll(
      /from\s+"(\.{1,2}\/[^"]+)"/gu
    )) {
      const next = new URL(specifier, url).href;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  assert.ok(seen.size > 10, "顺着引用找到了页面的各个模块");
});

test("第一次进来：只看一眼星标，不调用 AI，也不收任何东西", async () => {
  const empty = await home();
  assert.equal(empty.items.length, 0);
  assert.deepEqual(empty.sync, { working: null, firstRun: null, entries: [] });
  assert.equal(empty.aiReady, true);

  const seen = await look(false);
  assert.equal(seen.news.items.length, 3, "和 GitHub 上的一样多");
  assert.deepEqual(seen.news.items[0].full, full("newest-tool"));
  assert.equal(aiCalls, 0);
  assert.equal((await home()).items.length, 0, "没点头就没收进来");

  const calls = listCalls;
  await look(false);
  assert.equal(listCalls, calls, "刚看过，再打开不再读 GitHub");
  await look(true);
  assert.equal(listCalls, calls + 1, "手动再看一次才重新读");
  assert.equal(aiCalls, 0);
});

test("第一次同步：做到一半，带回来的已经能在墙上搜到", async () => {
  const releaseMiddle = hold("middle-tool");
  const releaseOldest = hold("oldest-tool");
  unreadable.add("oldest-tool");
  const seen = await look(false);
  const started = await bring(seen.news.items.map((item: Json) => item.rid));
  assert.equal(started.status, 200);
  assert.equal(started.body.state.firstRun.total, 3);

  const half = await until((value) => value.firstRun?.done === 1);
  assert.equal(half.firstRun.running, true);
  assert.deepEqual(
    half.entries.map((entry: Json) => entry.item?.name),
    ["newest-tool"],
    "排着队的只算进进度里，不在墙上占位"
  );
  const reopened = await home();
  assert.deepEqual(names(reopened.items), ["newest-tool"]);
  assert.deepEqual(search(reopened, "newest"), ["newest-tool"]);

  const again = await bring([101]);
  assert.equal(again.status, 400, "上一批没完不开第二批");

  releaseMiddle();
  releaseOldest();
  const finished = await until((value) => value.firstRun?.done === 3);
  assert.equal(finished.firstRun.failed, 1);
  assert.equal((await home()).items.length, 2);

  // 横幅上点「知道了」：收起横幅，没整理成的照旧摆在墙上能再试
  await shelve("banner");
  const dismissed = await state();
  assert.equal(dismissed.firstRun, null, "收起横幅以后不再出现");
  assert.deepEqual(
    dismissed.entries.map((entry: Json) => [entry.rid, entry.status]),
    [[101, "failed"]]
  );

  unreadable.delete("oldest-tool");
  await post(`/imports/items/${dismissed.entries[0].itemId}/retry`);
  const retried = await until(
    (value) => !value.working && value.entries[0]?.status === "succeeded"
  );
  assert.equal(retried.firstRun, null, "补上一个不会把横幅又叫出来");
  assert.equal(aiCalls, 3, "说几次就是几次");
  assert.equal((await home()).items.length, 3);
});

test("之后多了星标：数字对得上，点头才整理，失败的写原因、能单个重试", async () => {
  stars = [star(105, "flaky-tool"), star(104, "fresh-tool"), ...stars];
  const before = aiCalls;
  const seen = await look();
  assert.deepEqual(
    seen.news.items.map((item: Json) => item.full),
    [full("flaky-tool"), full("fresh-tool")]
  );
  assert.equal(aiCalls, before, "看新星标不调用 AI");

  unreadable.add("flaky-tool");
  await bring([105, 104]);
  const done = await until(
    (value) => !value.working && value.entries.length === 2
  );
  assert.equal(done.firstRun, null, "不是第一次同步了");
  const failed = done.entries.find((entry: Json) => entry.rid === 105);
  assert.equal(failed.status, "failed");
  assert.equal(failed.pending.error, "GitHub 暂时读不到这个仓库");
  assert.equal(failed.pending.about.description, "flaky-tool 的说明");
  const succeeded = done.entries.find((entry: Json) => entry.rid === 104);
  assert.equal(succeeded.item.one, "整理好的 fresh-tool");
  assert.equal(aiCalls, before + 1, "读不到的那个没有走到 AI");

  const news = await look(false);
  assert.deepEqual(news.news.items, [], "正摆着的这一批不再算新星标");

  unreadable.delete("flaky-tool");
  const retried = await post(`/imports/items/${failed.itemId}/retry`);
  assert.equal(retried.status, 200);
  const fixed = await until((value) =>
    value.entries.every((entry: Json) => entry.status === "succeeded")
  );
  assert.equal(fixed.entries.length, 2);
  assert.equal(aiCalls, before + 2);

  await shelve();
  assert.deepEqual((await state()).entries, [], "收进墙里以后不再单独摆着");
  assert.equal((await home()).items.length, 5);
});

test("停下的一批关掉页面再打开还在，能接着整理", async () => {
  stars = [star(107, "slow-tool"), star(106, "later-tool"), ...stars];
  const release = hold("slow-tool");
  await look();
  await bring([107, 106]);
  await post("/imports/stop");
  release();

  const paused = await until(
    (value) =>
      value.entries.some((entry: Json) => entry.pending?.paused) &&
      !value.entries.some((entry: Json) => entry.status === "processing")
  );
  assert.equal(paused.working, null);
  const reopened = await home();
  assert.equal(reopened.sync.entries.length, 2, "重新打开首页还看得到这一批");

  const continued = await post("/imports/continue");
  assert.equal(continued.status, 200);
  await until((value) =>
    value.entries.every((entry: Json) => entry.status === "succeeded")
  );
  assert.equal((await home()).items.length, 7);
  await shelve();
});

test("停下以后：手上那条做完自己落下，没轮到的还停着", async () => {
  stars = [star(109, "held-tool"), star(108, "waiting-tool"), ...stars];
  const release = hold("held-tool");
  await look();
  await bring([109, 108]);
  await until((value) =>
    value.entries.some((entry: Json) => entry.status === "processing")
  );
  await post("/imports/stop");

  const stopped = await state();
  assert.deepEqual(
    stopped.working,
    { done: 0, total: 1 },
    "页面要继续问进度，直到手上那条做完"
  );
  release();
  const settled = await until((value) => !value.working);
  assert.deepEqual(
    settled.entries.map((entry: Json) => [entry.rid, entry.status]),
    [
      [109, "succeeded"],
      [108, "waiting"],
    ]
  );
  await post("/imports/continue");
  await until((value) =>
    value.entries.every((entry: Json) => entry.status === "succeeded")
  );
  await shelve();
});

test("停下的一批里单个再试，只整理这一个", async () => {
  stars = [
    star(114, "first-broken"),
    star(113, "pause-here"),
    star(112, "still-waiting"),
    ...stars,
  ];
  unreadable.add("first-broken");
  const release = hold("pause-here");
  await look();
  await bring([114, 113, 112]);
  await until((value) =>
    value.entries.some(
      (entry: Json) => entry.rid === 113 && entry.status === "processing"
    )
  );
  await post("/imports/stop");
  release();
  const stopped = await until((value) => !value.working);
  const failed = stopped.entries.find((entry: Json) => entry.rid === 114);

  unreadable.delete("first-broken");
  const before = aiCalls;
  await post(`/imports/items/${failed.itemId}/retry`);
  const done = await until(
    (value) =>
      !value.working &&
      value.entries.find((entry: Json) => entry.rid === 114).status ===
        "succeeded"
  );
  assert.equal(aiCalls, before + 1, "说 1 次就是 1 次");
  assert.equal(
    done.entries.find((entry: Json) => entry.rid === 112).pending.paused,
    true,
    "没点接着整理的还停着"
  );
  await post("/imports/continue");
  await until((value) =>
    value.entries.every((entry: Json) => entry.status === "succeeded")
  );
  await shelve();
});

test("取消了星标的照旧归档，并且列得出来", async () => {
  stars = stars.filter((entry) => entry.name !== "oldest-tool");
  const seen = await look();
  assert.deepEqual(
    seen.news.archived.map((entry: Json) => entry.full),
    [full("oldest-tool")]
  );
  const data = await home();
  assert.ok(!names(data.items).includes("oldest-tool"));
  assert.deepEqual(
    data.archived.map((entry: Json) => entry.name),
    ["oldest-tool"],
    "贴它的网址时页面认得出是归档了的"
  );
});

test("贴没收藏过的链接：确认以前不入库", async () => {
  const before = (await home()).items.length;
  idsByName.set("pasted-tool", 990);
  const link = parseLink("github.com/example/pasted-tool");
  assert.ok(link && "url" in link);

  const preview = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: await cookie(),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ repositoryUrl: link.url }),
  });
  assert.equal(preview.status, 200);
  assert.equal((await home()).items.length, before);
});

const brief = (entries: Json[]) =>
  entries.map((entry) => [entry.rid, entry.status, Boolean(entry.onWall)]);

test("收进墙里：没整理成的回到按时间该在的位置，原因和再试都还在", async () => {
  stars = [star(201, "broken-tool"), star(200, "fine-tool"), ...stars];
  unreadable.add("broken-tool");
  await look();
  await bring([201, 200]);
  await until((value) => !value.working && value.entries.length === 2);
  await shelve();

  const after = await state();
  assert.deepEqual(brief(after.entries), [[201, "failed", true]]);
  assert.equal(after.entries[0].pending.error, "GitHub 暂时读不到这个仓库");
  assert.equal(after.entries[0].pending.retriesLeft, 3);
  assert.deepEqual(
    brief((await home()).sync.entries),
    [[201, "failed", true]],
    "刷新以后还在"
  );
  assert.deepEqual((await look(false)).news.items, [], "在墙上的不算新星标");

  // 后面另一批「收进墙里」也带不走它
  stars = [star(202, "next-tool"), ...stars];
  await look();
  await bring([202]);
  await until((value) => !value.working);
  await shelve();
  assert.deepEqual(brief((await state()).entries), [[201, "failed", true]]);

  unreadable.delete("broken-tool");
  const calls = aiCalls;
  await post(`/imports/items/${after.entries[0].itemId}/retry`);
  const fixed = await until(
    (value) => !value.working && value.entries[0]?.status === "succeeded"
  );
  assert.equal(aiCalls, calls + 1);
  assert.equal(fixed.entries[0].item.one, "整理好的 broken-tool");
  assert.equal(fixed.entries[0].onWall, true, "补上的也不跳回墙顶");
  assert.deepEqual((await state([201])).entries, [], "页面拿到了就不用再给");
});

test("停下的一批收进墙里：没轮到的留在墙上，还能接着整理", async () => {
  stars = [star(204, "busy-tool"), star(203, "queued-tool"), ...stars];
  const release = hold("busy-tool");
  await look();
  await bring([204, 203]);
  await until((value) =>
    value.entries.some((entry: Json) => entry.status === "processing")
  );
  await post("/imports/stop");
  release();
  await until((value) => !value.working);
  await shelve();

  const kept = await state();
  assert.deepEqual(brief(kept.entries), [[203, "waiting", true]]);
  assert.equal(kept.entries[0].pending.paused, true);
  await post("/imports/continue");
  const done = await until(
    (value) => !value.working && value.entries[0]?.status === "succeeded"
  );
  assert.equal(done.entries[0].item.name, "queued-tool");
});

test("没整理成的取消了星标，下次看星标时从墙上拿掉", async () => {
  stars = [star(205, "gone-tool"), ...stars];
  unreadable.add("gone-tool");
  await look();
  await bring([205]);
  await until((value) => !value.working);
  await shelve();
  assert.ok((await state()).entries.some((entry: Json) => entry.rid === 205));

  stars = stars.filter((entry) => entry.name !== "gone-tool");
  await look();
  assert.ok(!(await state()).entries.some((entry: Json) => entry.rid === 205));
  unreadable.delete("gone-tool");
});

test("没轮到就取消了星标的：占位撤掉，接着整理也不再替它花钱", async () => {
  stars = [
    star(208, "kept-busy"),
    star(207, "kept-queued"),
    star(206, "dropped-queued"),
    ...stars,
  ];
  const release = hold("kept-busy");
  await look();
  await bring([208, 207, 206]);
  await until((value) =>
    value.entries.some((entry: Json) => entry.status === "processing")
  );
  await post("/imports/stop");
  release();
  await until((value) => !value.working);
  await shelve();

  stars = stars.filter((entry) => entry.name !== "dropped-queued");
  await look();
  assert.ok(!(await state()).entries.some((entry: Json) => entry.rid === 206));
  const calls = aiCalls;
  await post("/imports/continue");
  await until(
    (value) =>
      !value.working &&
      value.entries.some(
        (entry: Json) => entry.rid === 207 && entry.status === "succeeded"
      )
  );
  assert.equal(aiCalls, calls + 1, "只整理还有星的那一个");
});

test("排队的全取消了星标：那一批当场收尾，不会一直算在整理中", async () => {
  // 批里还留着一个没整理成的，这一批就一直摆在墙上、跟着首页
  stars = [
    star(209, "drain-broken"),
    star(212, "drain-running"),
    star(211, "drain-queued"),
    star(210, "drain-more"),
    ...stars,
  ];
  unreadable.add("drain-broken");
  const first = hold("drain-running");
  await look();
  await bring([209, 212, 211, 210]);
  await until((value) =>
    value.entries.some((entry: Json) => entry.status === "processing")
  );
  await post("/imports/stop");
  first();
  await until((value) => !value.working);
  await shelve();

  // 另一批正占着手，接着整理的那一批只能排队
  stars = [star(213, "drain-busy"), ...stars];
  const busy = hold("drain-busy");
  await look();
  await bring([213]);
  await post("/imports/continue", { scope: "group" });

  stars = stars.filter(
    (entry) => !["drain-queued", "drain-more"].includes(entry.name)
  );
  // 设置页的「看看有没有新星标」读到的，和首页自己看的一样算数
  await post("/imports/preview");
  assert.ok(
    !(await state()).entries.some((entry: Json) =>
      [210, 211].includes(entry.rid)
    )
  );
  busy();
  await until((value) => !value.working);

  stars = [star(214, "drain-next"), ...stars];
  await look();
  assert.equal((await bring([214])).status, 200, "新星标照样带得回来");
  await until((value) => !value.working);
  await shelve();
  unreadable.delete("drain-broken");
});

test("收进墙里以后接着整理：进度从 0 走到总数，做完的不从总数里消失", async () => {
  stars = [
    star(217, "count-third"),
    star(216, "count-second"),
    star(215, "count-first"),
    ...stars,
  ];
  const first = hold("count-third");
  await look();
  await bring([217, 216, 215]);
  await until((value) =>
    value.entries.some((entry: Json) => entry.status === "processing")
  );
  await post("/imports/stop");
  first();
  await until((value) => !value.working);
  await shelve();

  const last = hold("count-first");
  await post("/imports/continue", { scope: "group" });
  await until((value) =>
    value.entries.some(
      (entry: Json) => entry.rid === 216 && entry.status === "succeeded"
    )
  );
  // 页面已经换上了正式卡片，进度照样认它
  assert.deepEqual((await state()).working, { done: 1, total: 2 });
  last();
  await until((value) => !value.working);
});

test("横幅上的「接着带回」只接第一次同步那几批", async () => {
  stars = [star(219, "other-running"), star(218, "other-queued"), ...stars];
  const first = hold("other-running");
  await look();
  await bring([219, 218]);
  await until((value) =>
    value.entries.some((entry: Json) => entry.status === "processing")
  );
  await post("/imports/stop");
  first();
  await until((value) => !value.working);

  const calls = aiCalls;
  await post("/imports/continue", { scope: "banner" });
  assert.equal((await state()).working, null);
  assert.equal(aiCalls, calls, "别的批次没被带着跑");

  await post("/imports/continue", { scope: "group" });
  await until((value) => !value.working);
  assert.equal(aiCalls, calls + 1);
  await shelve();
});

test("收起那一下刚整理好、页面还没拿到的，不从墙上消失", async () => {
  stars = [star(220, "late-tool"), ...stars];
  await look();
  await bring([220]);
  // 页面没来得及问进度就点了「收进墙里」
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if ((await home()).items.some((item: Json) => item.rid === 220)) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const response = await shelve();
  const late = response.body.state.entries.find(
    (entry: Json) => entry.rid === 220
  );
  assert.ok(late?.item, "正式卡片跟着收起的回应交给页面");
  delivered.add(220);
  onPage.add(220);
  assert.ok(!(await state()).entries.some((entry: Json) => entry.rid === 220));
});

test("从「已归档」里恢复过的，下次看星标不再归档；重新点星又取消才归档", async () => {
  const entry = stars.find((item) => item.name === "newest-tool");
  assert.ok(entry);
  const without = () => stars.filter((item) => item.name !== "newest-tool");
  const archived = async () => names((await home()).archived);

  stars = without();
  await look();
  assert.ok((await archived()).includes("newest-tool"));
  const { id } = (await home()).archived.find(
    (item: Json) => item.name === "newest-tool"
  );
  await post(`/collections/${id}/restore`);

  await look();
  await look();
  assert.ok(names((await home()).items).includes("newest-tool"));
  assert.ok(!(await archived()).includes("newest-tool"));

  stars = [entry, ...stars];
  await look();
  stars = without();
  await look();
  assert.ok((await archived()).includes("newest-tool"), "照旧自动归档");
});

test("输入框里认网址：仓库认出项目，别的网址说收不进来，普通词照常搜", () => {
  const repo = {
    kind: "repo",
    owner: "Example",
    name: "Some.Tool",
    url: "https://github.com/Example/Some.Tool",
  };
  for (const text of [
    "https://github.com/Example/Some.Tool",
    "http://www.github.com/Example/Some.Tool/",
    "github.com/Example/Some.Tool",
    "https://github.com/Example/Some.Tool.git",
    "git@github.com:Example/Some.Tool.git",
    "https://github.com/Example/Some.Tool/issues/3?tab=x#top",
    "看看这个 https://github.com/Example/Some.Tool。",
    "（https://github.com/Example/Some.Tool）",
  ]) {
    assert.deepEqual(parseLink(text), repo, text);
  }
  assert.deepEqual(parseLink("https://github.com/Example"), {
    kind: "other",
    account: "Example",
  });
  for (const text of [
    "https://gitlab.com/example/tool",
    "https://github.com/trending",
    "https://gist.github.com/example/abc",
    "gitlab.com/example/tool",
    "www.gitee.com/example/tool",
    "看看 bitbucket.org/example/tool",
  ]) {
    assert.deepEqual(parseLink(text), { kind: "other", account: "" }, text);
  }
  for (const text of ["", "yt-dlp", "node.js 教程", "cli/cli", "https://"]) {
    assert.equal(parseLink(text), null, text);
  }
});

test("右上角一次只说一件事，没整理好的先用 GitHub 的原话占位", () => {
  const quiet = {
    working: null,
    news: [],
    failed: 0,
    paused: 0,
    archived: 0,
    checkError: "",
    firstRun: null,
  };
  assert.deepEqual(chipState(quiet), { kind: "idle" });
  assert.deepEqual(chipState({ ...quiet, news: null }), { kind: "hidden" });
  assert.deepEqual(chipState({ ...quiet, news: [1, 2], failed: 1 }), {
    kind: "new",
    count: 2,
  });
  assert.deepEqual(
    chipState({ ...quiet, news: [1], working: { done: 1, total: 3 } }),
    { kind: "working", done: 1, total: 3 }
  );
  assert.deepEqual(chipState({ ...quiet, firstRun: "running" }), {
    kind: "hidden",
  });
  // 第一次同步停下了：横幅说停下的事，新星标照样要提示，但不说「已经是最新」
  assert.deepEqual(chipState({ ...quiet, firstRun: "paused", news: [1] }), {
    kind: "new",
    count: 1,
  });
  assert.deepEqual(chipState({ ...quiet, firstRun: "paused" }), {
    kind: "hidden",
  });

  const waiting = pendingItem(
    {
      itemId: 7,
      rid: 55,
      status: "failed",
      pending: {
        owner: "example",
        name: "x",
        url: "https://github.com/example/x",
        at: null,
        about: null,
        paused: false,
        error: "超时",
        retriesLeft: 3,
      },
    },
    "2026-06-01T00:00:00Z"
  );
  assert.equal(waiting.id, -55);
  assert.equal(waiting.one, "GitHub 上没有写简介");
  assert.equal(waiting.pendingWord, "没整理成");
  assert.equal(freshNote([waiting]), "1 个没整理成，点开可以再试");
  assert.equal(freshNote([waiting], { brief: true }), "1 个没整理成");
  assert.equal(freshNote([{ id: 1 }]), "都整理好了");
});
