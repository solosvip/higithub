import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { openCatalog } from "../index.ts";
import {
  catalog,
  directory,
  resolveUserOrThrow,
  saveCollection,
  saveCollectionFor,
  store,
} from "./fixtures.ts";

test("搜索和全部筛选条件按交集组合", () => {
  saveCollection({
    id: 101,
    owner: "tools",
    name: "writer",
    description: "writing helper",
    language: "TypeScript",
    categoryId: "content",
    oneLine: "帮助创作者整理长文章",
    usageTags: ["内容创作", "知识管理"],
    techTags: ["TypeScript", "Node.js"],
    stars: 20,
  });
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

  assert.deepEqual(
    catalog
      .searchCollections({ query: "创作者", sort: "recent" })
      .map((item) => item.repository.name),
    ["writer"]
  );
  assert.deepEqual(
    catalog
      .searchCollections({
        categoryId: "content",
        language: "TypeScript",
        usageTags: ["内容创作", "知识管理"],
        techTags: ["Node.js"],
        sort: "recent",
      })
      .map((item) => item.repository.name),
    ["writer"]
  );
  assert.equal(
    catalog.searchCollections({
      usageTags: ["内容创作", "部署"],
      sort: "recent",
    }).length,
    0
  );
});

test("有关键词时按命中位置分档：名字最前，GitHub 英文简介最后，档内再按所选排序", () => {
  const ranking = openCatalog(path.join(directory, "ranking.sqlite"));
  const mine = ranking.forUser(resolveUserOrThrow(ranking, 501, "ranker").id);
  const save = (input: {
    id: number;
    name: string;
    stars: number;
    description?: string;
    topics?: string[];
    oneLine?: string;
    detailedSummary?: string;
    usageTags?: string[];
  }) => {
    const draft = mine.createDraft({
      id: input.id,
      owner: "someone",
      name: input.name,
      fullName: `someone/${input.name}`,
      canonicalUrl: `https://github.com/someone/${input.name}`,
      description: input.description ?? "a tool",
      topics: input.topics ?? [],
      primaryLanguage: "Go",
      license: null,
      stars: input.stars,
      archived: false,
      updatedAt: "2026-07-20T12:00:00Z",
      readme: null,
    });
    const usageTags = input.usageTags ?? ["效率工具"];
    mine.saveDraftOrganization(draft.id, {
      oneLine: input.oneLine ?? "一个小工具",
      detailedSummary: input.detailedSummary ?? "帮你省时间。",
      capabilities: ["自动整理"],
      scenarios: ["日常工作"],
      categoryId: "other",
      usageTags,
      techTags: ["Go"],
      newCategorySuggestion: null,
    });
    mine.confirmDraft({
      id: draft.id,
      categoryId: "other",
      usageTags,
      techTags: ["Go"],
    });
  };
  // 按收藏先后存：越往后越新，Stars 也故意让「泛」的更高，好看出分档压过它们
  save({ id: 1, name: "open-cli", stars: 5 });
  save({ id: 2, name: "OpenBoard", stars: 50 });
  save({ id: 3, name: "tag-hit", stars: 100, usageTags: ["OpenAPI 文档"] });
  save({
    id: 4,
    name: "summary-hit",
    stars: 200,
    detailedSummary: "封装了 OpenAI 的接口。",
  });
  save({ id: 5, name: "topic-hit", stars: 300, topics: ["opensource"] });
  save({
    id: 6,
    name: "readme-hit",
    stars: 400,
    description: "An open-source helper",
  });
  save({ id: 7, name: "unrelated", stars: 500 });

  const names = (sort: "recent" | "stars" | "name", query = "open") =>
    mine
      .searchCollections({ query, sort })
      .map((collection) => collection.repository.name);

  assert.deepEqual(names("recent"), [
    "OpenBoard",
    "open-cli",
    "tag-hit",
    "summary-hit",
    "readme-hit",
    "topic-hit",
  ]);
  assert.deepEqual(
    names("stars"),
    [
      "OpenBoard",
      "open-cli",
      "tag-hit",
      "summary-hit",
      "readme-hit",
      "topic-hit",
    ],
    "档内按 Stars，档次压过 Stars"
  );
  assert.deepEqual(
    names("name"),
    [
      "open-cli",
      "OpenBoard",
      "tag-hit",
      "summary-hit",
      "readme-hit",
      "topic-hit",
    ],
    "档内按名称"
  );

  // 好朋友页把几个人的结果合在一起，也按同样的档次排
  const viewer = resolveUserOrThrow(ranking, 502, "viewer");
  ranking.setSharesCollections(
    resolveUserOrThrow(ranking, 501, "ranker").id,
    true
  );
  assert.deepEqual(
    ranking
      .listSharedCollections(viewer.id, { query: "open", sort: "recent" })
      .map(({ collection }) => collection.repository.name),
    names("recent")
  );
  assert.deepEqual(names("recent", "OPEN"), names("recent"), "不分大小写");
  assert.deepEqual(
    mine
      .searchCollections({ sort: "stars" })
      .map((collection) => collection.repository.name),
    [
      "unrelated",
      "readme-hit",
      "topic-hit",
      "summary-hit",
      "tag-hit",
      "OpenBoard",
      "open-cli",
    ],
    "没有关键词时照旧只按所选排序"
  );
  ranking.close();
});

test("最近、Stars 和名称排序稳定", () => {
  assert.deepEqual(
    catalog
      .searchCollections({ sort: "stars" })
      .map((item) => item.repository.name),
    ["deploy", "writer"]
  );
  assert.deepEqual(
    catalog
      .searchCollections({ sort: "name" })
      .map((item) => item.repository.name),
    ["deploy", "writer"]
  );
});

test("相关收藏按标签和分类的重合度排序，并说明推荐理由", () => {
  const owner = store.forUser(resolveUserOrThrow(store, 5, "related").id);
  const base = {
    description: "相关推荐测试",
    stars: 10,
  };
  saveCollectionFor(owner, {
    ...base,
    id: 7001,
    owner: "a",
    name: "target",
    language: "Rust",
    categoryId: "development",
    oneLine: "被查看的那一条",
    usageTags: ["命令行工具", "文件查看"],
    techTags: ["Rust"],
  });
  saveCollectionFor(owner, {
    ...base,
    id: 7002,
    owner: "a",
    name: "very-close",
    language: "Rust",
    categoryId: "development",
    oneLine: "同分类同标签同语言",
    usageTags: ["命令行工具", "文件查看"],
    techTags: ["Rust"],
  });
  saveCollectionFor(owner, {
    ...base,
    id: 7003,
    owner: "a",
    name: "one-tag",
    language: "Go",
    categoryId: "design",
    oneLine: "只有一个用途标签相同",
    usageTags: ["命令行工具"],
    techTags: ["Go"],
  });
  saveCollectionFor(owner, {
    ...base,
    id: 7004,
    owner: "a",
    name: "unrelated",
    language: "Java",
    categoryId: "content",
    oneLine: "毫无关系",
    usageTags: ["写作"],
    techTags: ["Java"],
  });

  const targetId = owner.findByRepositoryId(7001)?.id ?? 0;
  const related = owner.listRelated(targetId);
  assert.deepEqual(
    related.map((item) => item.collection.repository.name),
    ["very-close", "one-tag"],
    "毫无关系的那条不出现，重合多的排前面"
  );
  assert.ok(
    related[0]?.reasons.includes("命令行工具"),
    "推荐理由里说明命中的标签"
  );
  assert.equal(
    related.some((item) => item.collection.id === targetId),
    false,
    "不会把自己推荐给自己"
  );
});

test("同一个词只算一次分、只写一次理由：技术标签和主要语言同名时不重复", () => {
  const owner = store.forUser(resolveUserOrThrow(store, 6, "reasons").id);
  const base = {
    description: "推荐理由去重测试",
    stars: 10,
    usageTags: ["网页插件"],
  };
  saveCollectionFor(owner, {
    ...base,
    id: 7101,
    owner: "b",
    name: "target",
    language: "JavaScript",
    categoryId: "development",
    oneLine: "被查看的那一条",
    techTags: ["JavaScript", "React"],
  });
  saveCollectionFor(owner, {
    ...base,
    id: 7102,
    owner: "b",
    name: "same-language",
    language: "JavaScript",
    categoryId: "design",
    oneLine: "技术标签和语言都是 JavaScript，星更多",
    techTags: ["javascript"],
    stars: 100,
  });
  saveCollectionFor(owner, {
    ...base,
    id: 7103,
    owner: "b",
    name: "two-tech",
    language: "Go",
    categoryId: "design",
    oneLine: "真有两个技术标签相同",
    techTags: ["React", "JavaScript"],
  });

  const targetId = owner.findByRepositoryId(7101)?.id ?? 0;
  const related = owner.listRelated(targetId);
  assert.deepEqual(
    related.map((item) => item.collection.repository.name),
    ["two-tech", "same-language"],
    "JavaScript 既是技术标签又是语言，只算一次，排在真有两个共同标签的后面"
  );
  assert.deepEqual(related[1]?.reasons, ["网页插件", "JavaScript"]);
});
