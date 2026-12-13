import assert from "node:assert/strict";
import { test } from "node:test";

import { serverUrl } from "./fake-site.ts";
import {
  collectionIdOf,
  homeData,
  homeItem,
  jsonHeaders,
  loginAs,
  seedCollections,
  settingsOf,
  settingsPost,
  withCatalogOf,
} from "./visitor.ts";

test("标签表：新来的人拿到默认表；加、改名、写说明、合并（可起新名字）、删除，贴着的收藏跟着变；只动自己的", async () => {
  const cookie = await loginAs("tag-table-user", 322);
  const tags = async (sessionCookie = cookie) =>
    (await settingsOf(sessionCookie)).tags as Array<{
      name: string;
      note: string;
      count: number;
      samples: Array<{ name: string }>;
    }>;
  const tag = async (name: string) =>
    (await tags()).find((item) => item.name === name);
  const tagsOf = async (name: string) => (await homeItem(cookie, name))?.utags;
  const change = (action: string, fields: Array<[string, string]>) =>
    settingsPost(cookie, `/settings/tags/${action}`, fields);

  const initial = await tags();
  assert.equal(initial.length, 54, "新用户的默认表是定稿的 54 个");
  assert.ok(
    initial.every((item) => item.note.length > 0),
    "每个默认标签都带一句写给 AI 的说明"
  );
  seedCollections("tag-table-user", "tag-table-tool", 2, {
    usage: ["AI 编程", "提示词"],
    tech: ["Go"],
  });
  assert.equal((await tag("AI 编程"))?.count, 2, "数着贴了几条收藏");
  assert.deepEqual(
    (await tag("AI 编程"))?.samples.map((item) => item.name).sort(),
    ["tag-table-tool-1", "tag-table-tool-2"],
    "带着几条贴了它的收藏当例子"
  );

  const added = await change("add", [
    ["name", "测试新标签"],
    ["note", "给测试用的项目"],
  ]);
  assert.equal(added.status, 200);
  assert.equal((await tag("测试新标签"))?.note, "给测试用的项目");
  const duplicate = await change("add", [["name", "ai编程"]]);
  assert.equal(duplicate.status, 400, "大小写、空格不同也算同一个");
  assert.ok(duplicate.body.error);

  assert.equal(
    (
      await change("rename", [
        ["name", "提示词"],
        ["newName", "提示词库"],
      ])
    ).status,
    200
  );
  assert.deepEqual(
    await tagsOf("tag-table-tool-1"),
    ["AI 编程", "提示词库"],
    "改名后贴着的收藏一起换"
  );

  // 服务器给的顺序就是页面上的顺序（用得多的在前，同样多按名字）：
  // 页面存完说明不重画整张表，顺序一变，「下一个」就跳到别的标签上
  const before = await tags();
  assert.deepEqual(
    before.map((item) => item.name),
    [...before]
      .sort(
        (a, b) =>
          b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN")
      )
      .map((item) => item.name)
  );
  const noted = await change("note", [
    ["name", "AI 编程"],
    ["note", "让 AI 写代码"],
  ]);
  assert.equal(noted.status, 200);
  assert.deepEqual(
    noted.body.settings.tags.map((item: { name: string }) => item.name),
    before.map((item) => item.name),
    "存说明前后顺序不变"
  );
  assert.equal((await tag("AI 编程"))?.note, "让 AI 写代码");

  const merged = await change("merge", [
    ["name", "AI 编程"],
    ["name", "提示词库"],
    ["into", "AI 编程"],
    ["newName", "AI 写代码"],
  ]);
  assert.equal(merged.status, 200);
  assert.equal(await tag("提示词库"), undefined, "并掉的从表里拿掉");
  assert.equal(await tag("AI 编程"), undefined, "留下的那个改成了新名字");
  assert.equal((await tag("AI 写代码"))?.count, 2);
  assert.deepEqual(await tagsOf("tag-table-tool-2"), ["AI 写代码"]);

  assert.equal((await change("delete", [["name", "AI 写代码"]])).status, 200);
  assert.equal(await tag("AI 写代码"), undefined);
  assert.deepEqual(
    await tagsOf("tag-table-tool-2"),
    [],
    "删掉的标签从收藏上一起去掉"
  );

  const peerCookie = await loginAs("tag-table-peer", 323);
  const peerTags = await tags(peerCookie);
  assert.equal(peerTags.length, 54, "别人的表不受影响");
  assert.ok(peerTags.some((item) => item.name === "AI 编程"));
  assert.equal(
    (
      await settingsPost(peerCookie, "/settings/tags/delete", [
        ["name", "测试新标签"],
      ])
    ).status,
    400,
    "动不到别人加的标签"
  );
  assert.ok(await tag("测试新标签"), "我的还在");

  const anonymous = await fetch(serverUrl("/settings/tags/add"), {
    method: "POST",
    headers: {
      ...jsonHeaders,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ name: "偷加的" }),
  });
  assert.equal(anonymous.status, 401);
});

test("待收标签：收进表后提过它的收藏自动贴上、不超过 4 个；并入已有；丢掉；只动自己的", async () => {
  const cookie = await loginAs("pending-tag-user", 324);
  seedCollections("pending-tag-user", "pending-room", 1, {
    usage: ["AI 助手"],
    tech: [],
  });
  seedCollections("pending-tag-user", "pending-full", 1, {
    usage: ["AI 助手", "AI 编程", "智能体", "提示词"],
    tech: [],
  });
  const room = Number(await collectionIdOf(cookie, "pending-room-1"));
  const full = Number(await collectionIdOf(cookie, "pending-full-1"));
  const [adoptId, mergeId, discardId] = withCatalogOf(
    "pending-tag-user",
    (catalog) => {
      const adopt = catalog.recordPendingTag("浏览器扩展开发", room);
      catalog.recordPendingTag("浏览器扩展开发", full);
      const merge = catalog.recordPendingTag("聊天机器人", room);
      const discard = catalog.recordPendingTag("一次性的词", room);
      return [adopt?.id, merge?.id, discard?.id].map(Number);
    }
  );
  const pending = (await settingsOf(cookie)).pending as Array<{
    id: number;
    name: string;
    projects: Array<{ name: string }>;
  }>;
  assert.deepEqual(
    pending
      .find((item) => item.id === adoptId)
      ?.projects.map((item) => item.name),
    ["pending-room-1", "pending-full-1"],
    "列出提它的项目"
  );

  const adopted = await settingsPost(cookie, "/settings/tags/pending/adopt", [
    ["id", String(adoptId)],
  ]);
  assert.equal(adopted.status, 200);
  assert.deepEqual(adopted.body.result, {
    tag: "浏览器扩展开发",
    tagged: 1,
    full: 1,
  });
  assert.ok(
    adopted.body.settings.tags.some(
      (item: { name: string }) => item.name === "浏览器扩展开发"
    ),
    "收进了表"
  );
  assert.deepEqual(
    (await homeItem(cookie, "pending-room-1"))?.utags,
    ["AI 助手", "浏览器扩展开发"],
    "提过它的收藏自动贴上"
  );
  assert.equal(
    (await homeItem(cookie, "pending-full-1"))?.utags.length,
    4,
    "已经贴满 4 个的不再加"
  );

  const merged = await settingsPost(cookie, "/settings/tags/pending/merge", [
    ["id", String(mergeId)],
    ["into", "AI 助手"],
  ]);
  assert.equal(merged.status, 200);
  assert.equal(merged.body.result.tag, "AI 助手");
  assert.deepEqual(
    (await homeItem(cookie, "pending-room-1"))?.utags,
    ["AI 助手", "浏览器扩展开发"],
    "并入已有的：已经贴着就不重复贴"
  );
  assert.equal(
    merged.body.settings.tags.some(
      (item: { name: string }) => item.name === "聊天机器人"
    ),
    false,
    "并入的那个词不进表"
  );

  const peerCookie = await loginAs("pending-tag-peer", 325);
  assert.equal(
    (
      await settingsPost(peerCookie, "/settings/tags/pending/discard", [
        ["id", String(discardId)],
      ])
    ).status,
    400,
    "丢不掉别人的待收标签"
  );

  const discarded = await settingsPost(
    cookie,
    "/settings/tags/pending/discard",
    [["id", String(discardId)]]
  );
  assert.equal(discarded.status, 200);
  assert.deepEqual(discarded.body.settings.pending, [], "三个都处理完了");
  assert.equal(
    discarded.body.settings.tags.some(
      (item: { name: string }) => item.name === "一次性的词"
    ),
    false
  );
});

test("预览栏手动加用途标签：候选是自己的标签表；表里没有的保存时当场收进表，表里有的用表里的写法", async () => {
  const cookie = await loginAs("picker-user", 332);
  seedCollections("picker-user", "picker-tool", 1, {
    usage: ["AI 助手"],
    tech: [],
  });
  const before = await homeData(cookie);
  assert.equal(before.usageTags.length, 54, "候选就是自己的标签表");
  assert.deepEqual(
    before.usageTags,
    (await settingsOf(cookie)).tags.map((tag: { name: string }) => tag.name),
    "顺序和设置里排的一样"
  );
  const id = await collectionIdOf(cookie, "picker-tool-1");
  const saved = await settingsPost(cookie, `/collections/${id}/edit`, [
    ["oneLine", "picker-tool-1 的中文用途"],
    ["usageTag", "AI 助手"],
    ["usageTag", "ai编程"],
    ["usageTag", "自己起的新标签"],
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.item.utags, [
    "AI 助手",
    "AI 编程",
    "自己起的新标签",
  ]);
  const after = await homeData(cookie);
  assert.ok(after.usageTags.includes("自己起的新标签"), "新标签收进了表");
  assert.equal(after.usageTags.length, 55);
});
