import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";

import { openCatalog } from "../../catalog/index.ts";
import { openCovers } from "../../covers/index.ts";
import { createWebServer } from "../index.ts";
import {
  saveImageConfiguration,
  storedCoverSources,
  waitForCoverTask,
} from "./cover-steps.ts";
import {
  brokenProjectCovers,
  brokenReadmeImages,
  coverCaseId,
  databasePath,
  fake,
  imageGenerations,
  projectCoverReads,
  readmeImageReads,
  repositoryImageReads,
  serverOptions,
  serverUrl,
} from "./fake-site.ts";
import {
  collectRepository,
  collectionIdOf,
  homeItem,
  importPreview,
  login,
  loginAs,
  seedCollections,
  waitForSettings,
} from "./visitor.ts";

test("收藏入库后后台取项目自带封面：有就换成图片封面，没有就留星图，下载失败不影响收藏并记下原因；用的是收藏主人自己的 GitHub 授权", async () => {
  const ownerCookie = await login();
  for (const name of [
    "own-cover-manual",
    "no-cover-manual",
    "broken-cover-manual",
  ]) {
    await collectRepository(ownerCookie, `https://github.com/example/${name}`);
  }
  const idOf = async (name: string) =>
    Number(await collectionIdOf(ownerCookie, name));

  const own = await waitForCoverTask(await idOf("own-cover-manual"));
  assert.equal(own.status, "saved");
  const src = (await homeItem(ownerCookie, "own-cover-manual"))?.cover ?? "";
  assert.match(
    src,
    new RegExp(`^/covers/${own.collectionId}\\?v=`, "u"),
    "墙上换成了项目自带的封面"
  );
  const image = await fetch(serverUrl(src), {
    headers: { cookie: ownerCookie },
  });
  const metadata = await sharp(
    new Uint8Array(await image.arrayBuffer())
  ).metadata();
  assert.deepEqual(
    [metadata.format, metadata.width, metadata.height],
    ["webp", 1280, 640],
    "和上传的封面一样压成 1280×640 WebP"
  );

  const none = await waitForCoverTask(await idOf("no-cover-manual"));
  assert.equal(none.status, "no_cover");
  const broken = await waitForCoverTask(await idOf("broken-cover-manual"));
  assert.deepEqual(
    [broken.status, broken.errorMessage],
    ["failed", "项目封面下载失败（图片服务器返回 404）"]
  );
  for (const name of ["no-cover-manual", "broken-cover-manual"]) {
    assert.equal(
      (await homeItem(ownerCookie, name))?.cover,
      null,
      `${name} 仍是色块封面`
    );
  }

  assert.ok(
    projectCoverReads.some(
      (read) =>
        read.repository === "example/own-cover-manual" &&
        read.accessToken === "token-allowed"
    ),
    "用站主自己的 GitHub 授权去问"
  );
});

test("Stars 同步导入的收藏也会自动取项目自带封面", async () => {
  const ownerCookie = await login();
  fake.extraStarredRepositories = [
    {
      id: coverCaseId("own-cover-star"),
      fullName: "example/own-cover-star",
      canonicalUrl: "https://github.com/example/own-cover-star",
    },
  ];
  try {
    const previewId = (await importPreview(ownerCookie)).preview.id;
    const started = await fetch(serverUrl("/imports/start"), {
      method: "POST",
      headers: {
        cookie: ownerCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ previewId }),
      redirect: "manual",
    });
    assert.equal(started.status, 303);
    await waitForSettings(
      ownerCookie,
      (settings) => settings.sync.task?.phase === "finished"
    );
  } finally {
    fake.extraStarredRepositories = [];
  }
  const id = Number(await collectionIdOf(ownerCookie, "own-cover-star"));
  assert.equal((await waitForCoverTask(id)).status, "saved");
});

test("网站启动时给还没封面的老收藏补排任务、只取项目自带封面；上次领走没做完的接着做", async () => {
  const ownerCookie = await login();
  const [ownOld, noOld, stuck, archived] = [
    ...seedCollections("owner", "own-cover-old", 1),
    ...seedCollections("owner", "no-cover-old", 1),
    ...seedCollections("owner", "own-cover-stuck", 1),
    ...seedCollections("owner", "own-cover-archived", 1),
  ];
  const idOf = async (name: string | undefined) =>
    Number(await collectionIdOf(ownerCookie, name ?? ""));
  const stuckId = await idOf(stuck);
  const archivedId = await idOf(archived);
  const store = openCatalog(databasePath);
  const ownerId =
    store.listUsers().find((user) => user.login === "owner")?.id ?? "";
  store.forUser(ownerId).setCollectionStatus(archivedId, "archived");
  store.close();
  // 假装上次网站领走这条、还没做完就重启了
  const covers = openCovers(databasePath);
  covers.queueTasks([{ collectionId: stuckId, userId: ownerId }]);
  assert.equal(covers.claimNext()?.collectionId, stuckId, "新排的先领到");
  assert.equal(covers.getTask(stuckId)?.status, "processing");
  covers.close();
  assert.equal(
    (await homeItem(ownerCookie, ownOld ?? ""))?.cover,
    null,
    "老收藏原来没有图片封面"
  );

  const restarted = createWebServer(serverOptions);
  await new Promise<void>((resolve) =>
    restarted.listen(0, "127.0.0.1", resolve)
  );
  try {
    assert.equal((await waitForCoverTask(await idOf(ownOld))).status, "saved");
    assert.equal(
      (await waitForCoverTask(await idOf(noOld))).status,
      "no_cover"
    );
    assert.equal((await waitForCoverTask(stuckId)).status, "saved");
    assert.equal(
      (await waitForCoverTask(archivedId)).status,
      "saved",
      "归档的老收藏也补上（归档页同样显示封面）"
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      restarted.close((error) => (error ? reject(error) : resolve()))
    );
  }
  assert.match(
    (await homeItem(ownerCookie, ownOld ?? ""))?.cover ?? "",
    /^\/covers\//u
  );
});

test(
  "取封面慢也不拖慢收藏：保存马上完成，封面稍后才出现",
  { timeout: 10_000 },
  async () => {
    const ownerCookie = await login();
    let release = (): void => undefined;
    fake.projectCoverGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let id = 0;
    try {
      await collectRepository(
        ownerCookie,
        "https://github.com/example/own-cover-slow"
      );
      id = Number(await collectionIdOf(ownerCookie, "own-cover-slow"));
      const covers = openCovers(databasePath);
      const status = covers.getTask(id)?.status;
      covers.close();
      assert.ok(
        status === "waiting" || status === "processing",
        "收藏已经存好，封面还在后台等着"
      );
    } finally {
      release();
      fake.projectCoverGate = null;
    }
    assert.equal((await waitForCoverTask(id)).status, "saved");
  }
);

test("没有自带封面就用 README 第一张图，两样都没有就留星图；配了生图接口也不会自己让 AI 画（不花钱）", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  const before = imageGenerations.length;
  for (const name of ["no-cover-readme-image", "no-cover-nothing"]) {
    await collectRepository(cookie, `https://github.com/example/${name}`);
  }
  const readmeId = Number(
    await collectionIdOf(cookie, "no-cover-readme-image")
  );
  const nothingId = Number(await collectionIdOf(cookie, "no-cover-nothing"));
  assert.equal((await waitForCoverTask(readmeId)).status, "saved");
  assert.deepEqual(storedCoverSources(readmeId), ["readme"]);
  assert.equal((await waitForCoverTask(nothingId)).status, "no_cover");
  assert.deepEqual(storedCoverSources(nothingId), []);
  assert.equal(
    imageGenerations
      .slice(before)
      .filter((item) =>
        /项目名称：no-cover-(readme-image|nothing)/u.test(item.prompt)
      ).length,
    0,
    "自动找封面不让 AI 画"
  );
  assert.match(
    (await homeItem(cookie, "no-cover-readme-image"))?.cover ?? "",
    new RegExp(`^/covers/${readmeId}\\?v=`, "u")
  );
  assert.ok(
    !readmeImageReads.includes("example/own-cover-manual"),
    "有作者封面的不再去找 README 图片"
  );
});

test("README 里没有图、仓库里有截图的项目拿到截图当封面；都没有时不存图（页面画星图），全程不让 AI 画", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  const before = imageGenerations.length;
  for (const name of [
    "no-cover-repo-image",
    "no-cover-readme-image-and-repo-image",
  ]) {
    await collectRepository(cookie, `https://github.com/example/${name}`);
  }
  const repoId = Number(await collectionIdOf(cookie, "no-cover-repo-image"));
  const bothId = Number(
    await collectionIdOf(cookie, "no-cover-readme-image-and-repo-image")
  );
  assert.equal((await waitForCoverTask(repoId)).status, "saved");
  assert.deepEqual(storedCoverSources(repoId), ["repository"]);
  assert.match(
    (await homeItem(cookie, "no-cover-repo-image"))?.cover ?? "",
    new RegExp(`^/covers/${repoId}\\?v=`, "u")
  );
  assert.equal((await waitForCoverTask(bothId)).status, "saved");
  assert.deepEqual(
    storedCoverSources(bothId),
    ["readme"],
    "README 里有图就用 README 的，不再去翻仓库文件"
  );
  assert.ok(
    !repositoryImageReads.includes(
      "example/no-cover-readme-image-and-repo-image"
    )
  );
  const nothingId = Number(await collectionIdOf(cookie, "no-cover-nothing"));
  assert.equal((await waitForCoverTask(nothingId)).status, "no_cover");
  assert.ok(
    repositoryImageReads.includes("example/no-cover-nothing"),
    "三档都找过才算没有"
  );
  assert.equal(
    (await homeItem(cookie, "no-cover-nothing"))?.cover,
    null,
    "没有图片封面，页面画星图"
  );
  assert.equal(
    imageGenerations
      .slice(before)
      .filter((item) => /项目名称：no-cover-/u.test(item.prompt)).length,
    0,
    "找封面不调用生图接口"
  );
});

test("README 的图下载不下来、仓库里有截图时先用仓库里的截图，不停在星图上", async () => {
  const name = "no-cover-repo-image-dead-readme-host";
  brokenReadmeImages.add(name);
  try {
    const cookie = await login();
    await collectRepository(cookie, `https://github.com/example/${name}`);
    const id = Number(await collectionIdOf(cookie, name));
    assert.equal((await waitForCoverTask(id)).status, "saved");
    assert.deepEqual(storedCoverSources(id), ["repository"]);
  } finally {
    brokenReadmeImages.delete(name);
  }
});

test("登录过期导致失败的封面任务，重新登录后马上补上；已经查过作者封面的不再查", async () => {
  brokenProjectCovers.add("no-cover-relogin-readme-image");
  const friendCookie = await loginAs("cover-relogin-friend", 193);
  try {
    await collectRepository(
      friendCookie,
      "https://github.com/example/no-cover-relogin-readme-image"
    );
  } finally {
    brokenProjectCovers.delete("no-cover-relogin-readme-image");
  }
  const id = Number(
    await collectionIdOf(friendCookie, "no-cover-relogin-readme-image")
  );
  const failed = await waitForCoverTask(id);
  assert.equal(failed.status, "failed");
  assert.match(failed.errorMessage ?? "", /登录已失效/u);

  await loginAs("cover-relogin-friend", 193);
  assert.equal(
    (await waitForCoverTask(id)).status,
    "saved",
    "重新登录后重排，这回取到了 README 图片"
  );
  assert.deepEqual(storedCoverSources(id), ["readme"]);
});

test("每条收藏只查一次作者封面：README 图片下载失败、之后重试时，不再去查作者封面", async () => {
  const name = "no-cover-readme-image-flaky";
  brokenReadmeImages.add(name);
  const friendCookie = await loginAs("cover-once-friend", 194);
  try {
    await collectRepository(friendCookie, `https://github.com/example/${name}`);
    const id = Number(await collectionIdOf(friendCookie, name));
    assert.equal((await waitForCoverTask(id)).status, "failed");
    brokenReadmeImages.delete(name);
    const checks = () =>
      projectCoverReads.filter((read) => read.repository === `example/${name}`)
        .length;
    assert.equal(checks(), 1);

    await loginAs("cover-once-friend", 194);
    assert.equal((await waitForCoverTask(id)).status, "saved");
    assert.deepEqual(storedCoverSources(id), ["readme"]);
    assert.equal(checks(), 1, "作者封面只查过那一次");
  } finally {
    brokenReadmeImages.delete(name);
  }
});
