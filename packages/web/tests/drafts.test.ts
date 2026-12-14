import assert from "node:assert/strict";
import { test } from "node:test";

import { fake, repositoryReads, serverOrigin, serverUrl } from "./fake-site.ts";
import {
  type HomeTestItem,
  collectionIdOf,
  collectionState,
  ensureMainCollection,
  escapeRegex,
  homeData,
  homeItem,
  login,
  loginAs,
  previewRepository,
  readHomeData,
  requiredMatch,
  waitForOrganized,
} from "./visitor.ts";

test("登录用户粘贴链接后看到仓库事实预览", async () => {
  const sessionCookie = await login();
  const response = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl:
        "https://github.com/openai/openai-node/blob/master/README.md",
    }),
  });
  const html = await waitForOrganized(response, sessionCookie);

  assert.equal(response.status, 200);
  assert.match(html, /openai\/openai-node/);
  assert.match(html, /TypeScript/);
  assert.match(html, /Apache-2.0/);
  assert.match(html, /10,000/);
  assert.match(html, /用于调用 OpenAI API/);
  assert.deepEqual(repositoryReads.at(-1), {
    url: "https://github.com/openai/openai-node/blob/master/README.md",
    accessToken: "token-allowed",
  });
});

test("用户可重新生成、删减标签、改分类并确认收藏", async () => {
  const sessionCookie = await login();
  const previewResponse = await previewRepository(sessionCookie);
  const previewHtml = await waitForOrganized(previewResponse, sessionCookie);
  const draftId = requiredMatch(previewHtml, /\/drafts\/([^/]+)\/save/u);
  const firstOrganizationNumber = fake.organizationNumber;

  const regenerate = await fetch(serverUrl(`/drafts/${draftId}/regenerate`), {
    method: "POST",
    headers: { cookie: sessionCookie },
  });
  assert.equal(regenerate.status, 200);
  assert.match(
    await waitForOrganized(regenerate, sessionCookie),
    new RegExp(`工具包 ${firstOrganizationNumber + 1}`)
  );

  const save = await fetch(serverUrl(`/drafts/${draftId}/save`), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      categoryId: "development",
      usageTag: "AI 应用开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
  assert.equal(save.status, 303);

  // 存好回首页，直接打开这一条的预览栏，底部提示「保存好了」
  const location = save.headers.get("location") ?? "";
  assert.match(location, /^\/\?open=\d+&saved=1$/u);
  const collectionId = Number(requiredMatch(location, /open=(\d+)/u));
  const item = (await homeData(sessionCookie)).items.find(
    (entry) => entry.id === collectionId
  );
  assert.ok(item);
  assert.equal(item.name, "openai-node");
  assert.equal(item.cat, "development");
  assert.deepEqual(item.utags, ["AI 应用开发"]);
  assert.deepEqual(item.ttags, ["TypeScript"]);
  assert.match(
    item.face ?? "",
    /^https:\/\/avatars\.githubusercontent\.com\//u,
    "作者头像跟着数据走，封面和预览栏都用"
  );
  assert.equal(item.desc, "Official JavaScript library for the OpenAI API");
  assert.ok(item.caps.length && item.scenes.length && item.sum);
  assert.equal(item.atKind, "collect", "贴链接收的没有点星时间，按收藏时间算");

  // 旧的详情页地址（书签、别处的链接）回首页，打开这一条的预览栏
  const detail = await fetch(serverUrl(`/collections/${collectionId}`), {
    headers: { cookie: sessionCookie },
    redirect: "manual",
  });
  assert.equal(detail.status, 302);
  assert.equal(detail.headers.get("location"), `/?open=${collectionId}`);

  const callsBeforeDuplicate = fake.organizationNumber;
  const duplicate = await previewRepository(sessionCookie);
  assert.equal(
    new URL(duplicate.url).search,
    `?open=${collectionId}&exists=1`,
    "收藏过的不再整理，回首页打开它并说一声"
  );
  assert.equal(fake.organizationNumber, callsBeforeDuplicate);
});

test("同一仓库并发预览只调用一次 AI", async () => {
  const sessionCookie = await login();
  const callsBefore = fake.organizationNumber;
  const request = () =>
    fetch(serverUrl("/repositories/preview"), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        repositoryUrl: "https://github.com/example/concurrent-tool",
      }),
    });
  const [first, second] = await Promise.all([request(), request()]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.match(await waitForOrganized(first, sessionCookie), /concurrent-tool/);
  assert.match(await second.text(), /concurrent-tool/);
  assert.equal(fake.organizationNumber, callsBefore + 1);
});

test("AI 整理进行中先显示自动刷新的等待页", async () => {
  const sessionCookie = await login();
  const post = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl: "https://github.com/example/slow-tool",
    }),
    redirect: "manual",
  });
  assert.equal(post.status, 303);
  const previewPath = post.headers.get("location") ?? "";
  assert.match(previewPath, /^\/drafts\/.+\/preview$/u);

  const pendingPage = await fetch(serverUrl(previewPath), {
    headers: { cookie: sessionCookie },
  });
  const pendingHtml = await pendingPage.text();
  assert.match(pendingHtml, /AI 正在整理/);
  assert.match(pendingHtml, /http-equiv="refresh"/);
  assert.match(pendingHtml, /slow-tool/);
  assert.match(pendingHtml, /href="\/settings"/);
  assert.match(pendingHtml, /href="\/settings#\/archive"/);
  assert.doesNotMatch(pendingHtml, /regenerate/);

  const organizedHtml = await waitForOrganized(
    await fetch(serverUrl(previewPath), { headers: { cookie: sessionCookie } }),
    sessionCookie
  );
  assert.match(organizedHtml, /自动整理 slow-tool 项目/);
  assert.doesNotMatch(organizedHtml, /http-equiv="refresh"/);
});

test("AI 整理失败时预览页显示错误并可重试成功", async () => {
  const sessionCookie = await login();
  fake.organizerFailing = true;
  const failed = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      repositoryUrl: "https://github.com/example/error-tool",
    }),
  });
  const failedHtml = await waitForOrganized(failed, sessionCookie);
  assert.equal(failed.status, 200);
  assert.match(failedHtml, /AI 整理失败，请稍后重试/);
  const draftId = requiredMatch(failedHtml, /\/drafts\/([^/]+)\/regenerate/u);

  fake.organizerFailing = false;
  const regenerate = await fetch(serverUrl(`/drafts/${draftId}/regenerate`), {
    method: "POST",
    headers: { cookie: sessionCookie },
  });
  const recoveredHtml = await waitForOrganized(regenerate, sessionCookie);
  assert.match(recoveredHtml, /自动整理 error-tool 项目/);
  assert.match(recoveredHtml, new RegExp(`/drafts/${draftId}/save`, "u"));
});

test("重新整理在确认前保留旧内容，确认后才替换", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const [first] = (await homeData(sessionCookie)).items;
  assert.ok(first);
  const collectionId = first.id;
  const oldOneLine = first.one;

  const reorganize = await fetch(
    serverUrl(`/collections/${collectionId}/reorganize`),
    { method: "POST", headers: { cookie: sessionCookie } }
  );
  const reorganizeHtml = await waitForOrganized(reorganize, sessionCookie);
  const draftId = requiredMatch(reorganizeHtml, /\/drafts\/([^/]+)\/save/u);
  assert.doesNotMatch(reorganizeHtml, new RegExp(escapeRegex(oldOneLine)));

  assert.equal(
    (await collectionState(sessionCookie, collectionId)).item.one,
    oldOneLine,
    "确认之前原来的简介不动"
  );

  const save = await fetch(serverUrl(`/drafts/${draftId}/save`), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      categoryId: "ai-tools",
      usageTag: "AI 应用开发",
      techTag: "TypeScript",
    }),
    redirect: "manual",
  });
  assert.equal(save.status, 303);

  const updated = (await collectionState(sessionCookie, collectionId)).item;
  assert.notEqual(updated.one, oldOneLine);
  assert.equal(updated.cat, "ai-tools");
});

test("原生表单可给草稿和收藏增删标签并编辑收藏简介", async () => {
  const cookie = await loginAs("collection-editor", 9181);
  const other = await loginAs("collection-edit-other", 9182);
  const name = "no-cover-editable";
  const get = async (pathname: string) =>
    (await fetch(serverUrl(pathname), { headers: { cookie } })).text();
  const post = (
    pathname: string,
    fields: Record<string, string>,
    headers: Record<string, string> = { cookie }
  ) =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers,
      body: new URLSearchParams(fields),
      redirect: "manual",
    });
  const origin = serverOrigin();
  const foreignOrigin = "https://foreign.example";
  const preview = await fetch(serverUrl("/repositories/preview"), {
    method: "POST",
    headers: { cookie },
    body: new URLSearchParams({
      repositoryUrl: `https://github.com/example/${name}`,
    }),
  });
  const draftHtml = await waitForOrganized(preview, cookie);
  assert.match(draftHtml, /<textarea[^>]*name="usageTagAdded"/u);
  assert.match(draftHtml, /<textarea[^>]*name="techTagAdded"/u);
  const saveDraft = requiredMatch(
    draftHtml,
    /action="(\/drafts\/[^"]+\/save)" method="post"/u
  );
  const draftFields = {
    categoryId: "ai-tools",
    usageTagAdded: "草稿手写标签",
    techTagAdded: "SQLite",
  };
  assert.equal((await post(saveDraft, draftFields, {})).status, 401);
  assert.equal(
    (await post(saveDraft, draftFields, { cookie, origin: foreignOrigin }))
      .status,
    403
  );
  assert.equal(
    (await post(saveDraft, { ...draftFields, usageTagAdded: "长".repeat(13) }))
      .status,
    400
  );
  assert.equal((await post(saveDraft, draftFields)).status, 303);

  const id = await collectionIdOf(cookie, name);
  const editAction = `/collections/${id}/edit`;
  const itemNow = async () => (await collectionState(cookie, Number(id))).item;
  const before = await itemNow();
  assert.deepEqual(before.utags, ["草稿手写标签"]);
  assert.deepEqual(before.ttags, ["SQLite"]);
  assert.match(before.one, /^自动整理/u);
  const fields = {
    oneLine: "手写 <协作> 简介",
    usageTagAdded: " 团队   文档 \n更新记录",
    techTag: "SQLite",
    techTagAdded: "Rust",
  };
  assert.equal((await post(editAction, fields, {})).status, 401);
  assert.equal(
    (await post(editAction, fields, { cookie: other, origin })).status,
    404
  );
  assert.equal(
    (await post(editAction, fields, { cookie, "sec-fetch-site": "cross-site" }))
      .status,
    403
  );
  const blank = await post(editAction, { ...fields, oneLine: "  " });
  assert.equal(blank.status, 400);
  assert.match(readHomeData(await blank.text()).notice ?? "", /简介不能为空/);
  // 预览栏里改：出错时回 JSON 的原因，表单里刚写的留在页面上不丢
  const blankJson = await post(
    editAction,
    { ...fields, oneLine: "  " },
    { cookie, "x-hotgithub-json": "1" }
  );
  assert.equal(blankJson.status, 400);
  assert.match(
    ((await blankJson.json()) as { error: string }).error,
    /简介不能为空/
  );
  assert.equal(
    (await post(editAction, { ...fields, oneLine: "长".repeat(41) })).status,
    400
  );
  assert.equal(
    (await post(editAction, { ...fields, techTagAdded: "  " })).status,
    400
  );
  assert.equal(
    (await post(editAction, { ...fields, techTagAdded: "t".repeat(21) }))
      .status,
    400
  );
  assert.notEqual((await itemNow()).one, fields.oneLine, "没存成的不改");

  const saved = await post(editAction, fields, { cookie, origin });
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get("location"), `/?open=${id}&saved=1`);
  const edited = await itemNow();
  assert.equal(edited.one, "手写 <协作> 简介");
  assert.deepEqual(edited.utags, ["团队 文档", "更新记录"]);
  assert.deepEqual(edited.ttags, ["SQLite", "Rust"]);
  assert.equal((await homeItem(cookie, name))?.one, "手写 <协作> 简介");

  const viaPreview = await post(
    editAction,
    { oneLine: "预览栏里改的", usageTag: "团队 文档", techTag: "Rust" },
    { cookie, "x-hotgithub-json": "1" }
  );
  assert.equal(viaPreview.status, 200);
  const changed = (await viaPreview.json()) as { item: HomeTestItem };
  assert.equal(changed.item.one, "预览栏里改的");
  assert.deepEqual(changed.item.utags, ["团队 文档"]);
  assert.deepEqual(changed.item.ttags, ["Rust"]);

  const reorganized = await fetch(serverUrl(`/collections/${id}/reorganize`), {
    method: "POST",
    headers: { cookie },
  });
  const newDraft = await waitForOrganized(reorganized, cookie);
  assert.equal((await itemNow()).one, "预览栏里改的", "确认之前不替换");
  const confirm = requiredMatch(
    newDraft,
    /action="(\/drafts\/[^"]+\/save)" method="post"/u
  );
  assert.equal(
    (
      await post(confirm, {
        categoryId: "ai-tools",
        usageTag: "AI 应用开发",
        techTag: "TypeScript",
      })
    ).status,
    303
  );
  const after = await itemNow();
  assert.match(after.one, /自动整理 no-cover-editable 项目/u);
  assert.deepEqual(after.utags, ["AI 应用开发"]);
});
