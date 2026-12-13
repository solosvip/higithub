import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { openCatalog } from "../index.ts";
import {
  directory,
  resolveUserOrThrow,
  saveCollectionFor,
  starredInput,
  store,
} from "./fixtures.ts";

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
