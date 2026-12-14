import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import {
  defaultUsageTags,
  legacyUsageTagMap,
  openCatalog,
  type Catalog,
  type CatalogStore,
} from "../index.ts";

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-usage-tags-"));
after(() => rm(directory, { recursive: true, force: true }));

function userCatalog(store: CatalogStore, githubId: number): Catalog {
  const resolved = store.resolveUser({
    githubId,
    login: `user-${githubId}`,
    name: null,
    avatarUrl: null,
  });
  if (resolved.status !== "ok") throw new Error("测试用户创建失败");
  return store.forUser(resolved.user.id);
}

/** 存一条收藏，用途标签原样写进去（模拟整理结果或老版本留下的标签） */
function save(catalog: Catalog, id: number, usageTags: string[]): number {
  const draft = catalog.createDraft({
    id,
    owner: "owner",
    name: `repo-${id}`,
    fullName: `owner/repo-${id}`,
    canonicalUrl: `https://github.com/owner/repo-${id}`,
    description: "",
    topics: [],
    primaryLanguage: "Go",
    license: null,
    stars: 1,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  catalog.saveDraftOrganization(draft.id, {
    oneLine: `示例 ${id}`,
    detailedSummary: "示例",
    capabilities: [],
    scenarios: [],
    categoryId: "other",
    usageTags,
    techTags: ["Go"],
    newCategorySuggestion: null,
  });
  return catalog.confirmDraft({
    id: draft.id,
    categoryId: "other",
    usageTags,
    techTags: ["Go"],
  }).id;
}

const tagsOf = (catalog: Catalog, id: number) =>
  catalog.getCollection(id)?.organization.usageTags;
const tableNames = (catalog: Catalog) =>
  catalog.listUsageTags().map((tag) => tag.name);

test("默认标签表是定稿的 54 个通用词，各带一句说明；对照表只会换成表里的标签或丢掉", () => {
  assert.equal(defaultUsageTags.length, 54);
  const names = new Set(defaultUsageTags.map((tag) => tag.name));
  assert.equal(names.size, 54, "没有重名");
  assert.ok(defaultUsageTags.every((tag) => tag.note.length > 0));
  const values = Object.values(legacyUsageTagMap);
  assert.ok(values.length > 700, "覆盖全部老标签");
  assert.ok(values.every((value) => value === "" || names.has(value)));
});

test("新用户拿到默认表；改自己的表不影响别人的", () => {
  const store = openCatalog(path.join(directory, "two-users.sqlite"));
  const alice = userCatalog(store, 1);
  const bob = userCatalog(store, 2);
  const defaults = defaultUsageTags.map((tag) => tag.name);
  assert.deepEqual(tableNames(alice), defaults);
  assert.deepEqual(tableNames(bob), defaults);
  assert.equal(
    alice.listUsageTags()[0]?.note,
    defaultUsageTags[0]?.note,
    "说明一起带上"
  );

  alice.addUsageTag("播客", "播客相关");
  alice.renameUsageTag("AI 助手", "AI 伙伴");
  alice.deleteUsageTag("游戏");
  alice.mergeUsageTags(["翻译", "阅读"], "阅读");

  assert.ok(tableNames(alice).includes("播客"));
  assert.ok(tableNames(alice).includes("AI 伙伴"));
  assert.ok(!tableNames(alice).includes("游戏"));
  assert.ok(!tableNames(alice).includes("翻译"));
  assert.deepEqual(tableNames(bob), defaults, "别人的表一点没变");
  store.close();
});

test("标签表：加、改名、合并、删除会带着收藏一起改，数量只算在用的；重名和超长拒绝", () => {
  const store = openCatalog(path.join(directory, "edit.sqlite"));
  const mine = userCatalog(store, 1);
  const a = save(mine, 101, ["AI 助手", "翻译"]);
  const b = save(mine, 102, ["AI 助手", "阅读", "搜索"]);
  const archived = save(mine, 103, ["翻译"]);
  mine.setCollectionStatus(archived, "archived");

  const count = (name: string) =>
    mine.listUsageTags().find((tag) => tag.name === name)?.count;
  assert.equal(count("AI 助手"), 2);
  assert.equal(count("翻译"), 1, "已归档的不算");

  assert.throws(() => mine.addUsageTag("ai助手"), /已经有「AI 助手」/);
  assert.throws(() => mine.addUsageTag("  "), /不能为空/);
  assert.throws(() => mine.addUsageTag("一二三四五六七八九十一二三"), /最多/);
  assert.throws(() => mine.renameUsageTag("翻译", "阅读"), /合并/);

  mine.renameUsageTag("AI 助手", "AI 伙伴");
  assert.deepEqual(tagsOf(mine, a), ["AI 伙伴", "翻译"]);
  assert.deepEqual(tagsOf(mine, b), ["AI 伙伴", "阅读", "搜索"]);

  // 合并：b 同时贴着阅读和翻译的话只留一个；已归档的一起改
  mine.mergeUsageTags(["翻译", "阅读"], "阅读");
  assert.deepEqual(tagsOf(mine, a), ["AI 伙伴", "阅读"]);
  assert.deepEqual(tagsOf(mine, b), ["AI 伙伴", "阅读", "搜索"]);
  assert.deepEqual(tagsOf(mine, archived), ["阅读"]);

  mine.deleteUsageTag("搜索");
  assert.deepEqual(tagsOf(mine, b), ["AI 伙伴", "阅读"]);
  assert.ok(!tableNames(mine).includes("搜索"));

  mine.setUsageTagNote("阅读", "读东西用的");
  assert.equal(
    mine.listUsageTags().find((tag) => tag.name === "阅读")?.note,
    "读东西用的"
  );
  store.close();
});

test("预览栏手动加的标签：表里有同一个就用表里的写法，没有就当场收进表", () => {
  const store = openCatalog(path.join(directory, "manual.sqlite"));
  const mine = userCatalog(store, 1);
  const id = save(mine, 201, ["AI 助手"]);
  mine.setCollectionDetails(id, {
    oneLine: "示例 201",
    usageTags: ["ai助手", "冥想"],
    techTags: ["Go"],
  });
  assert.deepEqual(tagsOf(mine, id), ["AI 助手", "冥想"]);
  assert.equal(tableNames(mine).at(-1), "冥想", "新建的直接进表，排在最后");
  store.close();
});

test("待收标签：收进表后提过它的项目自动贴上且不超过 4 个；并入、丢掉行为正确", () => {
  const store = openCatalog(path.join(directory, "pending.sqlite"));
  const mine = userCatalog(store, 1);
  const one = save(mine, 301, ["AI 助手"]);
  const full = save(mine, 302, ["AI 助手", "翻译", "阅读", "搜索"]);
  const two = save(mine, 303, []);

  assert.equal(
    mine.recordPendingTag("AI 助手", one),
    null,
    "表里已有的不进待收"
  );
  mine.recordPendingTag("播客", one);
  mine.recordPendingTag("播客", full);
  mine.recordPendingTag("播客 ", one);
  mine.recordPendingTag("冥想", two);
  mine.recordPendingTag("番茄钟", two);

  const pending = mine.listPendingTags();
  assert.deepEqual(
    pending.map((tag) => [tag.name, tag.collections.map((item) => item.id)]),
    [
      ["播客", [one, full]],
      ["冥想", [two]],
      ["番茄钟", [two]],
    ]
  );
  assert.equal(pending[0]?.collections[0]?.name, "repo-301");

  const podcast = pending[0]?.id ?? 0;
  assert.deepEqual(mine.adoptPendingTag(podcast), {
    tag: "播客",
    tagged: 1,
    full: 1,
  });
  assert.deepEqual(tagsOf(mine, one), ["AI 助手", "播客"]);
  assert.equal(tagsOf(mine, full)?.length, 4, "已满 4 个的不贴");
  assert.ok(tableNames(mine).includes("播客"));

  const meditation = pending[1]?.id ?? 0;
  assert.deepEqual(mine.mergePendingTag(meditation, "生活兴趣"), {
    tag: "生活兴趣",
    tagged: 1,
    full: 0,
  });
  assert.deepEqual(tagsOf(mine, two), ["生活兴趣"]);
  assert.ok(!tableNames(mine).includes("冥想"), "并入不往表里加");

  mine.discardPendingTag(pending[2]?.id ?? 0);
  assert.deepEqual(tagsOf(mine, two), ["生活兴趣"], "丢掉不改收藏");
  assert.ok(!tableNames(mine).includes("番茄钟"));
  assert.deepEqual(mine.listPendingTags(), []);
  assert.throws(() => mine.discardPendingTag(podcast), /不存在或已经处理过/);

  // 别人的待收标签碰不到
  const other = userCatalog(store, 2);
  mine.recordPendingTag("番茄钟", two);
  const mineId = mine.listPendingTags()[0]?.id ?? 0;
  assert.throws(() => other.discardPendingTag(mineId), /不存在/);
  assert.deepEqual(other.listPendingTags(), []);
  store.close();
});

test("老库升级：先自动备份，再按对照表换掉老用途标签，换完每个项目不超过 4 个", async () => {
  const upgradePath = path.join(directory, "legacy-tags.sqlite");
  const backupDirectory = path.join(directory, "legacy-backups");
  const before = openCatalog(upgradePath, { backupDirectory });
  const mine = userCatalog(before, 1);
  const legacyTags = {
    assistant: ["AI助手", "代码生成", "MCP"],
    dropped: ["效率工具", "RAG"],
    many: ["Agent", "AI 代理", "视频下载", "提示词工程"],
    unknown: ["从没见过的标签", "AI 绘画"],
    archived: ["网页抓取"],
  };
  const ids = {
    assistant: save(mine, 401, []),
    dropped: save(mine, 402, []),
    many: save(mine, 403, []),
    unknown: save(mine, 404, []),
    archived: save(mine, 405, []),
  };
  mine.setCollectionStatus(ids.archived, "archived");
  before.close();
  assert.deepEqual(
    existsSync(backupDirectory) ? readdirSync(backupDirectory) : [],
    [],
    "全新的库没东西可换，不备份"
  );

  // 退回到没有标签表的 v7：表和换过的标记都没有，收藏里还是老标签
  const raw = new DatabaseSync(upgradePath);
  raw.exec(`
    DELETE FROM usage_tags;
    DELETE FROM app_metadata WHERE key = 'usage_tag_table_migrated';
    UPDATE app_metadata SET value = '7' WHERE key = 'schema_version';
  `);
  for (const name of Object.keys(ids) as Array<keyof typeof ids>) {
    raw
      .prepare(
        "UPDATE collections SET organization_json = json_set(organization_json, '$.usageTags', json(?)) WHERE id = ?"
      )
      .run(JSON.stringify(legacyTags[name]), ids[name]);
  }
  raw.close();

  const upgraded = openCatalog(upgradePath, { backupDirectory });
  const user = upgraded.listUsers()[0];
  const after = upgraded.forUser(user?.id ?? "");

  const backups = readdirSync(backupDirectory);
  assert.equal(backups.length, 1);
  assert.match(backups[0] ?? "", /^hotgithub-before-tag-table-.+\.sqlite$/u);
  const saved = new DatabaseSync(path.join(backupDirectory, backups[0] ?? ""), {
    readOnly: true,
  });
  const oldTags = saved
    .prepare(
      "SELECT json_extract(organization_json, '$.usageTags') AS tags FROM collections WHERE github_repository_id = 401"
    )
    .get()?.tags;
  saved.close();
  assert.equal(
    oldTags,
    JSON.stringify(["AI助手", "代码生成", "MCP"]),
    "备份里是换之前的样子"
  );

  assert.deepEqual(tagsOf(after, ids.assistant), [
    "AI 助手",
    "AI 编程",
    "AI 技能与插件",
  ]);
  assert.deepEqual(
    tagsOf(after, ids.dropped),
    ["知识库问答"],
    "标成丢掉的去掉"
  );
  assert.deepEqual(tagsOf(after, ids.many), ["智能体", "资源下载", "提示词"]);
  assert.deepEqual(
    tagsOf(after, ids.unknown),
    ["AI 绘画"],
    "对照表里没有、表里也没有的丢掉"
  );
  assert.ok(
    tagsOf(after, ids.archived)?.every((tag) => tableNames(after).includes(tag))
  );
  const table = new Set(tableNames(after));
  for (const collection of after.exportData().collections) {
    assert.ok(collection.organization.usageTags.length <= 4);
    assert.ok(collection.organization.usageTags.every((tag) => table.has(tag)));
  }
  upgraded.close();

  // 只换一次：再打开不再备份、不再动
  const again = openCatalog(upgradePath, { backupDirectory });
  again.close();
  assert.equal(readdirSync(backupDirectory).length, 1);
});

test("已归档的收藏可以彻底删除，在用的不能删", () => {
  const store = openCatalog(path.join(directory, "delete.sqlite"));
  const mine = userCatalog(store, 1);
  const active = save(mine, 501, ["AI 助手"]);
  const gone = save(mine, 502, ["AI 助手"]);
  mine.recordPendingTag("播客", gone);
  assert.throws(() => mine.deleteArchivedCollection(active), /先归档/);
  mine.setCollectionStatus(gone, "archived");
  assert.equal(mine.deleteArchivedCollection(gone).id, gone);
  assert.equal(mine.getCollection(gone), null);
  assert.equal(mine.findByRepositoryId(502), null);
  assert.deepEqual(mine.listPendingTags(), [], "它提的待收标签一起没了");
  assert.throws(() => mine.deleteArchivedCollection(gone), /不存在/);
  // 同一个仓库别人那份不受影响
  const other = userCatalog(store, 2);
  const theirs = save(other, 502, ["AI 助手"]);
  other.setCollectionStatus(theirs, "archived");
  assert.throws(() => mine.deleteArchivedCollection(theirs), /不存在/);
  assert.ok(other.getCollection(theirs));
  store.close();
});
