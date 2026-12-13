import assert from "node:assert/strict";
import { test } from "node:test";

import { openCatalog } from "../../catalog/index.ts";
import { databasePath, fake, serverOrigin, serverUrl } from "./fake-site.ts";
import {
  beginLogin,
  collectRepository,
  cookiePair,
  countOccurrences,
  ensureMainCollection,
  escapeRegex,
  homeItem,
  login,
  loginAs,
  requiredMatch,
  seedCollections,
  settingsOf,
} from "./visitor.ts";

test("好朋友的收藏只显示别人公开的、且自己还没收藏过的项目", async () => {
  const ownerCookie = await login();
  await ensureMainCollection(ownerCookie);

  fake.githubLogin = "sharer";
  fake.githubUserId = 66;
  const friendCookie = cookiePair(
    (
      await fetch(
        serverUrl(
          `/auth/github/callback?code=sharer&state=${await beginLogin()}`
        ),
        { redirect: "manual" }
      )
    ).headers.get("set-cookie")
  );
  // 朋友收藏一个站主也有的仓库，再收藏一个站主没有的
  await collectRepository(
    friendCookie,
    "https://github.com/openai/openai-node"
  );
  await collectRepository(
    friendCookie,
    "https://github.com/example/error-tool"
  );

  fake.githubLogin = "owner";
  fake.githubUserId = 42;
  const friendsPage = await (
    await fetch(serverUrl("/friends"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.match(friendsPage, /error-tool/, "朋友独有的收藏出现在这里");
  assert.doesNotMatch(
    friendsPage,
    /openai-node/,
    "站主自己已经收藏过的仓库不再重复展示"
  );
  assert.match(friendsPage, /我也收藏/);

  // 朋友把分享关掉，页面立刻空了
  await fetch(serverUrl("/settings/sharing"), {
    method: "POST",
    headers: {
      cookie: friendCookie,
      "content-type": "application/x-www-form-urlencoded",
      origin: serverOrigin(),
    },
    body: new URLSearchParams({ shared: "0" }),
    redirect: "manual",
  });
  const afterOptOut = await (
    await fetch(serverUrl("/friends"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.doesNotMatch(afterOptOut, /error-tool/);
  assert.match(afterOptOut, /还没有人公开收藏/);
});

test("好朋友的收藏和归档也用同一种卡片，各自原来的按钮还在", async () => {
  const ownerCookie = await login();
  const store = openCatalog(databasePath);
  const wasOpen = store.isRegistrationOpen();
  store.setRegistrationOpen(true);
  const friend = store.resolveUser({
    githubId: 140,
    login: "card-friend",
    name: "卡片朋友",
    avatarUrl: null,
  });
  store.setRegistrationOpen(wasOpen);
  assert.equal(friend.status, "ok");
  if (friend.status !== "ok") return;
  store.setSharesCollections(friend.user.id, true);
  store.close();
  seedCollections("card-friend", "friend-card-tool", 1);
  seedCollections("owner", "archive-card-tool", 1);

  const friends = await (
    await fetch(serverUrl("/friends?q=friend-card"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  const friendCard = cardWith(friends, "friend-card-tool-1");
  assert.match(
    friendCard,
    /class="cover-star tone-[a-z]+ card-cover" aria-hidden="true"><svg class="constellation"/u
  );
  assert.match(friendCard, /卡片朋友 收藏的/u);
  assert.match(friendCard, /我也收藏/u);
  assert.match(
    friendCard,
    /<h2><a href="https:\/\/github\.com\/example\/friend-card-tool-1"/u
  );
  const friendTag = requiredMatch(
    friendCard,
    /<a class="tag" href="(\/friends\?[^"]+)"/u
  );
  assert.equal(
    [...new URL(htmlDecode(friendTag), serverUrl("/")).searchParams].length,
    1,
    "好朋友页的标签只按这一个标签筛"
  );
  assert.doesNotMatch(friendCard, /data-collection-id/u, "别人的收藏不能拖");

  const onWall = await homeItem(ownerCookie, "archive-card-tool-1");
  const collectionId = onWall?.id;
  assert.ok(collectionId);
  const archived = await fetch(
    serverUrl(`/collections/${collectionId}/archive`),
    {
      method: "POST",
      headers: { cookie: ownerCookie },
      redirect: "manual",
    }
  );
  assert.equal(archived.status, 303);
  const settings = await settingsOf(ownerCookie);
  const archivedItem = settings.archived.find(
    (item: { name: string }) => item.name === "archive-card-tool-1"
  );
  assert.ok(archivedItem, "归档的收藏出现在设置的「已归档」里");
  assert.equal(archivedItem.owner, "example");
  assert.ok(archivedItem.one, "一句话照样带上");
  assert.equal(
    archivedItem.rid,
    onWall.rid,
    "已归档按同一个仓库编号画星图，和首页是同一张"
  );
  const settingsHtml = await (
    await fetch(serverUrl("/settings"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.match(settingsHtml, /\/assets\/constellation\.css/u);
});

export function htmlDecode(value: string): string {
  return value.replaceAll("&amp;", "&");
}

test("好朋友页的标签面板按全部公开收藏数次数，点了在好朋友页里筛（首页不再有标签面板）", async () => {
  const store = openCatalog(databasePath);
  const wasOpen = store.isRegistrationOpen();
  store.setRegistrationOpen(true);
  const created = store.resolveUser({
    githubId: 160,
    login: "tag-counter",
    name: null,
    avatarUrl: null,
  });
  store.setRegistrationOpen(wasOpen);
  store.close();
  assert.equal(created.status, "ok");
  seedCollections("tag-counter", "write-tool", 3, {
    usage: ["写作"],
    tech: ["Go"],
  });
  seedCollections("tag-counter", "translate-tool", 2, {
    // 故意把「排版」写在「翻译」前面：次数一样时要靠按名字排才对得上
    usage: ["排版", "翻译", "写作"],
    tech: ["Rust"],
  });
  seedCollections("tag-counter", "draw-tool", 1, {
    usage: ["绘图"],
    tech: ["Go"],
  });
  const cookie = await loginAs("tag-counter", 160);
  const panel = async (path: string, query = "") =>
    (
      await fetch(serverUrl(`${path}?${query}`), {
        headers: { cookie, "x-hotgithub-partial": "tags" },
      })
    ).text();
  const options = (html: string, kind: "usageTag" | "techTag") =>
    [
      ...requiredMatch(
        html,
        new RegExp(
          `(<section class="tag-filter-section" data-kind="${kind}">[\\s\\S]*?</section>)`,
          "u"
        )
      ).matchAll(
        /<a class="tag-option([^"]*)" href="([^"]+)"[^>]*>([^<]+)<span class="tag-option-count">(\d+)<\/span>/gu
      ),
    ].map((match) => ({
      selected: (match[1] ?? "").includes("is-selected"),
      href: htmlDecode(match[2] ?? ""),
      label: (match[3] ?? "").trim(),
      count: Number(match[4]),
    }));

  // 好朋友页：面板按全部公开收藏统计，筛得一个不剩时标签也还在
  const sharerStore = openCatalog(databasePath);
  sharerStore.setRegistrationOpen(true);
  const sharer = sharerStore.resolveUser({
    githubId: 161,
    login: "tag-sharer",
    name: null,
    avatarUrl: null,
  });
  sharerStore.setRegistrationOpen(wasOpen);
  assert.equal(sharer.status, "ok");
  if (sharer.status === "ok") {
    sharerStore.setSharesCollections(sharer.user.id, true);
  }
  sharerStore.close();
  seedCollections("tag-sharer", "shared-tag-tool", 2, {
    usage: ["共享独有标签"],
    tech: ["Elixir"],
  });
  const friendsPanel = await panel(
    "/friends",
    "q=%E6%B2%A1%E6%9C%89%E8%BF%99%E7%A7%8D%E9%A1%B9%E7%9B%AE"
  );
  const shared = options(friendsPanel, "usageTag").find(
    ({ label }) => label === "共享独有标签"
  );
  assert.equal(shared?.count, 2, "好朋友页按全部公开收藏数次数");
  assert.match(shared?.href ?? "", /^\/friends\?/u, "点了在好朋友页里筛选");
});

test("手机框架：首页以外的页面都有底部导航，当前页标出来；顶栏搜索按钮能找到搜索框；设置页能退出登录", async () => {
  const ownerCookie = await login();
  await ensureMainCollection(ownerCookie);
  // 首页和设置页换成了自己的顶栏（我的 / 朋友 / 头像菜单），这里查的是其余各页
  const pages: Array<[string, string]> = [["/friends", "/friends"]];
  for (const [path, current] of pages) {
    const html = await (
      await fetch(serverUrl(path), { headers: { cookie: ownerCookie } })
    ).text();
    const tabbar = requiredMatch(
      html,
      /(<nav class="mobile-tabbar"[\s\S]*?<\/nav>)/u
    );
    const links = [...tabbar.matchAll(/<a [^>]*href="([^"]+)"/gu)].map(
      (match) => match[1]
    );
    assert.deepEqual(
      links,
      ["/", "/friends", "/settings#/sync", "/settings#/archive", "/settings"],
      `${path} 的底部导航五项齐全`
    );
    assert.match(
      tabbar,
      new RegExp(
        `<a [^>]*href="${escapeRegex(current)}"[^>]*aria-current="page"`,
        "u"
      ),
      `${path} 的底部导航标出当前页`
    );
    assert.equal(countOccurrences(tabbar, 'aria-current="page"'), 1);
    const searchHref = path === "/friends" ? "/friends#search" : "/#search";
    assert.match(
      html,
      new RegExp(
        `<a class="[^"]*\\bmobile-search\\b[^"]*" href="${escapeRegex(searchHref)}"`,
        "u"
      ),
      `${path} 的顶栏有搜索按钮，好朋友页搜好朋友的`
    );
  }

  const home = await (
    await fetch(serverUrl("/"), { headers: { cookie: ownerCookie } })
  ).text();
  assert.match(
    home,
    /<input class="finder-input" id="q"/u,
    "搜索按钮的落点就是输入框"
  );

  const settings = await (
    await fetch(serverUrl("/settings"), {
      headers: { cookie: ownerCookie },
    })
  ).text();
  assert.match(
    settings,
    /<form id="logout" action="\/logout" method="post"/u,
    "设置页里能退出登录"
  );
  assert.match(
    settings,
    /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/u,
    "让页面能避开手机底部的横条"
  );
});

/** 取出页面里某个项目的那张卡片 */
function cardWith(html: string, name: string): string {
  const title = new RegExp(
    `<h2>(?:<a [^>]*>)?${escapeRegex(name)}(?:</a>)?</h2>`,
    "u"
  );
  const card = html
    .split('<article class="collection-card')
    .slice(1)
    .find((part) => title.test(part));
  assert.ok(card, `页面里找不到 ${name} 的卡片`);
  return card.split("</article>")[0] ?? "";
}
