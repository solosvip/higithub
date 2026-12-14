// 浏览器里「意思相近的」：什么时候去问，问回来摆在墙的哪里
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

import {
  computeLayout,
  createSearcher,
  createSimilar,
  derive,
  groupsOf,
  prepareLibrary,
  readTiers,
} from "../finder.ts";

const item = (id: number, one: string, cat = "dev") => ({
  id,
  rid: id,
  owner: "example",
  name: `tool-${id}`,
  url: `https://github.com/example/tool-${id}`,
  one,
  cat,
  at: new Date(2026, 5, 30 - id).toISOString(),
  atKind: "star",
  status: "active",
});

const db = prepareLibrary(
  {
    categories: [
      { id: "dev", name: "开发", parent: null, color: "blue" },
      { id: "media", name: "媒体", parent: null, color: "orange" },
    ],
    items: [
      item(1, "下载视频"),
      item(2, "下载视频的命令行"),
      item(3, "抖音解析", "media"),
      item(4, "网盘助手"),
      ...Array.from({ length: 10 }, (_, at) => item(at + 5, "别的工具")),
    ],
    archived: [],
    usageTags: [],
  },
  new Date(2026, 11, 13)
);
const library = {
  db,
  pool: () => ({ items: db.items, searcher: createSearcher(db.items) }),
};

type Similar = { phase: string; ids: number[]; left: number };
const wall = (
  q: string,
  similar: Similar,
  { cat = null as string | null, mobile = false } = {}
) =>
  groupsOf(derive(library, { q, cat, brush: null }), {
    narrowed: true,
    freshRids: new Set(),
    weakOpen: false,
    mobile,
    similar,
  }) as Array<{
    key: string;
    heading: string;
    items: Array<{ id: number }>;
    action?: string;
  }>;
const asking = { phase: "asking", ids: [], left: 0 };
const found = (...ids: number[]) => ({ phase: "done", ids, left: 0 });
const last = (groups: ReturnType<typeof wall>) => {
  const group = groups.at(-1);
  return { key: group?.key, ids: group?.items.map(({ id }) => id) };
};

test("补上的时候，已经摆出来的一个都不挪地方，补的全在它们下面", () => {
  const tiers = readTiers(() => 20);
  for (const mobile of [false, true]) {
    const place = (similar: Similar) =>
      computeLayout({
        width: mobile ? 390 : 1200,
        pad: 16,
        mobile,
        tiers,
        groups: wall("下载视频", similar, { mobile }),
      });
    const before = place(asking);
    const after = place(found(3, 4));
    assert.ok(before.boxes.size > 0);
    let bottom = 0;
    for (const [id, box] of before.boxes) {
      assert.deepEqual(after.boxes.get(id), box);
      bottom = Math.max(bottom, box.y + box.h);
    }
    for (const id of [3, 4]) assert.ok(after.boxes.get(id).y >= bottom);
  }
});

test("已经对上的不再摆一遍；照样受分类管；最多补 8 个", () => {
  assert.deepEqual(last(wall("下载视频", found(1, 3, 2, 4))), {
    key: "similar",
    ids: [3, 4],
  });
  assert.deepEqual(last(wall("下载视频", found(3, 4), { cat: "media" })), {
    key: "similar",
    ids: [3],
  });
  const many = found(...db.items.map(({ id }: { id: number }) => id));
  assert.equal(last(wall("下载视频", many)).ids?.length, 8);
});

test("一个字都没对上时：先说在找，找到了就当主角，没找到才是空的", () => {
  const [waiting] = wall("做幻灯片的", asking);
  assert.equal(waiting?.items.length, 0);
  assert.match(waiting?.heading ?? "", /正在找意思相近的/u);
  assert.match(
    wall("做幻灯片的", found(4))[0]?.heading ?? "",
    /这 1 个意思相近/u
  );
  assert.deepEqual(wall("做幻灯片的", found()), []);
});

test("接口坏了：对上的照样在，底下多一句；没填的什么都不多", () => {
  const failed = { phase: "failed", ids: [], left: 0 };
  const groups = wall("下载视频", failed);
  assert.equal(groups[0]?.items.length, 2);
  assert.match(groups.at(-1)?.heading ?? "", /没找成/u);
  assert.deepEqual(wall("做幻灯片的", failed), [], "空着的那一屏自己会说");
  const off = wall("下载视频", { phase: "off", ids: [], left: 0 });
  assert.ok(off.every(({ key }) => key !== "similar"));
});

// ---------- 什么时候去问 ----------
let asked: string[] = [];
let answers: Array<(body: unknown) => void> = [];
beforeEach(() => {
  asked = [];
  answers = [];
  mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, {
    window: {
      setTimeout: (...args: Parameters<typeof setTimeout>) =>
        setTimeout(...args),
      clearTimeout: (timer: NodeJS.Timeout) => clearTimeout(timer),
    },
  });
  mock.method(globalThis, "fetch", (_url: string, init: { body: string }) => {
    asked.push(new URLSearchParams(init.body).get("q") ?? "");
    return new Promise((resolve) =>
      answers.push((body) => resolve(Response.json(body)))
    );
  });
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("没填向量接口：怎么打字都不发请求", async () => {
  const similar = createSimilar({
    enabled: false,
    where: "mine",
    onChange() {},
  });
  assert.equal(similar.look("做幻灯片的").phase, "off");
  mock.timers.tick(5_000);
  assert.deepEqual(asked, []);
});

test("停下来才问，连着打只问最后一句；过时的回答不要", async () => {
  let changes = 0;
  const similar = createSimilar({
    enabled: true,
    where: "mine",
    onChange: () => (changes += 1),
  });
  similar.look("做幻");
  mock.timers.tick(200);
  similar.look("做幻灯片");
  mock.timers.tick(5_000);
  assert.deepEqual(asked, ["做幻灯片"]);

  similar.look("下载");
  mock.timers.tick(5_000);
  answers[0]?.({ ids: [1], left: 0 });
  await settle();
  assert.equal(changes, 0);
  assert.equal(similar.look("下载").phase, "asking");

  answers[1]?.({ ids: [2], left: 0 });
  await settle();
  await settle();
  assert.equal(changes, 1);
  assert.deepEqual(similar.look("下载").ids, [2]);
  assert.deepEqual(asked, ["做幻灯片", "下载"], "换分类重画时不再问一遍");
});

test("朋友的收藏还在算：先摆算好的，过一会儿自己再来问，算完就停", async () => {
  const similar = createSimilar({
    enabled: true,
    where: "friends",
    onChange() {},
  });
  similar.look("下载");
  mock.timers.tick(1_000);
  answers[0]?.({ ids: [2], left: 5 });
  await settle();
  await settle();
  assert.deepEqual(similar.look("下载"), {
    text: "下载",
    phase: "done",
    ids: [2],
    left: 5,
  });
  mock.timers.tick(2_000);
  assert.equal(asked.length, 2);
  answers[1]?.({ ids: [2, 3], left: 0 });
  await settle();
  await settle();
  mock.timers.tick(60_000);
  assert.equal(asked.length, 2);
});
