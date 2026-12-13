import assert from "node:assert/strict";
import { test } from "node:test";

import { coverPrompt, openCovers } from "../../covers/index.ts";
import {
  saveImageConfiguration,
  storedCoverSources,
  waitForCoverTask,
  waitForCoversIdle,
} from "./cover-steps.ts";
import {
  databasePath,
  fake,
  imageGenerations,
  serverUrl,
} from "./fake-site.ts";
import {
  collectRepository,
  collectionIdOf,
  collectionState,
  login,
  loginAs,
  seedCollections,
} from "./visitor.ts";

test("没配生图接口时，预览栏「⋯」里告诉他重新生成封面要先去哪里填，硬点也不画", async () => {
  const friendCookie = await loginAs("cover-ai-friend", 192);
  await collectRepository(
    friendCookie,
    "https://github.com/example/no-cover-friend-later"
  );
  const id = Number(
    await collectionIdOf(friendCookie, "no-cover-friend-later")
  );
  assert.equal((await waitForCoverTask(id)).status, "no_cover");
  // 预览栏「⋯」看到不能让 AI 画，就把「重新生成」换成去数据设置填生图接口的链接
  assert.equal(
    (await collectionState(friendCookie, id)).cover.canGenerate,
    false
  );
  const refused = await fetch(
    serverUrl(`/collections/${id}/cover/regenerate`),
    {
      method: "POST",
      headers: { cookie: friendCookie, "x-hotgithub-json": "1" },
    }
  );
  assert.equal(refused.status, 409);
  assert.match(
    ((await refused.json()) as { error: string }).error,
    /还没配置生图接口/u
  );
});

test("重新生成封面：作者的封面难看时点一下，AI 画一张盖过它；还能换回原来的封面", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  await collectRepository(cookie, "https://github.com/example/own-cover-regen");
  const id = Number(await collectionIdOf(cookie, "own-cover-regen"));
  assert.equal((await waitForCoverTask(id)).status, "saved");
  assert.deepEqual(storedCoverSources(id), ["project"], "先用作者的封面");

  // 预览栏「⋯」按这份情况给按钮：能让 AI 画就给「重新生成」，AI 画的盖住了原来的才给「换回」
  const state = () => collectionState(cookie, id);
  const initial = await state();
  assert.equal(initial.cover.canGenerate, true);
  assert.deepEqual(initial.cover.sources, ["project"]);

  await waitForCoversIdle();
  let release = (): void => undefined;
  fake.imageGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const regenerated = await fetch(
      serverUrl(`/collections/${id}/cover/regenerate`),
      { method: "POST", headers: { cookie, "x-hotgithub-json": "1" } }
    );
    assert.equal(regenerated.status, 200);
    const drawing = (await regenerated.json()) as {
      cover: { task: { status: string; regenerate: boolean } | null };
    };
    assert.ok(
      ["waiting", "processing"].includes(drawing.cover.task?.status ?? ""),
      "画的时候「⋯」里不给再点，预览栏隔一会儿来问画好没有"
    );
    assert.equal(drawing.cover.task?.regenerate, true);
  } finally {
    release();
    fake.imageGate = null;
  }
  assert.equal((await waitForCoverTask(id)).status, "saved");
  assert.deepEqual(storedCoverSources(id), ["ai", "project"]);
  const covers = openCovers(databasePath);
  const shown = covers.current([id]).get(id);
  covers.close();
  assert.equal(shown?.source, "ai", "AI 画的盖过作者的");
  const after = await state();
  assert.equal(after.item.cover, `/covers/${id}?v=${shown?.version}`);
  assert.deepEqual(after.cover.sources, ["ai", "project"], "可以换回原来的");

  const restored = await fetch(
    serverUrl(`/collections/${id}/cover/use-original`),
    { method: "POST", headers: { cookie }, redirect: "manual" }
  );
  assert.equal(restored.status, 303);
  assert.equal(restored.headers.get("location"), `/?open=${id}`);
  assert.deepEqual(storedCoverSources(id), ["project"]);
  assert.deepEqual((await state()).cover.sources, ["project"]);
});

test("AI 画封面偶发失败自动重试；鉴权这类失败不重试，预览栏显示原因", async () => {
  const cookie = await login();
  await collectRepository(cookie, "https://github.com/example/no-cover-retry");
  const id = Number(await collectionIdOf(cookie, "no-cover-retry"));
  await waitForCoverTask(id);

  const regenerate = async () => {
    await fetch(serverUrl(`/collections/${id}/cover/regenerate`), {
      method: "POST",
      headers: { cookie },
      redirect: "manual",
    });
    return waitForCoverTask(id);
  };
  await saveImageConfiguration(cookie, "flaky-model");
  const before = imageGenerations.length;
  assert.equal((await regenerate()).status, "saved", "第一次 502，重试成功");
  const flaky = imageGenerations
    .slice(before)
    .filter(
      (item) =>
        item.configuration.model === "flaky-model" &&
        item.prompt.includes("项目名称：no-cover-retry")
    );
  assert.equal(flaky.length, 2);

  await saveImageConfiguration(cookie, "always-flaky-model");
  const beforeAlwaysFlaky = imageGenerations.length;
  assert.equal((await regenerate()).status, "failed");
  assert.equal(
    imageGenerations
      .slice(beforeAlwaysFlaky)
      .filter((item) => item.prompt.includes("项目名称：no-cover-retry"))
      .length,
    4,
    "偶发失败最多重试 3 次，一共试 4 次"
  );

  await saveImageConfiguration(cookie, "broken-model");
  const beforeBroken = imageGenerations.length;
  const failed = await regenerate();
  assert.equal(failed.status, "failed");
  assert.equal(
    imageGenerations
      .slice(beforeBroken)
      .filter((item) => item.prompt.includes("项目名称：no-cover-retry"))
      .length,
    1,
    "鉴权失败只试一次"
  );
  // 预览栏拿到原因，写成「封面没生成成功：……」
  const task = (await collectionState(cookie, id)).cover.task;
  assert.deepEqual(
    [task?.status, task?.errorMessage],
    ["failed", "生图接口报错（HTTP 401）：令牌无效，请检查 API Key"]
  );
  await saveImageConfiguration(cookie, "test-image-model");
});

test("同时画的封面不超过设置里的数量", { timeout: 10_000 }, async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model", "2");
  const names = seedCollections("owner", "parallel-cover", 4);
  const ids = await Promise.all(
    names.map(async (name) => Number(await collectionIdOf(cookie, name)))
  );
  let release = (): void => undefined;
  fake.imageGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  fake.imageMaxActive = fake.imageActive;
  try {
    for (const id of ids) {
      await fetch(serverUrl(`/collections/${id}/cover/regenerate`), {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
    }
    for (let attempt = 0; attempt < 100 && fake.imageActive < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(fake.imageMaxActive, 2, "设的 2 张，就最多同时画 2 张");
  } finally {
    release();
    fake.imageGate = null;
  }
  for (const id of ids) {
    assert.equal((await waitForCoverTask(id)).status, "saved");
  }
  await saveImageConfiguration(cookie, "test-image-model");
});

test("重新生成老收藏的封面：老收藏没存 README 简介，画之前现读 README 截出来交给 AI", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  const [name] = seedCollections("owner", "no-cover-old-intro", 1);
  const id = Number(await collectionIdOf(cookie, name ?? ""));
  await waitForCoversIdle();
  await fetch(serverUrl(`/collections/${id}/cover/regenerate`), {
    method: "POST",
    headers: { cookie },
    redirect: "manual",
  });
  assert.equal((await waitForCoverTask(id)).status, "saved");
  assert.ok(
    imageGenerations.some(
      (item) =>
        item.prompt ===
        coverPrompt({
          name: name ?? "",
          introduction: `${name} 的 README 简介第一段\n\n第二段`,
        })
    ),
    "用的是现读出来的 README 简介"
  );
});
