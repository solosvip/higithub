import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";

import { openCatalog } from "../../catalog/index.ts";
import { saveImageConfiguration, waitForCoverTask } from "./cover-steps.ts";
import {
  databasePath,
  imageGenerations,
  projectCoverPng,
  serverUrl,
} from "./fake-site.ts";
import {
  type HomeTestItem,
  collectRepository,
  collectionIdOf,
  collectionState,
  homeItem,
  login,
  loginAs,
  readHomeData,
  requiredMatch,
  seedCollections,
} from "./visitor.ts";

test("上传封面：墙上和预览栏换成这张图；图片地址带版本号、长期缓存，只有能看这条收藏的人拿得到；恢复默认后回到星图", async () => {
  const ownerCookie = await login();
  seedCollections("owner", "cover-tool", 1);
  const id = await collectionIdOf(ownerCookie, "cover-tool-1");
  const page = async (url: string, cookie = ownerCookie) =>
    (await fetch(serverUrl(url), { headers: { cookie } })).text();
  const upload = (file: Blob, name: string) => {
    const form = new FormData();
    form.append("cover", file, name);
    return fetch(serverUrl(`/collections/${id}/cover`), {
      method: "POST",
      headers: { cookie: ownerCookie },
      body: form,
      redirect: "manual",
    });
  };
  const png = await sharp({
    create: {
      width: 1600,
      height: 900,
      channels: 3,
      background: { r: 204, g: 51, b: 102 },
    },
  })
    .png()
    .toBuffer();

  // 预览栏「⋯」靠这份情况决定给不给「恢复默认封面」
  const before = await collectionState(ownerCookie, Number(id));
  assert.ok(!before.cover.sources.includes("upload"), "还没上传时没有恢复默认");
  assert.equal(before.item.cover, null);
  assert.match(
    requiredMatch(await page("/"), /"coverUpload":\{"accept":"([^"]+)"/u),
    /^image\//u,
    "选图片的框只认图片"
  );

  const uploaded = await upload(
    new Blob([png], { type: "image/png" }),
    "cover.png"
  );
  assert.equal(uploaded.status, 303);
  assert.equal(uploaded.headers.get("location"), `/?open=${id}`);

  const src = (await homeItem(ownerCookie, "cover-tool-1"))?.cover ?? "";
  assert.match(src, new RegExp(`^/covers/${id}\\?v=[0-9a-f]+$`, "u"));

  const image = await fetch(serverUrl(src), {
    headers: { cookie: ownerCookie },
  });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/webp");
  assert.match(image.headers.get("cache-control") ?? "", /immutable/u);
  const bytes = new Uint8Array(await image.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(8, 12)), "WEBP");

  const after = await collectionState(ownerCookie, Number(id));
  assert.equal(after.item.cover, src, "预览栏的大封面也换了");
  assert.equal(after.cover.sources[0], "upload", "「⋯」里出现恢复默认封面");

  // 预览栏里上传：要的是新数据，不整页跳转
  const jsonForm = new FormData();
  jsonForm.append("cover", new Blob([png], { type: "image/png" }), "again.png");
  const viaPreview = await fetch(serverUrl(`/collections/${id}/cover`), {
    method: "POST",
    headers: { cookie: ownerCookie, "x-hotgithub-json": "1" },
    body: jsonForm,
  });
  assert.equal(viaPreview.status, 200);
  const fresh = (await viaPreview.json()) as {
    item: HomeTestItem;
    cover: { sources: string[] };
  };
  assert.match(fresh.item.cover ?? "", new RegExp(`^/covers/${id}\\?v=`, "u"));
  assert.equal(fresh.cover.sources[0], "upload");

  assert.equal((await fetch(serverUrl(src))).status, 401, "没登录拿不到");
  const store = openCatalog(databasePath);
  const wasOpen = store.isRegistrationOpen();
  store.setRegistrationOpen(true);
  store.resolveUser({
    githubId: 180,
    login: "cover-stranger",
    name: null,
    avatarUrl: null,
  });
  store.setRegistrationOpen(wasOpen);
  const owner = store.listUsers().find((user) => user.login === "owner");
  assert.ok(owner);
  const ownerShared = owner.sharesCollections;
  store.setSharesCollections(owner.id, false);
  const strangerCookie = await loginAs("cover-stranger", 180);
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: strangerCookie } }))
      .status,
    404,
    "别人没公开的收藏，封面也拿不到"
  );
  store.setSharesCollections(owner.id, true);
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: strangerCookie } }))
      .status,
    200,
    "公开了就能在好朋友页看到封面"
  );
  const strangerForm = new FormData();
  strangerForm.append("cover", new Blob([png], { type: "image/png" }), "x.png");
  for (const [url, body] of [
    [`/collections/${id}/cover`, strangerForm],
    [`/collections/${id}/cover/remove`, undefined],
  ] as const) {
    const attempt = await fetch(serverUrl(url), {
      method: "POST",
      headers: { cookie: strangerCookie },
      ...(body ? { body } : {}),
      redirect: "manual",
    });
    assert.equal(attempt.status, 404, `别人改不了我的封面：${url}`);
  }
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: ownerCookie } })).status,
    200,
    "我的封面还在"
  );
  store.setSharesCollections(owner.id, ownerShared);
  store.close();

  const notImage = await upload(
    new Blob(["不是图片"], { type: "text/plain" }),
    "a.txt"
  );
  assert.equal(notImage.status, 400);
  assert.match(
    readHomeData(await notImage.text()).notice ?? "",
    /不是能识别的图片/u
  );

  const removed = await fetch(serverUrl(`/collections/${id}/cover/remove`), {
    method: "POST",
    headers: { cookie: ownerCookie },
    redirect: "manual",
  });
  assert.equal(removed.status, 303);
  assert.equal(
    (await homeItem(ownerCookie, "cover-tool-1"))?.cover,
    null,
    "恢复默认后回到星图封面"
  );
  assert.equal(
    (await fetch(serverUrl(src), { headers: { cookie: ownerCookie } })).status,
    404
  );
});

test("业务导出只记封面来源，不带图片数据", async () => {
  const ownerCookie = await login();
  seedCollections("owner", "export-cover-tool", 1);
  const id = await collectionIdOf(ownerCookie, "export-cover-tool-1");
  const form = new FormData();
  form.append(
    "cover",
    new Blob(
      [
        await sharp({
          create: {
            width: 1280,
            height: 640,
            channels: 3,
            background: { r: 34, g: 170, b: 102 },
          },
        })
          .png()
          .toBuffer(),
      ],
      { type: "image/png" }
    ),
    "cover.png"
  );
  await fetch(serverUrl(`/collections/${id}/cover`), {
    method: "POST",
    headers: { cookie: ownerCookie },
    body: form,
    redirect: "manual",
  });
  const exported = (await (
    await fetch(serverUrl("/exports/data.json"), {
      headers: { cookie: ownerCookie },
    })
  ).json()) as { covers?: Array<Record<string, unknown>> };
  assert.deepEqual(
    exported.covers?.find((cover) => cover.collectionId === Number(id)),
    { collectionId: Number(id), source: "upload" },
    "只记哪条收藏用的是哪种封面"
  );
});

test("用的是自己上传的封面时，不显示「重新生成」，硬点也不画（画了也被上传的盖住，白花钱）", async () => {
  const cookie = await login();
  await saveImageConfiguration(cookie, "test-image-model");
  await collectRepository(
    cookie,
    "https://github.com/example/no-cover-uploaded"
  );
  const id = Number(await collectionIdOf(cookie, "no-cover-uploaded"));
  await waitForCoverTask(id);
  const form = new FormData();
  form.append(
    "cover",
    new Blob([projectCoverPng], { type: "image/png" }),
    "a.png"
  );
  await fetch(serverUrl(`/collections/${id}/cover`), {
    method: "POST",
    headers: { cookie },
    body: form,
    redirect: "manual",
  });
  const page = await (
    await fetch(serverUrl(`/collections/${id}`), { headers: { cookie } })
  ).text();
  assert.doesNotMatch(page, /cover\/regenerate/u);

  const before = imageGenerations.length;
  const refused = await fetch(
    serverUrl(`/collections/${id}/cover/regenerate`),
    {
      method: "POST",
      headers: { cookie },
      redirect: "manual",
    }
  );
  assert.equal(refused.status, 409);
  assert.match(await refused.text(), /先「恢复默认封面」/u);
  assert.equal(imageGenerations.length, before);
});
