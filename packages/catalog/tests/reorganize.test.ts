// AI 整理结果怎么落到收藏上：标签只认表里的，表外的进待收；批量重新整理只换文字和标签
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { type Catalog, openCatalog } from "../index.ts";

function openMine(databasePath = ":memory:"): Catalog {
  const store = openCatalog(databasePath);
  const resolved = store.resolveUser({
    githubId: 1,
    login: "owner",
    name: null,
    avatarUrl: null,
  });
  if (resolved.status !== "ok") throw new Error("测试用户创建失败");
  return store.forUser(resolved.user.id);
}

const organized = {
  oneLine: "把网页存成 Markdown 的小工具",
  detailedSummary: "老的摘要。",
  capabilities: ["抓网页"],
  scenarios: ["存资料"],
  categoryId: "development",
  usageTags: ["数据采集"],
  techTags: ["Go"],
  newCategorySuggestion: null,
};

/** 走一遍「AI 整理 → 存草稿 → 确认」，照 AI 给的原样收下 */
function collect(
  catalog: Catalog,
  id: number,
  organization: Parameters<Catalog["saveDraftOrganization"]>[1] = organized
) {
  const draft = catalog.createDraft({
    id,
    owner: "example",
    name: `tool-${id}`,
    fullName: `example/tool-${id}`,
    canonicalUrl: `https://github.com/example/tool-${id}`,
    description: "",
    topics: [],
    primaryLanguage: "Go",
    license: null,
    stars: 1,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  const saved = catalog.saveDraftOrganization(draft.id, organization);
  return catalog.confirmDraft({
    id: draft.id,
    categoryId: organization.categoryId,
    usageTags: saved.organization?.usageTags ?? [],
    techTags: organization.techTags,
  });
}

const pending = (catalog: Catalog) =>
  catalog
    .listPendingTags()
    .map((tag) => [tag.name, tag.collections.map((item) => item.name)]);

test("整理出来的用途标签只留表里有的，写法照表里的；表外的只进待收，记着是哪个项目提的", () => {
  const catalog = openMine();
  const collection = collect(catalog, 1, {
    ...organized,
    usageTags: ["数据 采集", "ai助手", "网页存档"],
    suggestedTags: ["剪藏", "阅读"],
  });
  assert.deepEqual(collection.organization.usageTags, [
    "数据采集",
    "AI 助手",
    "阅读",
  ]);
  assert.equal(
    "suggestedTags" in collection.organization,
    false,
    "建议标签不留在收藏上"
  );
  assert.equal(collection.organization.handEdited, undefined, "不算手改");
  assert.deepEqual(pending(catalog), [
    ["网页存档", ["tool-1"]],
    ["剪藏", ["tool-1"]],
  ]);
  const names = catalog.listUsageTags().map((tag) => tag.name);
  assert.ok(!names.includes("网页存档") && !names.includes("剪藏"));
});

test("批量重新整理：换文字和标签，分类、归档、点星时间不动，表外的标签进待收", () => {
  const catalog = openMine();
  const before = collect(catalog, 1);
  catalog.setCollectionCategory(before.id, "data");
  const after = catalog.reorganizeCollection(before.id, {
    ...organized,
    oneLine: "把看到的网页存成笔记",
    categoryId: "other",
    newCategorySuggestion: "剪藏工具",
    usage: { forms: ["命令行"], selfHost: false, needsKey: false },
    aliases: ["网页剪藏", "存网页的"],
    usageTags: ["阅读"],
    suggestedTags: ["剪藏"],
  });
  assert.equal(after.organization.oneLine, "把看到的网页存成笔记");
  assert.deepEqual(after.organization.usageTags, ["阅读"]);
  assert.deepEqual(after.organization.aliases, ["网页剪藏", "存网页的"]);
  assert.equal(after.category.id, "data");
  assert.equal(after.status, "active");
  assert.equal(after.collectedAt, before.collectedAt);
  assert.deepEqual(catalog.listCategorySuggestions(), [], "不提分类建议");
  assert.deepEqual(pending(catalog), [["剪藏", ["tool-1"]]]);
});

test("手改过的简介和标签，批量重新整理都不动；别的照换，也不再替它提建议标签", () => {
  const catalog = openMine();
  const { id } = collect(catalog, 1);
  catalog.setCollectionDetails(id, {
    oneLine: "我自己写的简介",
    usageTags: ["阅读"],
    techTags: ["Go"],
  });
  const after = catalog.reorganizeCollection(id, {
    ...organized,
    oneLine: "AI 新写的一句话",
    detailedSummary: "新的摘要。",
    usageTags: ["翻译"],
    techTags: ["Rust"],
    suggestedTags: ["剪藏"],
  });
  assert.equal(after.organization.oneLine, "我自己写的简介");
  assert.deepEqual(after.organization.usageTags, ["阅读"]);
  assert.deepEqual(after.organization.techTags, ["Go"]);
  assert.equal(after.organization.detailedSummary, "新的摘要。");
  assert.deepEqual(after.organization.handEdited, {
    oneLine: true,
    tags: true,
  });
  assert.deepEqual(pending(catalog), []);
});

test("只重挑标签：只换用途标签，文字和技术标签一个字不动；归档的不整理", () => {
  const catalog = openMine();
  const { id, organization } = collect(catalog, 1);
  const after = catalog.reorganizeCollection(id, { usageTags: ["翻译"] });
  assert.deepEqual(after.organization, {
    ...organization,
    usageTags: ["翻译"],
  });
  catalog.setCollectionStatus(id, "archived");
  assert.throws(
    () => catalog.reorganizeCollection(id, { usageTags: ["阅读"] }),
    /收藏不存在/u
  );
});

test("只改简介时，老收藏的标签和表里只差空格或大小写，不算手改过标签", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-hand-edit-"));
  try {
    const file = path.join(directory, "hotgithub.sqlite");
    const catalog = openMine(file);
    const { id } = collect(catalog, 1);
    // v0.43.0 之前 AI 给的标签原样存着，没换成表里的写法
    const raw = new DatabaseSync(file);
    raw.exec(
      `UPDATE collections SET organization_json = json_set(organization_json, '$.usageTags', json('["ai助手"]'))`
    );
    raw.close();
    catalog.setCollectionDetails(id, {
      oneLine: "只改了这一句",
      usageTags: ["ai助手"],
      techTags: ["Go"],
    });
    const organization = catalog.getCollection(id)?.organization;
    assert.deepEqual(organization?.usageTags, ["AI 助手"], "换成表里的写法");
    assert.deepEqual(organization?.handEdited, { oneLine: true });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
