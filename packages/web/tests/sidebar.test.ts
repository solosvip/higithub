import assert from "node:assert/strict";
import { test } from "node:test";

import { categoryColors, categoryIcons } from "../../catalog/index.ts";
import { serverOrigin, serverUrl } from "./fake-site.ts";
import {
  type HomeTestItem,
  collectionState,
  ensureMainCollection,
  homeData,
  homeItem,
  login,
  readHomeData,
  settingsOf,
} from "./visitor.ts";

test("侧栏菜单可以改名、加子分类、删分类，兜底分类删不掉", async () => {
  const sessionCookie = await login();
  const post = async (
    pathname: string,
    fields: Record<string, string>
  ): Promise<Response> =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ ...fields, returnTo: "/" }),
      redirect: "manual",
    });

  const added = await post("/settings/categories/add", { name: "待删分类" });
  assert.equal(added.status, 303);
  assert.equal(added.headers.get("location"), "/", "从侧栏加完回收藏库");

  const categoryNames = async () =>
    (await homeData(sessionCookie)).categories.map((category) => category.name);
  const categoryId = (await homeData(sessionCookie)).categories.find(
    (category) => category.name === "待删分类"
  )?.id;
  assert.ok(categoryId);

  const renamed = await post("/settings/categories/rename", {
    categoryId,
    name: "改过名的分类",
  });
  assert.equal(renamed.status, 303);
  assert.ok((await categoryNames()).includes("改过名的分类"));

  // 兜底分类不能删，并且就地在首页说明原因
  const blocked = await post("/settings/categories/delete", {
    categoryId: "other",
  });
  assert.equal(blocked.status, 400);
  assert.match(
    readHomeData(await blocked.text()).notice ?? "",
    /「其他」是兜底分类/
  );

  const deleted = await post("/settings/categories/delete", { categoryId });
  assert.equal(deleted.status, 303);
  assert.ok(!(await categoryNames()).includes("改过名的分类"));
});

test("把收藏拖到别的分类后，分类立刻变了", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const collectionId = (await homeItem(sessionCookie, "openai-node"))?.id;
  assert.ok(collectionId);

  const moved = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ categoryId: "design", returnTo: "/" }),
      redirect: "manual",
    }
  );
  assert.equal(moved.status, 303);

  assert.equal(
    (await collectionState(sessionCookie, collectionId)).item.cat,
    "design"
  );

  // 预览栏「⋯」里移分类：要的是新数据，不整页跳转
  const viaPreview = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
        "x-hotgithub-json": "1",
      },
      body: new URLSearchParams({ categoryId: "development" }),
    }
  );
  assert.equal(viaPreview.status, 200);
  const changed = (await viaPreview.json()) as { item: HomeTestItem };
  assert.equal(changed.item.cat, "development");
  assert.equal(changed.item.id, collectionId);

  const refusedJson = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
        "x-hotgithub-json": "1",
      },
      body: new URLSearchParams({ categoryId: "不存在" }),
    }
  );
  assert.equal(refusedJson.status, 400);
  assert.match(
    ((await refusedJson.json()) as { error: string }).error,
    /目标分类不存在/
  );

  const rejected = await fetch(
    serverUrl(`/collections/${collectionId}/category`),
    {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams({ categoryId: "不存在", returnTo: "/" }),
      redirect: "manual",
    }
  );
  assert.equal(rejected.status, 400);
  assert.match(
    readHomeData(await rejected.text()).notice ?? "",
    /目标分类不存在/
  );
});

test("侧栏操作完停在原来的筛选上，删掉的分类不再留在筛选条件里", async () => {
  const sessionCookie = await login();
  const post = async (
    pathname: string,
    fields: Record<string, string>
  ): Promise<Response> =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie: sessionCookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: serverOrigin(),
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });

  const renamed = await post("/settings/categories/rename", {
    categoryId: "ai-tools",
    name: "AI 与智能工具",
    returnTo: "/",
    returnQuery: "categoryId=ai-tools&sort=stars",
  });
  assert.equal(
    renamed.headers.get("location"),
    "/?categoryId=ai-tools&sort=stars",
    "改完名还停在原来那个分类和排序上"
  );

  const added = await post("/settings/categories/add", {
    name: "临时分类",
    returnTo: "/",
    returnQuery: "q=abc&language=Go",
  });
  assert.equal(added.headers.get("location"), "/?q=abc&language=Go");

  const temporaryId = (await homeData(sessionCookie)).categories.find(
    (category) => category.name === "临时分类"
  )?.id;
  assert.ok(temporaryId);
  const deleted = await post("/settings/categories/delete", {
    categoryId: temporaryId,
    returnTo: "/",
    returnQuery: `categoryId=${temporaryId}&sort=name`,
  });
  assert.equal(
    deleted.headers.get("location"),
    "/?sort=name",
    "刚删掉的分类不会继续留在筛选条件里"
  );

  // 回传的查询串只按白名单重建，塞别的东西进去不会变成跳转目标
  const evil = await post("/settings/categories/rename", {
    categoryId: "ai-tools",
    name: "AI 与智能工具",
    returnTo: "/",
    returnQuery: "categoryId=ai-tools&next=https://evil.example.com",
  });
  assert.equal(evil.headers.get("location"), "/?categoryId=ai-tools");
});

test("侧栏每个分类显示自己的颜色和图标，可以在分类设置里修改", async () => {
  const ownerCookie = await login();
  const post = (pathname: string, fields: Record<string, string>) =>
    fetch(serverUrl(pathname), {
      method: "POST",
      headers: {
        cookie: ownerCookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });
  // 首页分类条用的颜色和图标（图标由服务器画好跟着数据走）
  const appearanceOf = async (
    match: (category: { id: string; name: string }) => boolean
  ) => {
    const category = (await homeData(ownerCookie)).categories.find(match);
    assert.ok(category);
    assert.match(category.svg, /^<svg /u);
    return [category.color, category.icon];
  };
  const byId = (id: string) => (category: { id: string }) => category.id === id;
  const byName = (name: string) => (category: { name: string }) =>
    category.name === name;

  assert.deepEqual(await appearanceOf(byId("ai-tools")), [
    "violet",
    "sparkles",
  ]);
  assert.deepEqual(await appearanceOf(byId("other")), ["gray", "folder"]);

  const changed = await post("/settings/categories/appearance", {
    categoryId: "ai-tools",
    color: "teal",
    icon: "globe",
  });
  assert.equal(changed.status, 303);
  assert.deepEqual(await appearanceOf(byId("ai-tools")), ["teal", "globe"]);

  const rejected = await post("/settings/categories/appearance", {
    categoryId: "ai-tools",
    color: "neon",
    icon: "globe",
  });
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /颜色不在色板里/);

  const { appearance } = await settingsOf(ownerCookie);
  assert.deepEqual(
    appearance.colors.map((color: { id: string }) => color.id),
    [...categoryColors],
    "设置页可以选色板里的每个颜色"
  );
  assert.deepEqual(
    appearance.icons.map((icon: { id: string }) => icon.id),
    [...categoryIcons],
    "设置页可以选图标集里的每个图标"
  );
  for (const icon of appearance.icons) {
    assert.match(icon.svg, /^<svg /u, `${icon.id} 的线稿由服务器画好`);
  }

  await post("/settings/categories/add", {
    name: "播客与音频",
    parentId: "",
    color: "pink",
    icon: "music",
  });
  assert.deepEqual(await appearanceOf(byName("播客与音频")), ["pink", "music"]);

  // 颜色选「自动」：由系统从色板里配，图标照用户选的
  await post("/settings/categories/add", {
    name: "有声书",
    parentId: "",
    color: "",
    icon: "book",
  });
  const [autoColor, autoIcon] = await appearanceOf(byName("有声书"));
  assert.ok(
    categoryColors.some((color) => color === autoColor),
    "自动配的颜色来自色板"
  );
  assert.equal(autoIcon, "book");

  // 收回改动，免得影响后面的测试
  await post("/settings/categories/appearance", {
    categoryId: "ai-tools",
    color: "violet",
    icon: "sparkles",
  });
});
