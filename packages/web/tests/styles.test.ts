import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { serverUrl } from "./fake-site.ts";

// 大样式表拆成几段，网站启动时按编号拼回一份。样式谁在后面谁说了算：
// 少一段、编号重了或者一段没写完整，页面不会报错，只会悄悄变样，所以在这里钉住。

for (const name of ["home", "settings", "app"]) {
  test(`${name}.css 的几段：编号连着、每段自己完整，网站给的就是按编号拼起来的那一份`, async () => {
    const folder = new URL(`../public/styles/${name}/`, import.meta.url);
    const files = readdirSync(folder).sort();
    assert.ok(files.length > 1);
    files.forEach((file, index) => {
      const number = String(index + 1).padStart(2, "0");
      assert.match(file, new RegExp(`^${number}-[a-z-]+\\.css$`, "u"));
    });
    const pieces = files.map((file) =>
      readFileSync(new URL(file, folder), "utf8")
    );
    for (const [index, piece] of pieces.entries()) {
      const rules = piece.replace(/\/\*[\s\S]*?\*\//gu, "");
      assert.equal(
        rules.split("{").length,
        rules.split("}").length,
        `${files[index]} 的花括号没有配对`
      );
    }
    const served = await fetch(serverUrl(`/assets/${name}.css`));
    assert.match(served.headers.get("content-type") ?? "", /text\/css/u);
    assert.equal(await served.text(), pieces.join("\n"));
  });
}
