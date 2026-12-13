import assert from "node:assert/strict";
import { test } from "node:test";

import { chipState, freshNote, parseLink, pendingItem } from "../finder.ts";
import {
  type Json,
  aiCalls,
  bring,
  cookie,
  fake,
  full,
  hold,
  home,
  idsByName,
  listCalls,
  look,
  names,
  post,
  search,
  serverUrl,
  shelve,
  star,
  state,
  unreadable,
  until,
} from "./star-site.ts";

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
  fake.stars = [
    star(105, "flaky-tool"),
    star(104, "fresh-tool"),
    ...fake.stars,
  ];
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
  fake.stars = [star(107, "slow-tool"), star(106, "later-tool"), ...fake.stars];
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
  fake.stars = [
    star(109, "held-tool"),
    star(108, "waiting-tool"),
    ...fake.stars,
  ];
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
  fake.stars = [
    star(114, "first-broken"),
    star(113, "pause-here"),
    star(112, "still-waiting"),
    ...fake.stars,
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
  fake.stars = fake.stars.filter((entry) => entry.name !== "oldest-tool");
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
