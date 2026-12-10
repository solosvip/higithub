import assert from "node:assert/strict";
import { test } from "node:test";

import {
  constellation,
  constellationShape,
  starCover,
} from "../constellation.ts";

// 星图：项目没有图片封面时的兜底。页面上好不好看靠截图和人工验收，这里钉住「每个项目一张、每次一样」。

// 渐变编号是为了同一页里不撞，和形状无关；比较前去掉
const withoutIds = (svg: string) => svg.replace(/cst\d+/gu, "cst");

test("同一个项目每次画出来的星图都一样", () => {
  const seed = 1266797999;
  assert.deepEqual(constellationShape(seed), constellationShape(seed));
  const once = constellation(seed, { name: "tool", owner: "acme" });
  const again = constellation(seed, { name: "tool", owner: "acme" });
  assert.notEqual(once, again, "同一页里出现两次时，渐变编号不撞");
  assert.equal(withoutIds(once), withoutIds(again));
});

test("不同项目的星图不一样：一千个相邻编号画出来没有两张相同", () => {
  const seen = new Set<string>();
  for (let seed = 1_000_000; seed < 1_001_000; seed += 1) {
    const shape = constellationShape(seed);
    assert.ok(shape.stars.length >= 5, "至少 5 颗星");
    for (const star of shape.stars) {
      assert.ok(star.x >= 0 && star.x <= 400 && star.y >= 0 && star.y <= 200);
    }
    seen.add(JSON.stringify(shape.line));
  }
  assert.equal(seen.size, 1000);
});

test("星图写上项目名和作者，名字里的尖括号、引号不会变成页面代码；颜色只来自分类色", () => {
  const svg = constellation(42, { name: '<b>"x"</b>', owner: "a&b" });
  assert.match(svg, /&lt;b&gt;&quot;x&quot;&lt;\/b&gt;/u);
  assert.match(svg, /a&amp;b/u);
  // 拼开写，免得样式检查把这一行当成内联样式
  const inlineStyle = new RegExp(`#[\\da-f]{3,8}\\b|${"sty"}le=`, "iu");
  assert.doesNotMatch(svg, inlineStyle, "不写死颜色、不写内联样式");
  assert.doesNotMatch(constellation(42), /<text/u, "登录页的装饰星图不写字");

  const cover = starCover(
    { seed: 42, name: "x", owner: "y", tone: "teal", mark: "<svg></svg>" },
    { className: "card-cover", photo: '<img class="cover-photo">' }
  );
  assert.match(
    cover,
    /^<div class="cover-star tone-teal card-cover" aria-hidden="true"><svg class="constellation"[\s\S]*<span class="cst-mark"><svg><\/svg><\/span><img class="cover-photo"><\/div>$/u,
    "图片封面盖在星图上面，打不开时露出星图"
  );
  assert.match(
    starCover({ seed: 1, name: "x", owner: "y", tone: '" onload="x' }),
    /class="cover-star tone-gray"/u,
    "认不出的分类色按灰色画"
  );
});
