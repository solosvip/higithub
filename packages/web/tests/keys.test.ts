import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { fromIme, isEnter } from "../finder.ts";

// 回车键：中文输入法拼字时按的回车只是在选字，不能当成「确定」。
// 这一点出错时页面不报错，只有用输入法打字的人才会撞上（拼音没打完就被存成名字），
// 所以既测判断本身，也扫一遍网页脚本，拦下新写的、没用统一判断的回车。

const key = (fields: Partial<KeyboardEvent>) => fields as KeyboardEvent;

test("回车键：普通回车算，输入法拼字时的回车不算（含 Safari 先结束拼字再发回车的情况）", () => {
  assert.equal(isEnter(key({ key: "Enter", keyCode: 13 })), true);
  assert.equal(
    isEnter(key({ key: "Enter", keyCode: 229, isComposing: true })),
    false
  );
  // Safari：拼字已经结束、isComposing 是假，但这次回车的 keyCode 还是 229
  assert.equal(
    isEnter(key({ key: "Enter", keyCode: 229, isComposing: false })),
    false
  );
  assert.equal(isEnter(key({ key: "a", keyCode: 65 })), false);
  assert.equal(isEnter(key({ key: "Escape", keyCode: 27 })), false);
});

test("输入法按键：拼字中、或 keyCode 是 229 的都算，普通按键不算", () => {
  assert.equal(fromIme(key({ key: "Process", keyCode: 229 })), true);
  assert.equal(fromIme(key({ key: "Enter", isComposing: true })), true);
  assert.equal(fromIme(key({ key: "ArrowDown", keyCode: 40 })), false);
});

/** 网页脚本里直接拿按键和 "Enter" 比的地方。登记过理由的才允许，其余一律改用 isEnter */
const RAW_ENTER_ALLOWED = new Map<string, { count: number; why: string }>([
  [
    "app.js",
    {
      count: 1,
      why: "旧页面的普通脚本（不是模块，引不了 home/keys.js），只拦住回车提交整个表单，不确定任何东西",
    },
  ],
  [
    "home/keyboard.js",
    {
      count: 1,
      why: "墙上用空格或回车开关预览栏：焦点在封面上，不在输入框里，不会有输入法拼字",
    },
  ],
]);

test("网页脚本里「按回车就确定」都用统一的回车判断（新写的没用时这里拦下）", () => {
  const root = new URL("../public/", import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".js") && path !== "home/keys.js")
    .sort();
  const raw =
    /\bkey\s*===?\s*["']Enter["']|["']Enter["']\s*===?\s*[\w.]*key\b|\bcase\s+["']Enter["']\s*:/gu;
  const found = new Map<string, number>();
  for (const path of files) {
    const count = [...readFileSync(new URL(path, root), "utf8").matchAll(raw)]
      .length;
    if (count) found.set(path, count);
  }
  const allowed = new Map(
    [...RAW_ENTER_ALLOWED].map(([path, { count }]) => [path, count])
  );
  assert.deepEqual(
    found,
    allowed,
    '有地方直接比较了 "Enter"：改用 home/keys.js 的 isEnter；确实不需要时，在 RAW_ENTER_ALLOWED 里登记理由'
  );
});
