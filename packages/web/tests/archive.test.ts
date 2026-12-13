import assert from "node:assert/strict";
import { test } from "node:test";

import { fake, serverUrl } from "./fake-site.ts";
import {
  collectionIdOf,
  ensureMainCollection,
  exportedCollections,
  homeData,
  homeItem,
  login,
  loginAs,
  seedCollections,
  settingsOf,
  settingsPost,
  withCatalogOf,
} from "./visitor.ts";

test("收藏可以归档并从独立列表恢复", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const collectionId = (await homeItem(sessionCookie, "openai-node"))?.id;
  assert.ok(collectionId);

  const archived = await fetch(
    serverUrl(`/collections/${collectionId}/archive`),
    {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    }
  );
  assert.equal(archived.status, 303);

  const afterArchive = await homeData(sessionCookie);
  assert.equal(
    afterArchive.items.some((item) => item.id === collectionId),
    false,
    "归档的不上墙"
  );
  assert.ok(afterArchive.archivedCount >= 1, "头像菜单里写着归档了几个");

  const oldArchivePage = await fetch(serverUrl("/archive"), {
    headers: { cookie: sessionCookie },
    redirect: "manual",
  });
  assert.equal(oldArchivePage.status, 302, "原来的归档页地址带到设置页");
  assert.equal(oldArchivePage.headers.get("location"), "/settings#/archive");
  assert.ok(
    (await settingsOf(sessionCookie)).archived.some(
      (item: { id: number; name: string }) =>
        item.id === collectionId && item.name === "openai-node"
    ),
    "设置页的已归档里有它"
  );

  const restored = await fetch(
    serverUrl(`/collections/${collectionId}/restore`),
    {
      method: "POST",
      headers: { cookie: sessionCookie },
      redirect: "manual",
    }
  );
  assert.equal(restored.status, 303);

  assert.ok(
    (await homeData(sessionCookie)).items.some(
      (item) => item.id === collectionId
    )
  );
});

test("删掉归档的收藏：只能删已归档、在 GitHub 上已经不是星标的；删了什么都不留", async () => {
  const cookie = await loginAs("archive-delete-user", 326);
  seedCollections("archive-delete-user", "delete-me", 2);
  const keepActive = Number(await collectionIdOf(cookie, "delete-me-2"));
  const id = Number(await collectionIdOf(cookie, "delete-me-1"));
  const repositoryId = withCatalogOf(
    "archive-delete-user",
    (catalog) => catalog.getCollection(id)?.repository.id
  );
  assert.ok(repositoryId);
  const remove = (collectionId: number) =>
    settingsPost(cookie, `/collections/${collectionId}/delete`);

  const active = await remove(keepActive);
  assert.equal(active.status, 404, "在用的不能删，要先归档");
  assert.ok(await homeItem(cookie, "delete-me-2"));

  await fetch(serverUrl(`/collections/${id}/archive`), {
    method: "POST",
    headers: { cookie },
    redirect: "manual",
  });
  fake.extraStarredRepositories = [
    {
      id: repositoryId,
      fullName: "example/delete-me-1",
      canonicalUrl: "https://github.com/example/delete-me-1",
    },
  ];
  try {
    const starred = await fetch(serverUrl("/settings/archive/starred"), {
      headers: { cookie },
    });
    assert.deepEqual(
      await starred.json(),
      { starred: [id] },
      "已归档里还是星标的标出来"
    );
    const refused = await remove(id);
    assert.equal(refused.status, 409);
    assert.match(
      refused.body.error,
      /delete-me-1 在 GitHub 上还是星标/u,
      "还是星标的不让删（删了下次同步又会带回来）"
    );
  } finally {
    fake.extraStarredRepositories = [];
  }

  const otherCookie = await loginAs("archive-delete-peer", 327);
  assert.equal(
    (await settingsPost(otherCookie, `/collections/${id}/delete`)).status,
    404,
    "删不到别人的"
  );

  const deleted = await remove(id);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deleted, "delete-me-1");
  assert.equal(
    deleted.body.settings.archived.some(
      (item: { id: number }) => item.id === id
    ),
    false,
    "已归档里没有了"
  );
  assert.equal(
    (await exportedCollections(cookie)).some(
      (item) => item.repository.name === "delete-me-1"
    ),
    false,
    "导出里也没有了"
  );
  assert.equal((await remove(id)).status, 404, "删过的再删说找不到");
});
