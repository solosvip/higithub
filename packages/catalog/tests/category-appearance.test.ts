import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { categoryColors, openCatalog } from "../index.ts";
import { directory, resolveUserOrThrow } from "./fixtures.ts";

test("默认分类自带颜色和图标，新建分类没指定时自动配一个用得最少的颜色", async () => {
  const fresh = openCatalog(path.join(directory, "appearance.sqlite"));
  const mine = fresh.forUser(resolveUserOrThrow(fresh, 301, "colorful").id);
  const byId = Object.fromEntries(
    mine.listCategories().map((category) => [category.id, category])
  );
  assert.equal(byId["ai-tools"]?.color, "violet");
  assert.equal(byId["ai-tools"]?.icon, "sparkles");
  assert.equal(byId["development"]?.color, "blue");
  assert.equal(byId["other"]?.color, "gray");
  assert.equal(byId["other"]?.icon, "folder");
  assert.equal(
    new Set(mine.listCategories().map((category) => category.color)).size,
    mine.listCategories().length,
    "默认分类之间颜色不重复"
  );

  const added = mine.addCategory("播客");
  assert.ok(categoryColors.includes(added.color), "自动配的颜色来自色板");
  assert.equal(added.icon, "folder");

  const chosen = mine.addCategory("游戏", undefined, {
    color: "pink",
    icon: "play",
  });
  assert.equal(chosen.color, "pink");
  assert.equal(chosen.icon, "play");

  const iconOnly = mine.addCategory("音乐", undefined, { icon: "music" });
  assert.ok(categoryColors.includes(iconOnly.color), "只选图标时颜色自动配");
  assert.equal(iconOnly.icon, "music");
  const colorOnly = mine.addCategory("图片", undefined, { color: "red" });
  assert.equal(colorOnly.color, "red");
  assert.equal(colorOnly.icon, "folder", "只选颜色时图标用文件夹");

  const suggestion = mine.recordCategorySuggestion("游戏引擎");
  const adopted = mine.adoptCategorySuggestion(suggestion.id);
  assert.ok(categoryColors.includes(adopted.color), "采纳 AI 建议也自动配色");
  assert.equal(adopted.icon, "folder");
  fresh.close();
});

test("分类颜色图标可以修改，只能选色板和图标集里的，各人互不影响", () => {
  const fresh = openCatalog(path.join(directory, "appearance-edit.sqlite"));
  const alice = fresh.forUser(resolveUserOrThrow(fresh, 311, "alice").id);
  const bob = fresh.forUser(resolveUserOrThrow(fresh, 312, "bob").id);

  const changed = alice.setCategoryAppearance("ai-tools", {
    color: "teal",
    icon: "globe",
  });
  assert.deepEqual([changed.color, changed.icon], ["teal", "globe"]);
  const aliceAi = alice.listCategories().find((c) => c.id === "ai-tools");
  assert.deepEqual([aliceAi?.color, aliceAi?.icon], ["teal", "globe"]);
  const bobAi = bob.listCategories().find((c) => c.id === "ai-tools");
  assert.deepEqual([bobAi?.color, bobAi?.icon], ["violet", "sparkles"]);

  assert.throws(
    () =>
      alice.setCategoryAppearance("ai-tools", {
        color: "#ff0000" as never,
        icon: "globe",
      }),
    /颜色不在色板里/
  );
  assert.throws(
    () =>
      alice.setCategoryAppearance("ai-tools", {
        color: "teal",
        icon: "rocket" as never,
      }),
    /图标不在图标集里/
  );
  assert.throws(
    () =>
      alice.setCategoryAppearance("no-such", { color: "teal", icon: "globe" }),
    /分类不存在/
  );
  fresh.close();
});

test("老数据库升级后，分类按编号或名字配上默认颜色图标，其余自动配色", () => {
  const upgradePath = path.join(directory, "before-appearance.sqlite");
  const before = openCatalog(upgradePath);
  const veteran = before.forUser(resolveUserOrThrow(before, 321, "veteran").id);
  // 老站主当年没有 SKILL / 提示词 这两个默认分类，是自己建的（编号是随机码）
  veteran.deleteCategory("skills");
  veteran.deleteCategory("prompts");
  const skill = veteran.addCategory("SKILL");
  const prompts = veteran.addCategory("提示词");
  const podcast = veteran.addCategory("播客");
  before.close();

  // 退回到没有颜色图标的 v5 结构
  const raw = new DatabaseSync(upgradePath);
  raw.exec(`
    ALTER TABLE categories DROP COLUMN color;
    ALTER TABLE categories DROP COLUMN icon;
    ALTER TABLE categories DROP COLUMN note;
    UPDATE app_metadata SET value = '5' WHERE key = 'schema_version';
  `);
  raw.close();

  const after = openCatalog(upgradePath);
  const user = after.listUsers().find((u) => u.login === "veteran");
  const byId = Object.fromEntries(
    after
      .forUser(user?.id ?? "")
      .listCategories()
      .map((category) => [category.id, category])
  );
  assert.deepEqual(
    [byId["ai-tools"]?.color, byId["ai-tools"]?.icon],
    ["violet", "sparkles"],
    "默认分类按编号配"
  );
  assert.deepEqual(
    [byId[skill.id]?.color, byId[skill.id]?.icon],
    ["indigo", "puzzle"],
    "自建的 SKILL 按名字配"
  );
  assert.deepEqual(
    [byId[prompts.id]?.color, byId[prompts.id]?.icon],
    ["teal", "chat"],
    "自建的提示词按名字配"
  );
  assert.ok(categoryColors.includes(byId[podcast.id]?.color ?? ("" as never)));
  assert.equal(byId[podcast.id]?.icon, "folder", "其余自建分类自动配色");
  assert.equal(byId[skill.id]?.note, "", "老分类补上空的分类说明");

  const check = new DatabaseSync(upgradePath, { readOnly: true });
  assert.equal(
    check
      .prepare("SELECT value FROM app_metadata WHERE key = 'schema_version'")
      .get()?.value,
    "8"
  );
  check.close();
  after.close();
});
