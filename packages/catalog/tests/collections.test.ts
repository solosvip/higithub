import assert from "node:assert/strict";
import { test } from "node:test";

import type { Catalog } from "../index.ts";
import {
  catalog,
  resolveUserOrThrow,
  saveCollection,
  saveCollectionFor,
  store,
} from "./fixtures.ts";

test("保存层拒绝每类超过四个标签", () => {
  const draft = catalog.createDraft({
    id: 104,
    owner: "tools",
    name: "too-many-tags",
    fullName: "tools/too-many-tags",
    canonicalUrl: "https://github.com/tools/too-many-tags",
    description: "test",
    topics: [],
    primaryLanguage: "TypeScript",
    license: null,
    stars: 1,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  catalog.saveDraftOrganization(draft.id, {
    oneLine: "帮助测试标签数量限制",
    detailedSummary: "用于验证保存层不会接受数量失控的标签。",
    capabilities: ["验证标签", "保护数据"],
    scenarios: ["保存收藏", "编辑收藏"],
    categoryId: "development",
    usageTags: ["一", "二", "三", "四", "五"],
    techTags: ["TypeScript"],
    newCategorySuggestion: null,
  });
  assert.throws(
    () =>
      catalog.confirmDraft({
        id: draft.id,
        categoryId: "development",
        usageTags: ["一", "二", "三", "四", "五"],
        techTags: ["TypeScript"],
      }),
    /最多保留 4 个/
  );
});

test("归档和恢复幂等且默认搜索不包含归档", () => {
  saveCollection({
    id: 102,
    owner: "tools",
    name: "deploy",
    description: "deployment helper",
    language: "Go",
    categoryId: "operations",
    oneLine: "帮助团队自动部署服务",
    usageTags: ["自动化", "部署"],
    techTags: ["Go", "Docker"],
    stars: 100,
  });
  const collection = catalog.findByRepositoryId(102);
  assert.ok(collection);
  catalog.setCollectionStatus(collection.id, "archived");
  catalog.setCollectionStatus(collection.id, "archived");
  assert.equal(
    catalog.searchCollections({ query: "部署", sort: "recent" }).length,
    0
  );
  assert.deepEqual(
    catalog
      .searchCollections({ status: "archived", sort: "recent" })
      .map((item) => item.repository.name),
    ["deploy"]
  );
  catalog.setCollectionStatus(collection.id, "active");
  catalog.setCollectionStatus(collection.id, "active");
  assert.equal(
    catalog.searchCollections({ query: "部署", sort: "recent" }).length,
    1
  );
});

test("同步 Stars 只归档来自 Stars 且被取消星标的收藏，手动收藏不动", () => {
  saveCollection({
    id: 7001,
    owner: "sync",
    name: "from-stars-unstarred",
    description: "从 Stars 来、之后取消了星标",
    language: "Go",
    categoryId: "development",
    oneLine: "从 Stars 同步来的工具",
    usageTags: ["同步测试"],
    techTags: ["Go"],
    stars: 10,
    source: "stars",
  });
  saveCollection({
    id: 7002,
    owner: "sync",
    name: "from-stars-kept",
    description: "从 Stars 来、星标还在",
    language: "Go",
    categoryId: "development",
    oneLine: "星标还在的工具",
    usageTags: ["同步测试"],
    techTags: ["Go"],
    stars: 11,
    source: "stars",
  });
  saveCollection({
    id: 7003,
    owner: "sync",
    name: "added-by-hand",
    description: "手动粘链接收藏的",
    language: "Go",
    categoryId: "development",
    oneLine: "手动收藏的工具",
    usageTags: ["同步测试"],
    techTags: ["Go"],
    stars: 12,
  });

  // 当前星标列表里只剩 7002：7001 被取消了，7003 从来没星标过（手动加的）
  const archived = catalog.archiveUnstarred([7002]);
  assert.deepEqual(
    archived.map((collection) => collection.repository.id),
    [7001]
  );
  assert.equal(archived[0]?.status, "archived");
  assert.equal(archived[0]?.source, "stars");

  const byId = (id: number) =>
    catalog.listCollections().find((c) => c.repository.id === id) ??
    catalog
      .searchCollections({ status: "archived", sort: "recent" })
      .find((c) => c.repository.id === id);
  assert.equal(byId(7001)?.status, "archived");
  assert.equal(byId(7002)?.status, "active");
  // 手动收藏虽然也不在星标列表里，但一根手指都不能碰
  assert.equal(byId(7003)?.status, "active");
  assert.equal(byId(7003)?.source, "manual");

  // 再同步一次不会重复归档，也不会把已归档的翻出来
  assert.deepEqual(catalog.archiveUnstarred([7002]), []);
});

test("手动编辑只更新本人的简介和标签，列表、搜索和筛选立即生效", () => {
  saveCollection({
    id: 9180,
    owner: "tools",
    name: "manual-details",
    description: "test",
    language: "Go",
    categoryId: "other",
    oneLine: "旧版示例简介",
    usageTags: ["旧用途"],
    techTags: ["Go"],
    stars: 3,
    source: "stars",
  });
  const original = catalog.findByRepositoryId(9180);
  assert.ok(original);
  const other = store.forUser(resolveUserOrThrow(store, 9180, "editor").id);
  const details = {
    oneLine: "  新版手写简介  ",
    usageTags: ["  API   文档 ", "api 文档", "团队协作"],
    techTags: [],
  };

  assert.throws(
    () => other.setCollectionDetails(original.id, details),
    /收藏不存在/
  );
  const invalidDetails: Array<
    [Partial<Parameters<Catalog["setCollectionDetails"]>[1]>, RegExp]
  > = [
    [{ oneLine: "  " }, /简介不能为空/],
    [{ oneLine: "长".repeat(41) }, /简介须为一行，最多 40 个字符/],
    [{ usageTags: [" "] }, /用途标签不能为空/],
    [{ usageTags: ["长".repeat(13)] }, /用途标签最多 12 个字符/],
    [{ techTags: ["t".repeat(21)] }, /技术标签最多 20 个字符/],
    [{ techTags: ["a", "b", "c", "d", "e"] }, /每类标签最多保留 4 个/],
  ];
  for (const [changes, message] of invalidDetails) {
    assert.throws(
      () =>
        catalog.setCollectionDetails(original.id, { ...details, ...changes }),
      message
    );
  }
  assert.deepEqual(catalog.getCollection(original.id), original);

  catalog.setCollectionDetails(original.id, details);
  const updated = catalog
    .listCollections()
    .find((item) => item.id === original.id);
  assert.deepEqual(updated, {
    ...original,
    organization: {
      ...original.organization,
      oneLine: "新版手写简介",
      usageTags: ["api 文档", "团队协作"],
      techTags: [],
      handEdited: { oneLine: true, tags: true },
    },
  });
  assert.deepEqual(
    catalog.searchCollections({
      query: "手写简介",
      usageTags: ["API 文档"],
      sort: "recent",
    }),
    [updated]
  );
  assert.deepEqual(
    catalog.searchCollections({ usageTags: ["旧用途"], sort: "recent" }),
    []
  );
  assert.deepEqual(
    catalog.searchCollections({
      query: "手写简介",
      techTags: ["Go"],
      sort: "recent",
    }),
    []
  );
});

test("全站每条收藏的编号和主人都列得出来，归档的也在", () => {
  const first = resolveUserOrThrow(store, 11, "owners-a");
  const second = resolveUserOrThrow(store, 12, "owners-b");
  const base = {
    description: "列主人测试",
    stars: 1,
    language: "Go",
    categoryId: "development",
    oneLine: "列主人测试",
    usageTags: ["列主人"],
    techTags: ["Go"],
  };
  saveCollectionFor(store.forUser(first.id), {
    ...base,
    id: 7201,
    owner: "c",
    name: "active-one",
  });
  saveCollectionFor(store.forUser(second.id), {
    ...base,
    id: 7202,
    owner: "c",
    name: "archived-one",
  });
  const activeId = store.forUser(first.id).findByRepositoryId(7201)?.id ?? 0;
  const archivedId = store.forUser(second.id).findByRepositoryId(7202)?.id ?? 0;
  store.forUser(second.id).setCollectionStatus(archivedId, "archived");

  const owners = store.listCollectionOwners();
  assert.deepEqual(
    owners.filter((owner) =>
      [activeId, archivedId].includes(owner.collectionId)
    ),
    [
      { collectionId: activeId, userId: first.id },
      { collectionId: archivedId, userId: second.id },
    ]
  );
});

test("手改过哪几项记在收藏上：原样保存不记，别人那份带的记号不算我的", () => {
  const handEdited = (repositoryId: number) =>
    catalog.findByRepositoryId(repositoryId)?.organization.handEdited;
  saveCollection({
    id: 9181,
    owner: "tools",
    name: "hand-edited",
    description: "test",
    language: "Go",
    categoryId: "other",
    oneLine: "原来的简介",
    usageTags: ["旧用途"],
    techTags: ["Go", "SQLite"],
    stars: 3,
    source: "stars",
  });
  const item = catalog.findByRepositoryId(9181);
  assert.ok(item);
  const edit = (oneLine: string, techTags: string[]) =>
    catalog.setCollectionDetails(item.id, {
      oneLine,
      usageTags: ["旧用途"],
      techTags,
    });

  edit("原来的简介", ["SQLite", "Go"]);
  assert.equal(handEdited(9181), undefined, "原样保存（顺序换了也一样）不记");
  edit("我自己写的", ["Go", "SQLite"]);
  assert.deepEqual(handEdited(9181), { oneLine: true });
  edit("我自己写的", ["Go"]);
  assert.deepEqual(handEdited(9181), { oneLine: true, tags: true });

  // 「我也收藏」把别人的整理结果原样拿来；贴链接时在预览里改了标签算手改
  const theirs = catalog.getCollection(item.id)?.organization;
  assert.ok(theirs);
  const collect = (repositoryId: number, usageTags: string[]) => {
    const draft = catalog.createDraft({
      ...item.repository,
      id: repositoryId,
      readme: null,
    });
    catalog.saveDraftOrganization(draft.id, theirs);
    catalog.confirmDraft({
      id: draft.id,
      categoryId: "other",
      usageTags,
      techTags: theirs.techTags,
    });
  };
  collect(9182, theirs.usageTags);
  assert.equal(handEdited(9182), undefined);
  collect(9183, ["换一个"]);
  assert.deepEqual(handEdited(9183), { tags: true });
});
