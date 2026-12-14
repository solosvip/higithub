// 带回的一批「收进墙里」以后：没整理成的、没轮到的、半路取消星标的，在墙上怎么显示
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type Json,
  aiCalls,
  bring,
  delivered,
  fake,
  hold,
  home,
  look,
  names,
  onPage,
  post,
  shelve,
  star,
  state,
  syncRecord,
  unreadable,
  until,
} from "./star-site.ts";

// 这里说的都是第一次同步做完、收起横幅以后再带回来的几批
const firstLook = await look(false);
await bring(firstLook.news.items.map((item: Json) => item.rid));
await until((value) => !value.working);
await shelve("banner");

const brief = (entries: Json[]) =>
  entries.map((entry) => [entry.rid, entry.status, Boolean(entry.onWall)]);

test("收进墙里：没整理成的回到按时间该在的位置，原因和再试都还在", async () => {
  fake.stars = [
    star(201, "broken-tool"),
    star(200, "fine-tool"),
    ...fake.stars,
  ];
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
  fake.stars = [star(202, "next-tool"), ...fake.stars];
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
  fake.stars = [
    star(204, "busy-tool"),
    star(203, "queued-tool"),
    ...fake.stars,
  ];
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
  fake.stars = [star(205, "gone-tool"), ...fake.stars];
  unreadable.add("gone-tool");
  await look();
  await bring([205]);
  await until((value) => !value.working);
  await shelve();
  assert.ok((await state()).entries.some((entry: Json) => entry.rid === 205));

  fake.stars = fake.stars.filter((entry) => entry.name !== "gone-tool");
  await look();
  assert.ok(!(await state()).entries.some((entry: Json) => entry.rid === 205));
  unreadable.delete("gone-tool");
});

test("没轮到就取消了星标的：占位撤掉，接着整理也不再替它花钱", async () => {
  fake.stars = [
    star(208, "kept-busy"),
    star(207, "kept-queued"),
    star(206, "dropped-queued"),
    ...fake.stars,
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

  fake.stars = fake.stars.filter((entry) => entry.name !== "dropped-queued");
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
  fake.stars = [
    star(209, "drain-broken"),
    star(212, "drain-running"),
    star(211, "drain-queued"),
    star(210, "drain-more"),
    ...fake.stars,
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
  fake.stars = [star(213, "drain-busy"), ...fake.stars];
  const busy = hold("drain-busy");
  await look();
  await bring([213]);
  await post("/imports/continue", { scope: "group" });

  fake.stars = fake.stars.filter(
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

  fake.stars = [star(214, "drain-next"), ...fake.stars];
  await look();
  assert.equal((await bring([214])).status, 200, "新星标照样带得回来");
  await until((value) => !value.working);
  await shelve();
  unreadable.delete("drain-broken");
});

test("收进墙里以后接着整理：进度从 0 走到总数，做完的不从总数里消失", async () => {
  fake.stars = [
    star(217, "count-third"),
    star(216, "count-second"),
    star(215, "count-first"),
    ...fake.stars,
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
  fake.stars = [
    star(219, "other-running"),
    star(218, "other-queued"),
    ...fake.stars,
  ];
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
  fake.stars = [star(220, "late-tool"), ...fake.stars];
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
  const entry = fake.stars.find((item) => item.name === "newest-tool");
  assert.ok(entry);
  const without = () =>
    fake.stars.filter((item) => item.name !== "newest-tool");
  const archived = async () => names((await home()).archived);

  fake.stars = without();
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

  fake.stars = [entry, ...fake.stars];
  await look();
  fake.stars = without();
  await look();
  assert.ok((await archived()).includes("newest-tool"), "照旧自动归档");
});

test("没整理成的取消了星标：设置页的「没整理成的」也不再列", async () => {
  const listed = async () =>
    (await syncRecord()).failed.some(
      (item: Json) => item.full === "example/stubborn-tool"
    );
  fake.stars = [star(230, "stubborn-tool"), ...fake.stars];
  unreadable.add("stubborn-tool");
  await look();
  await bring([230]);
  await until((value) => !value.working);
  await shelve();
  assert.ok(await listed(), "还点着星，列出来让人再试");

  fake.stars = fake.stars.filter((entry) => entry.name !== "stubborn-tool");
  await look();
  assert.ok(!(await listed()));
  unreadable.delete("stubborn-tool");
});
