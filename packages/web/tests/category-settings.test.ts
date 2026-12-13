import assert from "node:assert/strict";
import { test } from "node:test";

import { fake, serverOrigin, serverUrl } from "./fake-site.ts";
import {
  collectRepository,
  homeData,
  login,
  settingsOf,
  settingsPost,
} from "./visitor.ts";

test("分类设置页面可新增分类并显示稳定顺序", async () => {
  const sessionCookie = await login();
  const names = async () =>
    (await settingsOf(sessionCookie)).categories.map(
      (category: { name: string }) => category.name
    );
  const initial = await names();
  assert.ok(initial.includes("AI 与智能工具"));
  assert.ok(initial.includes("开发与编程"));
  assert.equal(initial.at(-1), "其他", "「其他」排在最后");

  const created = await fetch(serverUrl("/settings/categories/add"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ name: "阅读工具" }),
    redirect: "manual",
  });
  assert.equal(created.status, 303);
  assert.equal(created.headers.get("location"), "/settings#/categories");
  assert.ok((await names()).includes("阅读工具"));

  const child = await fetch(serverUrl("/settings/categories/add"), {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      name: "前端工具",
      parentId: "development",
    }),
    redirect: "manual",
  });
  assert.equal(child.status, 303);
  const front = (await settingsOf(sessionCookie)).categories.find(
    (category: { name: string }) => category.name === "前端工具"
  );
  assert.equal(front?.parent, "development", "设置页知道它是子分类");

  const child2 = (await homeData(sessionCookie)).categories.find(
    (category) => category.name === "前端工具"
  );
  assert.equal(child2?.parent, "development", "首页的分类条知道它是子分类");
});

test("分类说明：在分类设置里写、保存后看得到；整理新收藏时交给 AI", async () => {
  const cookie = await login();
  const note = "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。";
  const saved = await fetch(serverUrl("/settings/categories/note"), {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ categoryId: "skills", note }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
  assert.equal(
    (await settingsOf(cookie)).categories.find(
      (category: { id: string }) => category.id === "skills"
    )?.note,
    note,
    "设置页的分类里看得到写了什么说明"
  );

  const tooLong = await settingsPost(cookie, "/settings/categories/note", [
    ["categoryId", "skills"],
    ["note", "长".repeat(201)],
  ]);
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.error, /分类说明最多 200 字/u);

  await collectRepository(
    cookie,
    "https://github.com/example/no-cover-note-skill"
  );
  assert.equal(
    fake.lastOrganizerCategories.find((category) => category.id === "skills")
      ?.note,
    note,
    "整理时 AI 拿到了分类说明"
  );
  assert.equal(
    "note" in
      (fake.lastOrganizerCategories.find(
        (category) => category.id === "other"
      ) ?? {}),
    false,
    "没写说明的分类不带说明"
  );
});

test("分类停用后在设置页显示重新启用入口，支持恢复普通分类与兜底分类并校验层级、隔离与跨站来源", async () => {
  const ownerCookie = await login();
  const postCategory = async (
    cookie: string,
    pathname: string,
    fields: Record<string, string>,
    extraHeaders: Record<string, string> = {}
  ): Promise<Response> =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
        ...extraHeaders,
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });
  type SettingsCategory = { id: string; name: string; enabled: boolean };
  const categoryNamed = async (cookie: string, name: string) => {
    const found = (await settingsOf(cookie)).categories.find(
      (category: SettingsCategory) => category.name === name
    ) as SettingsCategory | undefined;
    assert.ok(found, `设置页的分类里有「${name}」`);
    return found;
  };

  // 新增一级父分类与子分类用于验证停用与重新启用
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/add", {
        name: "可恢复父分类",
      })
    ).status,
    303
  );
  const parentId = (await categoryNamed(ownerCookie, "可恢复父分类")).id;
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/add", {
        name: "可恢复子分类",
        parentId,
      })
    ).status,
    303
  );
  const childId = (await categoryNamed(ownerCookie, "可恢复子分类")).id;

  // 先停用子分类，再停用父分类与兜底分类「其他」
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/disable", {
        categoryId: childId,
      })
    ).status,
    303
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/disable", {
        categoryId: parentId,
      })
    ).status,
    303
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/disable", {
        categoryId: "other",
      })
    ).status,
    303
  );

  // 1. 设置页数据里标着已停用，页面据此显示「重新启用」
  for (const name of ["可恢复父分类", "可恢复子分类", "其他"]) {
    assert.equal(
      (await categoryNamed(ownerCookie, name)).enabled,
      false,
      `${name} 标着已停用`
    );
  }

  // 2. 未登录与跨站来源防护（CSRF 校验）
  const unauthenticated = await fetch(
    serverUrl("/settings/categories/enable"),
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ categoryId: "other" }),
      redirect: "manual",
    }
  );
  assert.equal(unauthenticated.status, 401);

  const crossSite = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: "other" },
    {
      origin: "https://evil.example.com",
      "sec-fetch-site": "cross-site",
    }
  );
  assert.equal(crossSite.status, 403);
  assert.match(await crossSite.text(), /请求来源不可信/);

  // 3. 父分类停用时直接启用子分类会被拒绝并返回清晰错误
  const blockedChild = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: childId }
  );
  assert.equal(blockedChild.status, 400);
  assert.match(await blockedChild.text(), /请先启用父分类/);

  // 4. 先启用父分类，再启用子分类均成功，重复启用幂等
  const enabledParent = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: parentId }
  );
  assert.equal(enabledParent.status, 303);
  assert.equal(
    enabledParent.headers.get("location"),
    "/settings#/categories",
    "没有脚本时提交完回到设置页的分类"
  );

  const enabledChild = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: childId }
  );
  assert.equal(enabledChild.status, 303);

  const idempotentEnable = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: childId }
  );
  assert.equal(idempotentEnable.status, 303, "已启用分类重复提交安全幂等");

  // 5. 「其他」停用时删除分类报错提示与按钮一致，重新启用后删除恢复正常
  const deleteBlocked = await postCategory(
    ownerCookie,
    "/settings/categories/delete",
    { categoryId: childId }
  );
  assert.equal(deleteBlocked.status, 400);
  assert.match(
    await deleteBlocked.text(),
    /「其他」分类已停用，无处安放这些收藏；请先在设置页重新启用它/
  );

  const enabledOther = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: "other" }
  );
  assert.equal(enabledOther.status, 303);

  assert.equal(
    (await categoryNamed(ownerCookie, "其他")).enabled,
    true,
    "重新启用后「其他」恢复为启用态"
  );

  // 6. 恢复后删除子分类和父分类成功，同时验证无效 ID 与跨用户隔离
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/delete", {
        categoryId: childId,
      })
    ).status,
    303
  );
  assert.equal(
    (
      await postCategory(ownerCookie, "/settings/categories/delete", {
        categoryId: parentId,
      })
    ).status,
    303
  );

  const invalid = await postCategory(
    ownerCookie,
    "/settings/categories/enable",
    { categoryId: "non-existent-id" }
  );
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /分类不存在/);

  try {
    fake.githubLogin = "enable-peer";
    fake.githubUserId = 808;
    const peerCookie = await login();
    assert.equal(
      (
        await postCategory(peerCookie, "/settings/categories/add", {
          name: "他人私有分类",
        })
      ).status,
      303
    );
    const peerCategoryId = (await categoryNamed(peerCookie, "他人私有分类")).id;
    assert.equal(
      (
        await postCategory(peerCookie, "/settings/categories/disable", {
          categoryId: peerCategoryId,
        })
      ).status,
      303
    );
    const crossUser = await postCategory(
      ownerCookie,
      "/settings/categories/enable",
      { categoryId: peerCategoryId }
    );
    assert.equal(crossUser.status, 400);
    assert.match(await crossUser.text(), /分类不存在/);
  } finally {
    fake.githubLogin = "owner";
    fake.githubUserId = 42;
  }
});
