import assert from "node:assert/strict";
import { test } from "node:test";

import { openCatalog } from "../../catalog/index.ts";
import {
  databasePath,
  fake,
  repositoryReads,
  serverOrigin,
  serverUrl,
} from "./fake-site.ts";
import {
  collectRepository,
  collectionState,
  ensureMainCollection,
  homeData,
  homeItem,
  type HomeTestItem,
  login,
  loginAs,
  readHomeData,
  seedCollections,
  settingsOf,
  waitUntil,
  withCatalogOf,
} from "./visitor.ts";

/** 朋友页嵌在页面里的数据：比首页多「有哪些朋友」和「这一条是谁收藏的」 */
type FriendsData = Omit<ReturnType<typeof readHomeData>, "items"> & {
  people: Array<{ login: string; name: string; total: number; fresh: number }>;
  items: Array<HomeTestItem & { from: string }>;
};

async function friendsHtml(cookie: string): Promise<string> {
  const response = await fetch(serverUrl("/friends"), { headers: { cookie } });
  assert.equal(response.status, 200);
  return response.text();
}

const friendsData = async (cookie: string): Promise<FriendsData> =>
  readHomeData(await friendsHtml(cookie)) as FriendsData;

const collect = (cookie: string, id: number | undefined) =>
  fetch(serverUrl(`/collections/${id}/collect`), {
    method: "POST",
    headers: { cookie, origin: serverOrigin() },
  });

const setSwitch = (cookie: string, name: string, body: object) =>
  fetch(serverUrl(`/settings/${name}`), {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams(body as Record<string, string>),
    redirect: "manual",
  });

/** 站上多一位公开了收藏的朋友，返回他的登录凭证 */
async function friendJoins(name: string, githubId: number): Promise<string> {
  const cookie = await loginAs(name, githubId);
  const store = openCatalog(databasePath);
  try {
    const user = store.listUsers().find((item) => item.login === name);
    assert.ok(user);
    store.setSharesCollections(user.id, true);
  } finally {
    store.close();
  }
  return cookie;
}

test("朋友页只列别人公开的、自己还没收藏的；对方一关公开，马上就看不到", async () => {
  const owner = await login();
  await ensureMainCollection(owner);
  const friend = await friendJoins("sharer", 66);
  // 朋友收藏一个站主也有的仓库，再收藏一个站主没有的
  await collectRepository(friend, "https://github.com/openai/openai-node");
  await collectRepository(friend, "https://github.com/example/error-tool");

  const data = await friendsData(owner);
  const names = data.items.filter((item) => item.from === "sharer");
  assert.deepEqual(
    names.map((item) => item.name),
    ["error-tool"],
    "自己已经有的不再重复摆出来"
  );
  const person = data.people.find((item) => item.login === "sharer");
  assert.deepEqual([person?.total, person?.fresh], [2, 1]);

  const theirId = names[0]?.id;
  await setSwitch(friend, "sharing", { shared: "0" });
  const after = await friendsData(owner);
  assert.ok(!after.people.some((item) => item.login === "sharer"));
  assert.ok(!after.items.some((item) => item.from === "sharer"));
  const late = await collect(owner, theirId);
  assert.equal(late.status, 404, "页面开着没刷新的人也收不到了");
  assert.match(((await late.json()) as { error: string }).error, /不再公开/u);
});

test("朋友页和首页是同一套外壳：「朋友」亮着、输入框和头像菜单都在，没有同步按钮", async () => {
  const html = await friendsHtml(await login());
  assert.match(html, /<a [^>]*href="\/friends"[^>]*aria-current="page"/u);
  assert.match(html, /<input class="finder-input" id="q"/u);
  assert.match(html, /id="people"/u);
  assert.match(html, /<script type="module" src="[^"]*\/friends\.js"/u);
  assert.doesNotMatch(html, /id="sync"/u);
  assert.equal(
    (await fetch(serverUrl("/friends"))).status,
    401,
    "没登录的看不到朋友页"
  );
});

test("「我也收藏」：内容照搬、进同名分类，全程不调用 AI 也不读 GitHub；再点一次还是那一条", async () => {
  const owner = await login();
  await ensureMainCollection(owner);
  await friendJoins("giver", 170);
  seedCollections("giver", "give-tool", 1);
  const theirs = (await friendsData(owner)).items.find(
    (item) => item.name === "give-tool-1"
  );
  assert.ok(theirs);

  const aiCalls = fake.organizationNumber;
  const githubReads = repositoryReads.length;
  const response = await collect(owner, theirs.id);
  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    id: number;
    placed: string;
    category: string;
  };
  assert.equal(result.placed, "matched");

  const mine = await homeItem(owner, "give-tool-1");
  assert.ok(mine, "马上出现在首页");
  assert.equal(mine.id, result.id);
  for (const key of ["rid", "one", "sum", "caps", "scenes", "lang"] as const)
    assert.deepEqual(mine[key], theirs[key], `${key} 和朋友那份一样`);
  assert.equal(
    (await homeData(owner)).categories.find((item) => item.id === mine.cat)
      ?.name,
    result.category
  );
  assert.equal(fake.organizationNumber, aiCalls, "没有调用 AI");
  assert.equal(repositoryReads.length, githubReads, "没有读 GitHub");
  assert.ok(
    !(await friendsData(owner)).items.some((item) => item.rid === mine.rid),
    "收下以后朋友页不再列它"
  );

  // 两个窗口都开着、又点了一次：不会多出一条，也不报错
  const again = await collect(owner, theirs.id);
  assert.equal(again.status, 200);
  const repeated = (await again.json()) as { id: number; placed: string };
  assert.deepEqual([repeated.id, repeated.placed], [mine.id, "already"]);
});

test("朋友有、我没有的分类：朋友页里照样能筛；收下后先放「其他」并说明原来叫什么", async () => {
  const owner = await login();
  await friendJoins("tinkerer", 171);
  seedCollections("tinkerer", "tinker-tool", 1);
  withCatalogOf("tinkerer", (catalog) => {
    const parent = catalog.addCategory("硬件折腾");
    const [item] = catalog.searchCollections({ sort: "recent" });
    assert.ok(item);
    catalog.setCollectionCategory(item.id, parent.id);
  });

  const data = await friendsData(owner);
  const theirs = data.items.find((item) => item.name === "tinker-tool-1");
  const category = data.categories.find((item) => item.id === theirs?.cat);
  assert.equal(category?.name, "硬件折腾");
  assert.ok(
    !(await homeData(owner)).categories.some(({ name }) => name === "硬件折腾"),
    "只是借来筛选，不会塞进我的分类表"
  );

  const result = await (await collect(owner, theirs?.id)).json();
  assert.deepEqual(
    { ...(result as object), id: 0 },
    { id: 0, placed: "other", category: "其他", theirCategory: "硬件折腾" }
  );
});

test("封面照搬朋友那张：收下就有，是自己的一份，不再排队去找", async () => {
  const owner = await login();
  const friend = await friendJoins("cover-giver", 172);
  await collectRepository(
    friend,
    "https://github.com/example/own-cover-shared"
  );
  await waitUntil(
    async () => Boolean((await homeItem(friend, "own-cover-shared"))?.cover),
    "朋友那边的封面没有取回来"
  );
  const theirs = (await friendsData(owner)).items.find(
    (item) => item.name === "own-cover-shared"
  );
  assert.ok(theirs?.cover, "朋友页直接看到他的封面");
  const { id } = (await (await collect(owner, theirs.id)).json()) as {
    id: number;
  };
  const state = await collectionState(owner, id);
  assert.ok(state.item.cover, "收下就有封面，不用等");
  assert.notEqual(state.item.cover, theirs.cover, "是自己的一份，不借用他的");
  assert.equal(state.cover.task, null, "搬到了就不再排队去找");
  const image = await fetch(serverUrl(state.item.cover), {
    headers: { cookie: owner },
  });
  assert.equal(image.status, 200);
});

test("没登录的、编号不存在的都收不了，并说清原因", async () => {
  const owner = await login();
  const anonymous = await collect("", 1);
  assert.equal(anonymous.status, 401);
  assert.match(
    ((await anonymous.json()) as { error: string }).error,
    /重新登录/u
  );
  assert.equal((await collect(owner, 999_999)).status, 404);
});

test("头像菜单在朋友页也一样：「允许新朋友加入」只给管理员；关上后新账号进不来，已经加入的照常", async () => {
  const owner = await login();
  await ensureMainCollection(owner);
  const friend = await friendJoins("menu-friend", 173);
  assert.equal((await friendsData(owner)).join, true);
  assert.equal((await friendsData(friend)).join, null, "不是管理员看不到");

  await setSwitch(owner, "registration", { open: "0" });
  try {
    assert.equal((await friendsData(owner)).join, false);
    await assert.rejects(loginAs("late-stranger", 174), "新账号拿不到登录凭证");
    const returning = await loginAs("menu-friend", 173);
    assert.ok(await friendsData(returning), "已经加入的照常进来");
  } finally {
    await setSwitch(owner, "registration", { open: "1" });
  }
});

test("归档的收藏进设置的「已归档」，画的还是首页那张星图；设置页里能退出登录", async () => {
  const owner = await login();
  seedCollections("owner", "archive-card-tool", 1);
  const onWall = await homeItem(owner, "archive-card-tool-1");
  assert.ok(onWall);
  const archived = await fetch(serverUrl(`/collections/${onWall.id}/archive`), {
    method: "POST",
    headers: { cookie: owner },
    redirect: "manual",
  });
  assert.equal(archived.status, 303);
  const item = (await settingsOf(owner)).archived.find(
    (entry: { name: string }) => entry.name === "archive-card-tool-1"
  );
  assert.ok(item, "归档的收藏出现在设置的「已归档」里");
  assert.equal(item.owner, "example");
  assert.ok(item.one, "一句话照样带上");
  assert.equal(item.rid, onWall.rid, "按同一个仓库编号画星图");

  const html = await (
    await fetch(serverUrl("/settings"), { headers: { cookie: owner } })
  ).text();
  assert.match(html, /\/assets\/constellation\.css/u);
  assert.match(html, /<form id="logout" action="\/logout" method="post"/u);
  assert.match(
    html,
    /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/u,
    "让页面能避开手机底部的横条"
  );
});
