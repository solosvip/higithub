// 设置里的「重新整理」：写明几次就调用几次、跑完样品自己停、只换文字和标签、停得下接得上
import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";

import type { Organization } from "../../organizer/index.ts";
import { OrganizerError } from "../../organizer/index.ts";
import { createSearcher, prepareLibrary } from "../finder.ts";
import { createWebServer } from "../index.ts";
import {
  repositorySnapshot,
  serverOptions,
  temporaryDirectory,
} from "./fake-site.ts";
import {
  cookiePair,
  homeData,
  login,
  loginAs,
  seedCollections,
  settingsOf,
  settingsPost,
  waitForSettings,
  withCatalogOf,
} from "./visitor.ts";

/** 假 AI 的开关：记下整理过哪些，按名字让它失败、卡住、写别的 */
const ai = {
  organized: [] as string[],
  picked: [] as string[],
  failing: new Map<string, Error>(),
  gate: null as Promise<void> | null,
  extras: {} as Partial<Organization>,
};

const rewrite = (name: string): Organization => ({
  oneLine: `新写的 ${name}`,
  detailedSummary: "新写的摘要。",
  capabilities: ["新能力"],
  scenarios: ["新场景"],
  usage: { forms: ["网页", "命令行"], selfHost: true, needsKey: false },
  aliases: ["做幻灯片的", "PPT"],
  categoryId: "other",
  usageTags: ["演示文稿"],
  suggestedTags: [],
  techTags: ["Rust"],
  newCategorySuggestion: "不该出现的分类建议",
  ...ai.extras,
});

// 这个测试文件自己一个进程，直接换掉假站点里的 GitHub 和 AI
const ids = new Map<string, number>();
serverOptions.repositories.read = async (url) => {
  const name = url.split("/").at(-1) ?? "";
  return repositorySnapshot(ids.get(name) ?? 1, name, "Go");
};
serverOptions.organizer = {
  async organize({ repository, tags }) {
    assert.ok(tags.some((tag) => tag.name === "演示文稿" && tag.note));
    await ai.gate;
    ai.organized.push(repository.name);
    const error = ai.failing.get(repository.name);
    if (error) throw error;
    return rewrite(repository.name);
  },
  async pickTags({ repository, organization }) {
    assert.ok(organization.oneLine);
    ai.picked.push(repository.fullName);
    return { usageTags: ["翻译"], suggestedTags: ["字幕"] };
  },
};

let cookie = "";
const post = (action: string, fields: Array<[string, string]> = []) =>
  settingsPost(cookie, `/settings/reorganize/${action}`, fields);
const start = (mode = "all") => post("start", [["mode", mode]]);
const reached = (phase: string) =>
  waitForSettings(
    cookie,
    ({ reorganize: { run } }) => run?.phase === phase && !run.busy
  );
const reset = () => {
  ai.organized = [];
  ai.picked = [];
  ai.failing.clear();
  ai.gate = null;
  ai.extras = {};
};

const categories = ["ai-tools", "design", "data", "security"];

before(async () => {
  cookie = await login();
  seedCollections("owner", "deck", 24);
  withCatalogOf("owner", (catalog) =>
    catalog.listCollections().forEach((item, index) => {
      ids.set(item.repository.name, item.repository.id);
      // 大多数在同一个分类里，另外几个分类各只有一个、还排在最后：不轮着挑就轮不到它们
      catalog.setCollectionCategory(item.id, categories[index - 20] ?? "data");
    })
  );
});

const shape = async () =>
  (await homeData(cookie)).items.map((item) => [
    item.id,
    item.cat,
    item.cover,
    item.at,
  ]);

test("先跑 20 个样品自己停下，每个分类都有；继续才跑剩下的，次数和写的一样；分类、封面、归档不变", async () => {
  reset();
  withCatalogOf("owner", (catalog) => {
    const archived = catalog.listCollections().at(-1);
    catalog.setCollectionStatus(archived?.id ?? 0, "archived");
  });
  const unchanged = await shape();
  const { reorganize } = await settingsOf(cookie);
  assert.deepEqual(reorganize.counts, { all: 23, tags: 23 });
  assert.equal(reorganize.run, null);

  assert.equal((await start()).status, 200);
  const sampled = (await reached("sampled")).reorganize.run;
  assert.equal(ai.organized.length, 20);
  assert.equal(sampled.samples.length, 20);
  assert.match(sampled.samples[0].one, /^新写的/u);
  const covered = new Set(
    (await homeData(cookie)).items
      .filter((item) => ai.organized.includes(item.name))
      .map((item) => item.cat)
  );
  assert.equal(
    covered.size,
    new Set(unchanged.map(([, category]) => category)).size,
    "样品里每个分类都有"
  );

  await post("continue");
  const done = (await reached("done")).reorganize.run;
  assert.equal(ai.organized.length, 23, "一共 23 个，就调用 23 次");
  assert.equal(new Set(ai.organized).size, 23);
  assert.deepEqual([done.done, done.target], [23, 23]);
  assert.deepEqual(await shape(), unchanged);
  withCatalogOf("owner", (catalog) => {
    assert.deepEqual(catalog.listCategorySuggestions(), []);
    const [archived] = catalog.searchCollections({
      status: "archived",
      sort: "recent",
    });
    assert.doesNotMatch(archived?.organization.oneLine ?? "", /新写的/u);
  });
  await post("finish");
  assert.equal((await settingsOf(cookie)).reorganize.run, null);
});

test("整理完以后，首页搜「做幻灯片的」能靠「别人会怎么叫它」找到，预览栏有「怎么用上」", async () => {
  const library = prepareLibrary(await homeData(cookie), new Date());
  const [first] = library.items;
  assert.deepEqual(first.usage, {
    forms: ["网页", "命令行"],
    selfHost: true,
    needsKey: false,
  });
  const found = createSearcher(library.items)("做幻灯片的");
  assert.equal(found?.get(first.id)?.group, "strong");
  assert.equal(found?.get(first.id)?.snippet?.label, "别人会叫它");
  // 不用填密钥的，搜「密钥」不该出来
  assert.equal(createSearcher(library.items)("密钥")?.size, 0);
  assert.ok((createSearcher(library.items)("自己部署")?.size ?? 0) > 0);
});

test("表里没有的标签不贴上，只进待收标签，写着是哪个项目提的", async () => {
  reset();
  ai.extras = { usageTags: ["演示文稿", "讲稿"], suggestedTags: [] };
  await start();
  await reached("sampled");
  await post("finish");
  const settings = await settingsOf(cookie);
  const pending = settings.pending.find((item: any) => item.name === "讲稿");
  assert.equal(pending.projects.length, 20);
  const table = new Set(settings.tags.map((tag: any) => tag.name));
  for (const item of (await homeData(cookie)).items)
    assert.ok(item.utags.every((tag) => table.has(tag)));
});

test("只重挑标签：文字不动、不读 GitHub；标签是自己改过的不算在内", async () => {
  reset();
  const [mine] = (await homeData(cookie)).items;
  assert.ok(mine);
  withCatalogOf("owner", (catalog) =>
    catalog.setCollectionDetails(mine.id, {
      oneLine: mine.one,
      usageTags: ["阅读"],
      techTags: mine.ttags,
    })
  );
  const words = (await homeData(cookie)).items.map((item) => item.one);
  assert.deepEqual((await settingsOf(cookie)).reorganize.counts, {
    all: 23,
    tags: 22,
  });
  await start("tags");
  await reached("sampled");
  await post("continue");
  await reached("done");
  await post("finish");
  assert.equal(ai.picked.length, 22);
  assert.equal(ai.organized.length, 0);
  const items = (await homeData(cookie)).items;
  assert.deepEqual(
    items.map((item) => item.one),
    words
  );
  assert.deepEqual(items.find((item) => item.id === mine.id)?.utags, ["阅读"]);
  assert.deepEqual(items.find((item) => item.id !== mine.id)?.utags, ["翻译"]);
});

test("一个没整理成：写明原因、还是原来的样子，单个再试就好；停下和接着跑不重复调用", async () => {
  reset();
  const target = (await homeData(cookie)).items[3];
  assert.ok(target);
  ai.failing.set(
    target.name,
    new OrganizerError("invalid_response", "AI 写的不合格")
  );
  let open = () => {};
  ai.gate = new Promise((resolve) => (open = resolve));
  await start();
  await post("stop");
  open();
  const stopped = (await reached("stopped")).reorganize.run;
  assert.equal(stopped.done, 1, "手头那个做完就停");
  assert.equal(stopped.note, null);
  await post("continue");
  const sampled = (await reached("sampled")).reorganize.run;
  assert.equal(ai.organized.length, 20);
  assert.equal(sampled.failed.length, 1);
  assert.equal(sampled.failed[0].reason, "AI 写的不合格");
  assert.equal(sampled.failed[0].project.name, target.name);

  ai.failing.clear();
  await post(`items/${sampled.failed[0].id}/retry`);
  const retried = (await reached("sampled")).reorganize.run;
  assert.deepEqual(retried.failed, []);
  assert.equal(ai.organized.length, 21);
  await post("finish");
});

test("额度用完：停下来说明原因，没轮到的不记成没整理成；连着三个都不成也先停下", async () => {
  reset();
  for (const name of ids.keys())
    ai.failing.set(name, new OrganizerError("quota", "AI 服务额度不足"));
  await start();
  const broke = (await reached("stopped")).reorganize.run;
  assert.equal(broke.note, "AI 服务额度不足");
  assert.deepEqual([broke.done, broke.failed.length], [0, 0]);
  assert.equal(ai.organized.length, 1);

  for (const name of ids.keys())
    ai.failing.set(name, new Error("AI 服务返回了 503"));
  await post("continue");
  const down = (await reached("stopped")).reorganize.run;
  assert.equal(down.failed.length, 3);
  assert.match(down.note, /连着 3 个都没整理成.+503/u);

  ai.failing.clear();
  await post("continue");
  await reached("sampled");
  await post("finish");
});

test("每人一份：朋友没有收藏时开不了，也碰不到别人那一趟；没登录的不行", async () => {
  reset();
  const friend = await loginAs("friend", 43);
  const refused = await settingsPost(friend, "/settings/reorganize/start", [
    ["mode", "all"],
  ]);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /没有要整理的收藏/u);
  await start();
  const { reorganize } = await settingsOf(friend);
  assert.equal(reorganize.run, null);
  await settingsPost(friend, "/settings/reorganize/finish");
  await reached("sampled");
  await post("finish");
  assert.equal(
    (await settingsPost("", "/settings/reorganize/start")).status,
    401
  );
});

test("跑到一半重启网站：自己接着跑，已经整理好的不重来", async () => {
  reset();
  const running: Server[] = [];
  const open = async () => {
    const server = createWebServer({
      ...serverOptions,
      databasePath: path.join(temporaryDirectory, "hotgithub.sqlite"),
    });
    running.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    return (pathname: string) => `http://127.0.0.1:${address.port}${pathname}`;
  };
  const shut = async () => {
    const server = running.pop();
    server?.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
  };
  after(shut);

  let release = () => {};
  ai.gate = new Promise((resolve) => (release = resolve));
  const first = await open();
  await settingsPost(
    cookie,
    "/settings/reorganize/start",
    [["mode", "all"]],
    first
  );
  // 手头那个还没回话就关掉网站，再开一个新的
  await shut();
  release();
  ai.gate = null;
  await open();
  const { reorganize } = await reached("sampled");
  assert.equal(reorganize.run.samples.length, 20);
  assert.equal(new Set(ai.organized).size, 20);
  assert.ok(
    ai.organized.length <= 21,
    "最多只有关掉那一刻手头那个会多调用一次"
  );
});
