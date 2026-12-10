import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import {
  categoryColors,
  openCatalog,
  type Catalog,
  type CatalogStore,
  type User,
} from "../index.ts";

interface CollectionInput {
  id: number;
  owner: string;
  name: string;
  description: string;
  language: string;
  categoryId: string;
  oneLine: string;
  usageTags: string[];
  techTags: string[];
  stars: number;
  source?: "stars" | "manual";
  starredAt?: string;
}

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-catalog-"));
const store = openCatalog(path.join(directory, "catalog.sqlite"));
const catalog = store.forUser(resolveUserOrThrow(store, 1, "owner").id);

after(async () => {
  store.close();
  await rm(directory, { recursive: true, force: true });
});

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

test("初始分类稳定，新增和改名拒绝空值与重复", () => {
  assert.deepEqual(
    catalog
      .listCategories()
      .slice(0, 3)
      .map((category) => category.name),
    ["AI 与智能工具", "开发与编程", "设计与创作"]
  );
  const category = catalog.addCategory("  阅读 工具  ");
  assert.equal(category.name, "阅读 工具");
  assert.throws(() => catalog.addCategory("阅读 工具"), /已存在/);
  assert.throws(() => catalog.renameCategory(category.id, "  "), /不能为空/);
  assert.equal(
    catalog.renameCategory(category.id, "阅读与收藏").name,
    "阅读与收藏"
  );
});

test("人工可建立两级分类，一级筛选自动包含子分类", () => {
  const child = catalog.addCategory("前端开发", "development");
  assert.equal(child.parentId, "development");
  assert.throws(
    () => catalog.addCategory("组件库", child.id),
    /最多只能有两级/
  );
  saveCollection({
    id: 103,
    owner: "tools",
    name: "frontend",
    description: "frontend helper",
    language: "TypeScript",
    categoryId: child.id,
    oneLine: "帮助开发者快速搭建网页界面",
    usageTags: ["前端开发"],
    techTags: ["TypeScript"],
    stars: 30,
  });
  assert.deepEqual(
    catalog
      .searchCollections({ categoryId: "development", sort: "recent" })
      .map((item) => item.repository.name),
    ["frontend"]
  );
});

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

test("使用中的分类必须迁移后才能停用", () => {
  assert.throws(() => catalog.disableCategory("content"), /迁移目标/);
  catalog.disableCategory("content", "learning");
  assert.equal(
    catalog.listCategories().find((category) => category.id === "content")
      ?.enabled,
    false
  );
  assert.equal(catalog.findByRepositoryId(101)?.category.id, "learning");
});

test("AI 分类建议可以忽略或采纳为用户分类", () => {
  const first = catalog.recordCategorySuggestion("  开发者 教育  ");
  const duplicate = catalog.recordCategorySuggestion("开发者 教育");
  assert.equal(first.id, duplicate.id);
  assert.equal(catalog.listCategorySuggestions().length, 1);
  const adopted = catalog.adoptCategorySuggestion(first.id);
  assert.equal(adopted.name, "开发者 教育");
  assert.equal(catalog.listCategorySuggestions().length, 0);

  const ignored = catalog.recordCategorySuggestion("命令行美化");
  catalog.ignoreCategorySuggestion(ignored.id);
  assert.equal(catalog.listCategorySuggestions().length, 0);
});

test("归档和恢复幂等且默认搜索不包含归档", () => {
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

function saveCollection(input: CollectionInput): void {
  const draft = catalog.createDraft({
    id: input.id,
    owner: input.owner,
    name: input.name,
    fullName: `${input.owner}/${input.name}`,
    canonicalUrl: `https://github.com/${input.owner}/${input.name}`,
    description: input.description,
    topics: [],
    primaryLanguage: input.language,
    license: null,
    stars: input.stars,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  catalog.saveDraftOrganization(draft.id, {
    oneLine: input.oneLine,
    detailedSummary: `${input.oneLine}，并提供清晰的工作流程。`,
    capabilities: ["快速查找", "自动整理"],
    scenarios: ["日常工作", "团队协作"],
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    newCategorySuggestion: null,
  });
  catalog.confirmDraft({
    id: draft.id,
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    source: input.source,
  });
}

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

function resolveUserOrThrow(
  store: CatalogStore,
  githubId: number,
  login: string
): User {
  const resolved = store.resolveUser({
    githubId,
    login,
    name: null,
    avatarUrl: null,
  });
  if (resolved.status !== "ok") throw new Error("测试用户创建失败");
  return resolved.user;
}

test("每个人有各自的分类树和收藏，同一个仓库两个人都能收藏", () => {
  const friend = store.forUser(resolveUserOrThrow(store, 2, "friend").id);
  friend.renameCategory("content", "朋友改过的分类");

  assert.equal(
    catalog.listCategories().find((item) => item.id === "content")?.name,
    "内容与媒体"
  );

  const shared = {
    id: 909,
    owner: "shared",
    name: "repo",
    description: "两个人都收藏",
    language: "Rust",
    categoryId: "development",
    oneLine: "两个人都会收藏的仓库",
    usageTags: ["共同"],
    techTags: ["Rust"],
    stars: 1,
  };
  saveCollection(shared);
  saveCollectionFor(friend, shared);

  assert.equal(catalog.findByRepositoryId(909)?.repository.name, "repo");
  assert.equal(friend.findByRepositoryId(909)?.repository.name, "repo");
  assert.equal(
    friend.listCollections().length,
    1,
    "朋友的收藏库里只有自己收藏的那一条"
  );
});

test("好朋友的收藏只在对方公开时可见，且去掉自己已有的仓库", () => {
  const friendUser = resolveUserOrThrow(store, 3, "sharer");
  const friend = store.forUser(friendUser.id);
  saveCollectionFor(friend, {
    id: 910,
    owner: "sharer",
    name: "only-theirs",
    description: "只有朋友收藏了",
    language: "Go",
    categoryId: "development",
    oneLine: "只有朋友收藏的仓库",
    usageTags: ["独有"],
    techTags: ["Go"],
    stars: 5,
  });
  saveCollectionFor(friend, {
    id: 909,
    owner: "shared",
    name: "repo",
    description: "两个人都收藏",
    language: "Rust",
    categoryId: "development",
    oneLine: "两个人都会收藏的仓库",
    usageTags: ["共同"],
    techTags: ["Rust"],
    stars: 1,
  });

  const me = resolveUserOrThrow(store, 1, "owner");
  const visible = store
    .listSharedCollections(me.id)
    .filter((item) => item.owner.id === friendUser.id);
  assert.deepEqual(
    visible.map((item) => item.collection.repository.name),
    ["only-theirs"],
    "我已经收藏过的仓库不再重复展示"
  );

  const theirs = friend.findByRepositoryId(910);
  assert.ok(theirs);
  assert.equal(
    store.canViewCollection(me.id, theirs.id),
    true,
    "对方公开时能看"
  );
  assert.equal(store.canViewCollection(friendUser.id, theirs.id), true);

  store.setSharesCollections(friendUser.id, false);
  assert.equal(
    store
      .listSharedCollections(me.id)
      .filter((item) => item.owner.id === friendUser.id).length,
    0,
    "关掉公开开关后对方的收藏立刻不可见"
  );
  assert.equal(
    store.canViewCollection(me.id, theirs.id),
    false,
    "关掉公开开关后单条也看不到"
  );
  assert.equal(
    store.canViewCollection(friendUser.id, theirs.id),
    true,
    "自己的总能看"
  );
  assert.equal(
    store.canViewCollection(me.id, 987_654),
    false,
    "不存在的看不到"
  );
});

test("关闭注册后新账号进不来，已注册账号仍可登录", () => {
  store.setRegistrationOpen(false);
  assert.equal(
    store.resolveUser({
      githubId: 999,
      login: "stranger",
      name: null,
      avatarUrl: null,
    }).status,
    "registration_closed"
  );
  assert.equal(
    store.resolveUser({
      githubId: 1,
      login: "owner",
      name: null,
      avatarUrl: null,
    }).status,
    "ok"
  );
  store.setRegistrationOpen(true);
});

const visitor = (githubId: number, login: string) => ({
  githubId,
  login,
  name: null,
  avatarUrl: null,
});

test("指定了站主账号的新站点：别人先到进不来也当不了站主，站主本人进来后注册默认关闭", () => {
  const claimed = openCatalog(path.join(directory, "claimed.sqlite"), {
    ownerLogin: " Site-Owner ",
  });
  assert.equal(
    claimed.resolveUser(visitor(900, "stranger")).status,
    "awaiting_owner"
  );
  assert.equal(claimed.listUsers().length, 0, "被拒的人不留下任何账号");

  // GitHub 账号名不区分大小写
  const owner = claimed.resolveUser(visitor(901, "site-OWNER"));
  assert.equal(owner.status === "ok" && owner.user.isOwner, true);
  assert.equal(claimed.isRegistrationOpen(), false, "注册默认关闭");
  assert.equal(
    claimed.resolveUser(visitor(900, "stranger")).status,
    "registration_closed"
  );

  // 站主手动开放后朋友能进来，但不是站主；重启后开关保持站主改的样子
  claimed.setRegistrationOpen(true);
  claimed.close();
  const reopened = openCatalog(path.join(directory, "claimed.sqlite"), {
    ownerLogin: "Site-Owner",
  });
  const friend = reopened.resolveUser(visitor(902, "friend"));
  assert.equal(friend.status === "ok" && friend.user.isOwner, false);
  assert.equal(reopened.isRegistrationOpen(), true);
  reopened.close();
});

test("没指定站主账号的新站点：谁先登录谁是站主，注册默认开放", () => {
  const open = openCatalog(path.join(directory, "unclaimed.sqlite"));
  const first = open.resolveUser(visitor(910, "whoever"));
  assert.equal(first.status === "ok" && first.user.isOwner, true);
  assert.equal(open.isRegistrationOpen(), true);
  const second = open.resolveUser(visitor(911, "friend"));
  assert.equal(second.status === "ok" && second.user.isOwner, false);
  open.close();
});

test("已经有站主的站点，升级后再指定别的站主账号：站主、注册开关和现有用户都不变", () => {
  for (const closedBefore of [false, true]) {
    const sitePath = path.join(directory, `running-${closedBefore}.sqlite`);
    const before = openCatalog(sitePath);
    const owner = resolveUserOrThrow(before, 920, "veteran");
    resolveUserOrThrow(before, 921, "old-friend");
    // 没碰过开关的老站点库里根本没有这一项，靠读取时的默认值算“开放”
    if (closedBefore) before.setRegistrationOpen(false);
    before.close();

    const after = openCatalog(sitePath, { ownerLogin: "someone-else" });
    assert.deepEqual(
      after
        .listUsers()
        .filter((user) => user.isOwner)
        .map((user) => user.id),
      [owner.id],
      "站主还是原来那位"
    );
    assert.equal(after.isRegistrationOpen(), !closedBefore, "开关保持原样");
    assert.equal(
      after.resolveUser(visitor(921, "old-friend")).status,
      "ok",
      "现有用户照常登录"
    );
    const newcomer = after.resolveUser(visitor(922, "someone-else"));
    if (closedBefore) {
      assert.equal(newcomer.status, "registration_closed");
    } else {
      assert.equal(
        newcomer.status === "ok" && newcomer.user.isOwner,
        false,
        "新配置的账号进来也只是普通用户"
      );
    }
    assert.equal(after.isRegistrationOpen(), !closedBefore);
    after.close();
  }
});

function saveCollectionFor(target: Catalog, input: CollectionInput): void {
  const draft = target.createDraft({
    id: input.id,
    owner: input.owner,
    name: input.name,
    fullName: `${input.owner}/${input.name}`,
    canonicalUrl: `https://github.com/${input.owner}/${input.name}`,
    description: input.description,
    topics: [],
    primaryLanguage: input.language,
    license: null,
    stars: input.stars,
    archived: false,
    updatedAt: "2026-07-20T12:00:00Z",
    readme: null,
  });
  target.saveDraftOrganization(draft.id, {
    oneLine: input.oneLine,
    detailedSummary: `${input.oneLine}，并提供清晰的工作流程。`,
    capabilities: ["快速查找", "自动整理"],
    scenarios: ["日常工作", "团队协作"],
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    newCategorySuggestion: null,
  });
  target.confirmDraft({
    id: draft.id,
    categoryId: input.categoryId,
    usageTags: input.usageTags,
    techTags: input.techTags,
    source: input.source,
    starredAt: input.starredAt,
  });
}

test("单人版数据库升级后原有收藏全部归到站主名下", () => {
  const legacyPath = path.join(directory, "legacy.sqlite");
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      parent_id TEXT REFERENCES categories(id),
      position INTEGER NOT NULL UNIQUE,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
    ) STRICT;
    CREATE TABLE collection_drafts (
      id TEXT PRIMARY KEY,
      repository_json TEXT NOT NULL,
      organization_json TEXT,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE category_suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('pending', 'adopted', 'ignored')),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_repository_id INTEGER NOT NULL UNIQUE,
      repository_json TEXT NOT NULL,
      organization_json TEXT NOT NULL,
      category_id TEXT NOT NULL REFERENCES categories(id),
      status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
      collected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX categories_name_nocase ON categories(name COLLATE NOCASE);
    INSERT INTO app_metadata (key, value) VALUES ('schema_version', '3');
    INSERT INTO categories (id, name, parent_id, position, enabled)
      VALUES ('development', '开发与编程', NULL, 0, 1),
             ('cli', '命令行工具', 'development', 1, 1);
    INSERT INTO category_suggestions (name, normalized_name, status, created_at)
      VALUES ('旧建议', '旧建议', 'pending', '2026-07-01T00:00:00Z');
    INSERT INTO collections (github_repository_id, repository_json, organization_json,
                             category_id, status, collected_at, updated_at)
      VALUES (5001, '{"id":5001,"owner":"old","name":"tool","fullName":"old/tool","canonicalUrl":"https://github.com/old/tool","description":null,"topics":[],"primaryLanguage":"Rust","license":null,"stars":3,"archived":false,"updatedAt":"2026-07-01T00:00:00Z"}',
              '{"oneLine":"升级前就在的收藏","detailedSummary":"升级前就在的收藏。","capabilities":["能力"],"scenarios":["场景"],"categoryId":"cli","usageTags":["旧标签"],"techTags":["Rust"],"newCategorySuggestion":null}',
              'cli', 'active', '2026-07-01T00:00:00Z', '2026-07-01T00:00:00Z');
  `);
  legacy.close();

  // 没指定站主账号时旧数据没法归属，拒绝启动且不动数据
  assert.throws(() => openCatalog(legacyPath), /GITHUB_ALLOWED_LOGIN/);

  const upgraded = openCatalog(legacyPath, { ownerLogin: "owner" });
  const owner = upgraded.listUsers();
  assert.equal(owner.length, 1);
  assert.equal(owner[0]?.isOwner, true);
  assert.equal(owner[0]?.githubId, null, "站主还没绑 GitHub 数字 ID");

  const ownerCatalog = upgraded.forUser(owner[0]?.id ?? "");
  assert.deepEqual(
    ownerCatalog.listCategories().map((category) => category.id),
    ["development", "cli"],
    "分类和层级原样保留"
  );
  const collection = ownerCatalog.findByRepositoryId(5001);
  assert.equal(collection?.repository.fullName, "old/tool");
  assert.equal(collection?.category.id, "cli");
  assert.deepEqual(
    ownerCatalog.listCategorySuggestions().map((item) => item.name),
    ["旧建议"]
  );

  // 站主第一次用 GitHub 登录时认领这条记录，而不是另开一个空间
  const resolved = upgraded.resolveUser({
    githubId: 77,
    login: "owner",
    name: "示例用户",
    avatarUrl: null,
  });
  assert.equal(resolved.status === "ok" && resolved.created, false);
  assert.equal(upgraded.listUsers().length, 1);
  assert.equal(upgraded.listUsers()[0]?.githubId, 77);
  upgraded.close();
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

test("分类说明：每个分类可以写几句说明告诉 AI 什么样的项目放这里，最多 200 字，各人互不影响", () => {
  const writer = store.forUser(resolveUserOrThrow(store, 13, "note-writer").id);
  const other = store.forUser(resolveUserOrThrow(store, 14, "note-other").id);
  const skills = writer
    .listCategories()
    .find((category) => category.id === "skills");
  assert.equal(skills?.note, "", "默认没有说明");

  const saved = writer.setCategoryNote(
    "skills",
    "  凡是给 AI 助手用的技能包，不管什么领域，一律放这里。  "
  );
  assert.equal(
    saved.note,
    "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。"
  );
  assert.equal(
    writer.listCategories().find((category) => category.id === "skills")?.note,
    "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。"
  );
  assert.equal(
    other.listCategories().find((category) => category.id === "skills")?.note,
    "",
    "别人的同名分类不受影响"
  );
  assert.throws(
    () => writer.setCategoryNote("skills", "长".repeat(201)),
    /分类说明最多 200 字/u
  );
  assert.equal(
    writer.setCategoryNote("skills", "   ").note,
    "",
    "清空就是没有说明"
  );
  assert.throws(() => writer.setCategoryNote("no-such", "说明"), /分类不存在/u);
});

test("删除分类会把里面的收藏挪到「其他」，兜底分类本身删不掉", () => {
  const owner = store.forUser(resolveUserOrThrow(store, 9, "mover").id);
  const empty = owner.addCategory("空分类");
  owner.deleteCategory(empty.id);
  assert.equal(
    owner.listCategories().some((item) => item.id === empty.id),
    false,
    "空分类直接删掉"
  );

  const parent = owner.addCategory("有子分类的");
  owner.addCategory("子分类", parent.id);
  assert.throws(
    () => owner.deleteCategory(parent.id),
    /还有子分类/,
    "有子分类时拒绝删除并说明原因"
  );

  saveCollectionFor(owner, {
    id: 8001,
    owner: "m",
    name: "movable",
    description: "可移动",
    language: "Go",
    categoryId: "development",
    oneLine: "用来验证换分类",
    usageTags: ["测试"],
    techTags: ["Go"],
    stars: 1,
  });
  const collectionId = owner.findByRepositoryId(8001)?.id ?? 0;

  owner.deleteCategory("development");
  assert.equal(
    owner.listCategories().some((item) => item.id === "development"),
    false,
    "分类删掉了"
  );
  assert.equal(
    owner.getCollection(collectionId)?.category.id,
    "other",
    "里面的收藏挪到了「其他」，一条都没丢"
  );

  assert.throws(
    () => owner.deleteCategory("other"),
    /不能删除/,
    "兜底分类本身不能删，否则下次删分类就没地方放了"
  );

  const moved = owner.setCollectionCategory(collectionId, "design");
  assert.equal(moved.category.id, "design");
  assert.throws(
    () => owner.setCollectionCategory(collectionId, "不存在的分类"),
    /目标分类不存在/
  );

  owner.disableCategory("other");
  const doomed = owner.addCategory("没处安放");
  saveCollectionFor(owner, {
    id: 8002,
    owner: "m",
    name: "stuck",
    description: "无处安放",
    language: "Go",
    categoryId: doomed.id,
    oneLine: "验证兜底分类停用时的提示",
    usageTags: ["测试"],
    techTags: ["Go"],
    stars: 1,
  });
  assert.throws(
    () => owner.deleteCategory(doomed.id),
    /「其他」分类已停用.*请先在设置页重新启用它/,
    "兜底分类被停用时说清楚为什么删不了"
  );
});

test("停用的普通分类和兜底分类可以重新启用，且遵守父子约束、幂等性与多用户隔离", () => {
  const store = openCatalog(path.join(directory, "enable-category.sqlite"));
  try {
    const alice = store.forUser(resolveUserOrThrow(store, 401, "alice").id);
    const bob = store.forUser(resolveUserOrThrow(store, 402, "bob").id);

    // 1. 普通一级分类停用后再重新启用，重复启用幂等
    const custom = alice.addCategory("临时分类");
    alice.disableCategory(custom.id);
    assert.equal(
      alice.listCategories().find((item) => item.id === custom.id)?.enabled,
      false
    );
    const reenabled = alice.enableCategory(custom.id);
    assert.equal(reenabled.enabled, true);
    assert.equal(
      alice.listCategories().find((item) => item.id === custom.id)?.enabled,
      true
    );
    assert.equal(
      alice.enableCategory(custom.id).enabled,
      true,
      "已启用分类重复启用应保持安全幂等"
    );

    // 2. 兜底分类「其他」停用后删除其他分类报错，重新启用后恢复正常
    alice.disableCategory("other");
    const toDelete = alice.addCategory("待迁移分类");
    saveCollectionFor(alice, {
      id: 9001,
      owner: "m",
      name: "recover-other",
      description: "验证重新启用兜底分类后的迁移",
      language: "TypeScript",
      categoryId: toDelete.id,
      oneLine: "验证重新启用兜底分类",
      usageTags: ["测试"],
      techTags: ["TypeScript"],
      stars: 5,
    });
    const collectionId = alice.findByRepositoryId(9001)?.id ?? 0;
    assert.ok(collectionId > 0);
    assert.throws(
      () => alice.deleteCategory(toDelete.id),
      /「其他」分类已停用.*请先在设置页重新启用它/
    );
    const otherRestored = alice.enableCategory("other");
    assert.equal(otherRestored.id, "other");
    assert.equal(otherRestored.enabled, true);
    alice.deleteCategory(toDelete.id);
    assert.equal(
      alice.getCollection(collectionId)?.category.id,
      "other",
      "重新启用「其他」后删除分类可正常将收藏迁移到「其他」"
    );

    // 3. 父子层级约束：父分类停用时禁止直接启用子分类，先启用父分类再启用子分类成功
    const parent = alice.addCategory("父分类");
    const child = alice.addCategory("子分类", parent.id);
    alice.disableCategory(child.id);
    alice.disableCategory(parent.id);
    assert.throws(
      () => alice.enableCategory(child.id),
      /请先启用父分类/,
      "父分类停用时不得启用子分类"
    );
    assert.equal(
      alice.listCategories().find((item) => item.id === child.id)?.enabled,
      false
    );
    alice.enableCategory(parent.id);
    const enabledChild = alice.enableCategory(child.id);
    assert.equal(enabledChild.enabled, true);

    // 4. 多用户隔离与无效 ID
    const bobPrivate = bob.addCategory("仅乙可见");
    bob.disableCategory(bobPrivate.id);
    assert.throws(
      () => alice.enableCategory(bobPrivate.id),
      /分类不存在/,
      "不能启用其他用户的分类"
    );
    assert.equal(
      bob.listCategories().find((item) => item.id === bobPrivate.id)?.enabled,
      false,
      "跨用户调用不得改变他人分类状态"
    );
    bob.disableCategory("other");
    alice.enableCategory("other");
    assert.equal(
      bob.listCategories().find((item) => item.id === "other")?.enabled,
      false,
      "同名默认分类按用户隔离，互不影响"
    );
    assert.throws(
      () => alice.enableCategory("no-such-category"),
      /分类不存在/,
      "不存在的分类 ID 应明确报错"
    );
  } finally {
    store.close();
  }
});

test("默认分类自带颜色和图标，新建分类没指定时自动配一个用得最少的颜色", async () => {
  const fresh = openCatalog(path.join(directory, "appearance.sqlite"));
  const mine = fresh.forUser(resolveUserOrThrow(fresh, 301, "colorful").id);
  const byId = Object.fromEntries(
    mine.listCategories().map((category) => [category.id, category])
  );
  assert.equal(byId["ai-tools"]?.color, "violet");
  assert.equal(byId["ai-tools"]?.icon, "sparkles");
  assert.equal(byId["development"]?.color, "blue");
  assert.equal(byId["other"]?.color, "gray");
  assert.equal(byId["other"]?.icon, "folder");
  assert.equal(
    new Set(mine.listCategories().map((category) => category.color)).size,
    mine.listCategories().length,
    "默认分类之间颜色不重复"
  );

  const added = mine.addCategory("播客");
  assert.ok(categoryColors.includes(added.color), "自动配的颜色来自色板");
  assert.equal(added.icon, "folder");

  const chosen = mine.addCategory("游戏", undefined, {
    color: "pink",
    icon: "play",
  });
  assert.equal(chosen.color, "pink");
  assert.equal(chosen.icon, "play");

  const iconOnly = mine.addCategory("音乐", undefined, { icon: "music" });
  assert.ok(categoryColors.includes(iconOnly.color), "只选图标时颜色自动配");
  assert.equal(iconOnly.icon, "music");
  const colorOnly = mine.addCategory("图片", undefined, { color: "red" });
  assert.equal(colorOnly.color, "red");
  assert.equal(colorOnly.icon, "folder", "只选颜色时图标用文件夹");

  const suggestion = mine.recordCategorySuggestion("游戏引擎");
  const adopted = mine.adoptCategorySuggestion(suggestion.id);
  assert.ok(categoryColors.includes(adopted.color), "采纳 AI 建议也自动配色");
  assert.equal(adopted.icon, "folder");
  fresh.close();
});

test("分类颜色图标可以修改，只能选色板和图标集里的，各人互不影响", () => {
  const fresh = openCatalog(path.join(directory, "appearance-edit.sqlite"));
  const alice = fresh.forUser(resolveUserOrThrow(fresh, 311, "alice").id);
  const bob = fresh.forUser(resolveUserOrThrow(fresh, 312, "bob").id);

  const changed = alice.setCategoryAppearance("ai-tools", {
    color: "teal",
    icon: "globe",
  });
  assert.deepEqual([changed.color, changed.icon], ["teal", "globe"]);
  const aliceAi = alice.listCategories().find((c) => c.id === "ai-tools");
  assert.deepEqual([aliceAi?.color, aliceAi?.icon], ["teal", "globe"]);
  const bobAi = bob.listCategories().find((c) => c.id === "ai-tools");
  assert.deepEqual([bobAi?.color, bobAi?.icon], ["violet", "sparkles"]);

  assert.throws(
    () =>
      alice.setCategoryAppearance("ai-tools", {
        color: "#ff0000" as never,
        icon: "globe",
      }),
    /颜色不在色板里/
  );
  assert.throws(
    () =>
      alice.setCategoryAppearance("ai-tools", {
        color: "teal",
        icon: "rocket" as never,
      }),
    /图标不在图标集里/
  );
  assert.throws(
    () =>
      alice.setCategoryAppearance("no-such", { color: "teal", icon: "globe" }),
    /分类不存在/
  );
  fresh.close();
});

test("老数据库升级后，分类按编号或名字配上默认颜色图标，其余自动配色", () => {
  const upgradePath = path.join(directory, "before-appearance.sqlite");
  const before = openCatalog(upgradePath);
  const veteran = before.forUser(resolveUserOrThrow(before, 321, "veteran").id);
  // 老站主当年没有 SKILL / 提示词 这两个默认分类，是自己建的（编号是随机码）
  veteran.deleteCategory("skills");
  veteran.deleteCategory("prompts");
  const skill = veteran.addCategory("SKILL");
  const prompts = veteran.addCategory("提示词");
  const podcast = veteran.addCategory("播客");
  before.close();

  // 退回到没有颜色图标的 v5 结构
  const raw = new DatabaseSync(upgradePath);
  raw.exec(`
    ALTER TABLE categories DROP COLUMN color;
    ALTER TABLE categories DROP COLUMN icon;
    ALTER TABLE categories DROP COLUMN note;
    UPDATE app_metadata SET value = '5' WHERE key = 'schema_version';
  `);
  raw.close();

  const after = openCatalog(upgradePath);
  const user = after.listUsers().find((u) => u.login === "veteran");
  const byId = Object.fromEntries(
    after
      .forUser(user?.id ?? "")
      .listCategories()
      .map((category) => [category.id, category])
  );
  assert.deepEqual(
    [byId["ai-tools"]?.color, byId["ai-tools"]?.icon],
    ["violet", "sparkles"],
    "默认分类按编号配"
  );
  assert.deepEqual(
    [byId[skill.id]?.color, byId[skill.id]?.icon],
    ["indigo", "puzzle"],
    "自建的 SKILL 按名字配"
  );
  assert.deepEqual(
    [byId[prompts.id]?.color, byId[prompts.id]?.icon],
    ["teal", "chat"],
    "自建的提示词按名字配"
  );
  assert.ok(categoryColors.includes(byId[podcast.id]?.color ?? ("" as never)));
  assert.equal(byId[podcast.id]?.icon, "folder", "其余自建分类自动配色");
  assert.equal(byId[skill.id]?.note, "", "老分类补上空的分类说明");

  const check = new DatabaseSync(upgradePath, { readOnly: true });
  assert.equal(
    check
      .prepare("SELECT value FROM app_metadata WHERE key = 'schema_version'")
      .get()?.value,
    "8"
  );
  check.close();
  after.close();
});

const starredInput = (
  id: number,
  name: string,
  extra: Partial<CollectionInput> = {}
): CollectionInput => ({
  id,
  owner: "stargazer",
  name,
  description: `${name} 的 GitHub 简介`,
  language: "Go",
  categoryId: "development",
  oneLine: `${name} 的中文用途`,
  usageTags: ["点星测试"],
  techTags: ["Go"],
  stars: id,
  ...extra,
});

test("点星时间：同步带来的照存，贴链接收藏的为空；按点星时间排时没有的用收藏时间顶上", async () => {
  const mine = store.forUser(resolveUserOrThrow(store, 9101, "stargazer").id);
  saveCollectionFor(
    mine,
    starredInput(9101, "starred-2023", {
      source: "stars",
      starredAt: "2023-05-01T08:00:00.000Z",
    })
  );
  saveCollectionFor(
    mine,
    starredInput(9102, "starred-2021", {
      source: "stars",
      starredAt: "2021-01-01T00:00:00.000Z",
    })
  );
  // 贴链接收藏的：没有点星时间，收藏时间是现在，所以排在最前
  saveCollectionFor(mine, starredInput(9103, "pasted-today"));
  const byId = (id: number) => mine.findByRepositoryId(id);
  assert.equal(byId(9101)?.starredAt, "2023-05-01T08:00:00.000Z");
  assert.equal(byId(9102)?.starredAt, "2021-01-01T00:00:00.000Z");
  assert.equal(byId(9103)?.starredAt, null);
  assert.equal(byId(9103)?.source, "manual");

  assert.deepEqual(
    mine
      .searchCollections({ sort: "starred" })
      .map((item) => item.repository.name),
    ["pasted-today", "starred-2023", "starred-2021"]
  );

  // 同一个仓库再收一次（比如归档后重新整理入库）没带点星时间，不能把原来的冲掉
  saveCollectionFor(mine, starredInput(9101, "starred-2023"));
  assert.equal(byId(9101)?.starredAt, "2023-05-01T08:00:00.000Z");
});

test("老库升级后补点星时间：只改点星时间，别的一字不动；归档的照样补，取消星标归档后保留；补过就不再要补", () => {
  const upgradePath = path.join(directory, "before-starred-at.sqlite");
  const before = openCatalog(upgradePath);
  const veteran = before.forUser(
    resolveUserOrThrow(before, 9201, "veteran").id
  );
  saveCollectionFor(
    veteran,
    starredInput(9201, "old-star", { source: "stars" })
  );
  saveCollectionFor(
    veteran,
    starredInput(9202, "old-star-archived", { source: "stars" })
  );
  saveCollectionFor(
    veteran,
    starredInput(9203, "old-star-unstarred", { source: "stars" })
  );
  // 手动收藏的，后来也在 GitHub 上点了星
  saveCollectionFor(veteran, starredInput(9204, "pasted-and-starred"));
  // 手动收藏、从没点过星
  saveCollectionFor(veteran, starredInput(9205, "pasted-only"));
  veteran.setCollectionStatus(
    veteran.findByRepositoryId(9202)?.id ?? 0,
    "archived"
  );
  before.close();

  // 退回到没有点星时间的 v6 结构
  const raw = new DatabaseSync(upgradePath);
  raw.exec(`
    ALTER TABLE collections DROP COLUMN starred_at;
    UPDATE app_metadata SET value = '6' WHERE key = 'schema_version';
  `);
  raw.close();

  const upgraded = openCatalog(upgradePath);
  const user = upgraded.listUsers().find((u) => u.login === "veteran");
  const mine = upgraded.forUser(user?.id ?? "");
  const snapshot = mine.exportData();
  assert.ok(
    snapshot.collections.every((item) => item.starredAt === null),
    "刚升级时老收藏都还没有点星时间"
  );
  assert.equal(mine.needsStarredTimes(), true);

  const githubStars = [
    { id: 9201, starredAt: "2024-12-03T10:00:00.000Z" },
    { id: 9202, starredAt: "2022-06-30T23:59:59.000Z" },
    { id: 9204, starredAt: "2025-02-14T00:00:00.000Z" },
    // 星标列表里有、但还没收进来的，不会凭空多出一条收藏
    { id: 9299, starredAt: "2025-03-01T00:00:00.000Z" },
  ];
  assert.equal(mine.recordStarredTimes(githubStars), 3);
  assert.equal(mine.needsStarredTimes(), false, "补过一次就不再要补");

  const filled = mine.exportData();
  const starredAtOf = (id: number) =>
    filled.collections.find((item) => item.repository.id === id)?.starredAt;
  assert.equal(starredAtOf(9201), "2024-12-03T10:00:00.000Z");
  assert.equal(starredAtOf(9202), "2022-06-30T23:59:59.000Z", "归档的也补");
  assert.equal(starredAtOf(9204), "2025-02-14T00:00:00.000Z");
  assert.equal(starredAtOf(9203), null, "不在星标列表里的留空");
  assert.equal(starredAtOf(9205), null);
  assert.equal(starredAtOf(9299), undefined);
  // 除了点星时间，导出里的每一项都和升级前一样
  const withoutStarredAt = (data: typeof snapshot) =>
    data.collections.map(({ starredAt: _ignored, ...rest }) => rest);
  assert.deepEqual(withoutStarredAt(filled), withoutStarredAt(snapshot));
  assert.deepEqual(filled.categories, snapshot.categories);
  assert.deepEqual(filled.categorySuggestions, snapshot.categorySuggestions);

  // 同样的列表再写一次什么都不改
  assert.equal(mine.recordStarredTimes(githubStars), 0);

  // 之后在 GitHub 上取消了 9201 的星标：同步时被归档，点星时间留着
  mine.archiveUnstarred([9202]);
  const archived = mine.findByRepositoryId(9201);
  assert.equal(archived?.status, "archived");
  assert.equal(archived?.starredAt, "2024-12-03T10:00:00.000Z");
  upgraded.close();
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
