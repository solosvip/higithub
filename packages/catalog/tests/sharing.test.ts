import assert from "node:assert/strict";
import { test } from "node:test";

import {
  catalog,
  resolveUserOrThrow,
  saveCollectionFor,
  starredInput,
  store,
} from "./fixtures.ts";

const me = resolveUserOrThrow(store, 1, "owner");

/** 一位公开了收藏的朋友，收藏好给定的几个；返回他的库和按仓库编号找收藏编号 */
function friendWith(
  githubId: number,
  inputs: Array<Parameters<typeof saveCollectionFor>[1]>
) {
  const user = resolveUserOrThrow(store, githubId, `friend-${githubId}`);
  store.setSharesCollections(user.id, true);
  const theirs = store.forUser(user.id);
  for (const input of inputs) saveCollectionFor(theirs, input);
  return {
    user,
    theirs,
    idOf: (repositoryId: number) => {
      const found = theirs.findByRepositoryId(repositoryId);
      assert.ok(found);
      return found.id;
    },
  };
}

test("我也收藏：整理结果原样照搬，记成手动收藏、没有点星时间", () => {
  const { theirs, idOf } = friendWith(601, [
    starredInput(60_101, "copied-tool", {
      usageTags: ["开发工具"],
      source: "stars",
      starredAt: "2025-01-02T03:04:05Z",
    }),
  ]);
  theirs.reorganizeCollection(idOf(60_101), {
    oneLine: "把表格变成图",
    detailedSummary: "读一份表格，画成几种图。",
    capabilities: ["读表格", "画图"],
    scenarios: ["写周报"],
    categoryId: "development",
    usageTags: ["开发工具"],
    techTags: ["Go", "SVG"],
    newCategorySuggestion: "图表工具",
    usage: { forms: ["命令行"], selfHost: false, needsKey: true },
    aliases: ["表格画图的", "做图表的"],
  });
  // 朋友手改过一句话：内容照搬，「手改过」的记号不跟过来
  theirs.setCollectionDetails(idOf(60_101), {
    oneLine: "把表格变成好看的图",
    usageTags: ["开发工具"],
    techTags: ["Go", "SVG"],
  });

  const result = store.collectShared(me.id, idOf(60_101));
  assert.equal(result?.placed, "matched");
  const mine = catalog.findByRepositoryId(60_101);
  assert.ok(mine);
  assert.equal(mine.id, result.collection.id);
  const { handEdited, ...copied } = mine.organization;
  assert.equal(handEdited, undefined, "不是我改的");
  const { handEdited: _theirEdits, ...original } = theirs.getCollection(
    idOf(60_101)
  )!.organization;
  assert.deepEqual(copied, { ...original, newCategorySuggestion: null });
  assert.equal(mine.source, "manual");
  assert.equal(mine.starredAt, null);
  assert.equal(mine.status, "active");
  assert.deepEqual(
    catalog.listCategorySuggestions(),
    [],
    "AI 给朋友提的新分类建议不塞给我"
  );
});

test("我也收藏：同名分类放同名的，子分类没有就放上一级，都没有放「其他」；「其他」停用时说清楚", () => {
  const { theirs, idOf } = friendWith(602, []);
  const games = theirs.addCategory("Games");
  const board = theirs.addCategory("桌游", "design");
  const odd = theirs.addCategory("只有他有");
  for (const [id, categoryId] of [
    [60_201, games.id],
    [60_202, board.id],
    [60_203, odd.id],
    [60_204, odd.id],
  ] as const)
    saveCollectionFor(
      theirs,
      starredInput(id, `placed-${id}`, {
        categoryId,
        usageTags: ["开发工具"],
      })
    );
  const myGames = catalog.addCategory("games", "development");

  const same = store.collectShared(me.id, idOf(60_201));
  assert.equal(same?.collection.category.id, myGames.id, "不分大小写");
  assert.equal(same?.placed, "matched");

  const above = store.collectShared(me.id, idOf(60_202));
  assert.equal(above?.collection.category.id, "design");
  assert.equal(above?.placed, "matched");

  const other = store.collectShared(me.id, idOf(60_203));
  assert.ok(other && other.placed === "other");
  assert.equal(other.collection.category.id, "other");
  assert.equal(other.theirCategory, "只有他有", "好告诉我缺的是哪个分类");

  catalog.setCollectionCategory(other.collection.id, "development");
  catalog.disableCategory("other");
  assert.throws(
    () => store.collectShared(me.id, idOf(60_204)),
    /「其他」又停用了/u
  );
  assert.equal(catalog.findByRepositoryId(60_204), null, "没收进来半条");
  catalog.enableCategory("other");
});

test("我也收藏：用途标签只留自己表里有的，不往我的表里加，也不进待收", () => {
  const { idOf } = friendWith(603, [
    starredInput(60_301, "tagged-tool", {
      usageTags: ["ai编程", "他自己加的标签"],
      techTags: ["Zig"],
    }),
  ]);
  const before = catalog.listUsageTags().map((tag) => tag.name);

  const result = store.collectShared(me.id, idOf(60_301));
  assert.deepEqual(
    result?.collection.organization.usageTags,
    ["AI 编程"],
    "换成我表里的写法"
  );
  assert.deepEqual(result?.collection.organization.techTags, ["Zig"]);
  assert.deepEqual(
    catalog.listUsageTags().map((tag) => tag.name),
    before
  );
  assert.deepEqual(catalog.listPendingTags(), []);
});

test("收下以后是两份：他改他的、我改我的，互不影响", () => {
  const { theirs, idOf } = friendWith(604, [
    starredInput(60_401, "split-tool", { usageTags: ["开发工具"] }),
  ]);
  const collected = store.collectShared(me.id, idOf(60_401));
  assert.ok(collected);
  const edit = (oneLine: string) => ({
    oneLine,
    usageTags: ["开发工具"],
    techTags: ["Go"],
  });
  const oneLines = () => [
    catalog.getCollection(collected.collection.id)?.organization.oneLine,
    theirs.getCollection(idOf(60_401))?.organization.oneLine,
  ];

  theirs.setCollectionDetails(idOf(60_401), edit("他改的"));
  theirs.setCollectionCategory(idOf(60_401), "security");
  assert.deepEqual(oneLines(), ["split-tool 的中文用途", "他改的"]);
  catalog.setCollectionDetails(collected.collection.id, edit("我改的"));
  assert.deepEqual(oneLines(), ["我改的", "他改的"]);
  assert.equal(
    catalog.getCollection(collected.collection.id)?.category.id,
    "development"
  );
  theirs.setCollectionStatus(idOf(60_401), "archived");
  assert.equal(
    catalog.getCollection(collected.collection.id)?.status,
    "active"
  );
});

test("我也收藏：早就有的不再收一份；朋友归档了、不公开了就收不了", () => {
  const { user, theirs, idOf } = friendWith(605, [
    starredInput(60_501, "twice-tool"),
    starredInput(60_502, "hidden-tool"),
  ]);
  const first = store.collectShared(me.id, idOf(60_501));
  assert.ok(first);
  catalog.setCollectionStatus(first.collection.id, "archived");
  const again = store.collectShared(me.id, idOf(60_501));
  assert.equal(again?.placed, "already");
  assert.equal(
    again?.collection.status,
    "archived",
    "我归档的不会因此自己跑回墙上"
  );

  theirs.setCollectionStatus(idOf(60_502), "archived");
  assert.equal(store.collectShared(me.id, idOf(60_502)), null);
  theirs.setCollectionStatus(idOf(60_502), "active");
  store.setSharesCollections(user.id, false);
  assert.equal(store.collectShared(me.id, idOf(60_502)), null);
  assert.equal(catalog.findByRepositoryId(60_502), null);
});
