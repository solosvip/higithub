import assert from "node:assert/strict";
import { test } from "node:test";

import { categoryColors } from "../../catalog/index.ts";
import { serverUrl } from "./fake-site.ts";
import {
  countOccurrences,
  ensureMainCollection,
  homeData,
  login,
  loginAs,
  readHomeData,
  requiredMatch,
  settingsPost,
} from "./visitor.ts";

test("首页带着旧的筛选参数打开也照常给出全部收藏，找和筛都在浏览器里做", async () => {
  const sessionCookie = await login();
  await ensureMainCollection(sessionCookie);
  const response = await fetch(
    serverUrl("/?q=不存在的用途&categoryId=ai-tools&sort=stars&view=list"),
    { headers: { cookie: sessionCookie } }
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  const data = readHomeData(html);
  assert.ok(data.items.length > 0, "数据不随网址上的条件变，条件由页面脚本读");
  assert.ok(data.categories.some((category) => category.id === "ai-tools"));
  // 首页不再有排序、语言、视图切换和左侧分类栏
  assert.doesNotMatch(html, /name="sort"|name="language"|view-toggle|sidebar/u);
  assert.match(html, /id="q"/u);
  assert.match(
    html,
    /<script type="module" src="\/assets\/[a-z0-9]+\/home\/main\.js">/u
  );
});

test("色板里的每个颜色在设计令牌和样式表里都有对应", async () => {
  const tokens = await (await fetch(serverUrl("/assets/tokens.css"))).text();
  const styles = await (await fetch(serverUrl("/assets/app.css"))).text();
  const paper = await (await fetch(serverUrl("/assets/paper.css"))).text();
  for (const color of categoryColors) {
    assert.match(tokens, new RegExp(`--colors-category-${color}:`), color);
    assert.match(styles, new RegExp(`\\.tone-${color}\\b`), color);
    assert.match(paper, new RegExp(`\\.tone-${color}\\b`), `首页 ${color}`);
  }
  // 反过来：规范里增删了颜色，代码里的色板名单也得跟着改，否则这里报错
  const tokenColors = [...tokens.matchAll(/--colors-category-([a-z]+):/gu)].map(
    (match) => match[1]
  );
  assert.deepEqual(tokenColors.sort(), [...categoryColors].sort());
});

test("封面图片层垫着不透明的白纸：带透明区域的图不会透出底下的星图", async () => {
  const tokens = await (await fetch(serverUrl("/assets/tokens.css"))).text();
  assert.match(
    tokens,
    /--colors-paper-raised: #[\da-f]{6};/iu,
    "纸色本身不透明"
  );
  // 首页的墙和预览栏用 home.css，朋友页、归档页的卡片用 app.css
  for (const file of ["home.css", "app.css"]) {
    const styles = await (await fetch(serverUrl(`/assets/${file}`))).text();
    const rule = /^\.cover-photo \{[^}]*\}/mu.exec(styles)?.[0] ?? "";
    assert.match(
      rule,
      /\n {2}background: var\(--colors-paper-raised\);/u,
      file
    );
  }
});

test("首页把本人在用的收藏整份嵌进页面：预览栏要的内容都在，脚本、样式、字体由本站给", async () => {
  const ownerCookie = await login();
  await ensureMainCollection(ownerCookie);
  const response = await fetch(serverUrl("/"), {
    headers: { cookie: ownerCookie },
  });
  const html = await response.text();
  const data = readHomeData(html);
  const item = data.items.find((entry) => entry.name === "openai-node");
  assert.ok(item);
  assert.equal(item.owner, "openai");
  assert.equal(item.lang, "TypeScript");
  assert.equal(item.url, "https://github.com/openai/openai-node");
  assert.ok(item.one.length > 0);
  assert.ok(Date.parse(item.at) > 0);
  assert.equal(data.viewer.isOwner, true);
  // 页面架子：输入框、分类条、时间轴、封面墙、预览栏，脚本和样式都是本站的
  for (const id of [
    "q",
    "cats",
    "subcats",
    "timeline",
    "wall",
    "inspector",
    "me",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`, "u"), id);
  }
  assert.match(html, /href="\/assets\/paper\.css\?v=/u);
  assert.match(html, /href="\/assets\/home\.css\?v=/u);
  assert.doesNotMatch(html, / style(?==")/u, "页面安全策略不许写行内样式");
  // 收藏里就算写了 </script> 也关不掉数据那一段
  assert.equal(
    countOccurrences(html, "</script>"),
    2,
    "只有模块脚本和数据两段"
  );

  // 首页脚本按版本号地址给，互相引用的模块一起换
  const version = requiredMatch(
    html,
    /src="\/assets\/([a-z0-9]+)\/home\/main\.js"/u
  );
  for (const name of ["main", "search", "timecue", "wall", "inspector"]) {
    const script = await fetch(serverUrl(`/assets/${version}/home/${name}.js`));
    assert.equal(script.status, 200, name);
    assert.match(script.headers.get("content-type") ?? "", /javascript/u);
    assert.match(script.headers.get("cache-control") ?? "", /immutable/u);
  }
  const font = await fetch(serverUrl("/assets/fonts/Geist-latin.woff2"));
  assert.equal(font.status, 200);
  assert.equal(font.headers.get("content-type"), "font/woff2");
  assert.equal(
    (
      await fetch(serverUrl(`/assets/${version}/home/nope.js`), {
        headers: { cookie: ownerCookie },
      })
    ).status,
    404
  );
});

test("首页头像菜单：两个开关的状态跟着设置走；「允许新朋友加入」和朋友人数只给管理员", async () => {
  const ownerCookie = await login();
  const before = await homeData(ownerCookie);
  assert.equal(typeof before.share, "boolean");
  assert.equal(typeof before.join, "boolean", "管理员看得到加入开关");
  assert.equal(typeof before.friends, "number");
  const flipped = await settingsPost(ownerCookie, "/settings/sharing", [
    ["shared", before.share ? "0" : "1"],
  ]);
  assert.equal(flipped.status, 200, "菜单里拨开关拿到的是 JSON，不跳页");
  assert.equal((await homeData(ownerCookie)).share, !before.share);
  await settingsPost(ownerCookie, "/settings/sharing", [
    ["shared", before.share ? "1" : "0"],
  ]);

  const friendCookie = await loginAs("menu-friend", 331);
  const friend = await homeData(friendCookie);
  assert.equal(friend.viewer.isOwner, false);
  assert.equal(friend.join, null, "不是管理员的看不到加入开关");
  assert.equal(friend.friends, null);
  const refused = await settingsPost(friendCookie, "/settings/registration", [
    ["open", "1"],
  ]);
  assert.equal(refused.status, 403);
});
