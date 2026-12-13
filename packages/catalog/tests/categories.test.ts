import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { openCatalog } from "../index.ts";
import {
  catalog,
  directory,
  resolveUserOrThrow,
  saveCollection,
  saveCollectionFor,
  store,
} from "./fixtures.ts";

test("初始分类稳定，新增和改名拒绝空值与重复", () => {
  assert.deepEqual(
    catalog
      .listCategories()
      .slice(0, 3)
      .map((category) => category.name),
    ["AI 与智能工具", "开发与编程", "设计与创作"]
  );
  const category = catalog.addCategory("  阅读 工具  ");
  assert.equal(category.name, "阅读 工具");
  assert.throws(() => catalog.addCategory("阅读 工具"), /已存在/);
  assert.throws(() => catalog.renameCategory(category.id, "  "), /不能为空/);
  assert.equal(
    catalog.renameCategory(category.id, "阅读与收藏").name,
    "阅读与收藏"
  );
});

test("人工可建立两级分类，一级筛选自动包含子分类", () => {
  const child = catalog.addCategory("前端开发", "development");
  assert.equal(child.parentId, "development");
  assert.throws(
    () => catalog.addCategory("组件库", child.id),
    /最多只能有两级/
  );
  saveCollection({
    id: 103,
    owner: "tools",
    name: "frontend",
    description: "frontend helper",
    language: "TypeScript",
    categoryId: child.id,
    oneLine: "帮助开发者快速搭建网页界面",
    usageTags: ["前端开发"],
    techTags: ["TypeScript"],
    stars: 30,
  });
  assert.deepEqual(
    catalog
      .searchCollections({ categoryId: "development", sort: "recent" })
      .map((item) => item.repository.name),
    ["frontend"]
  );
});

test("使用中的分类必须迁移后才能停用", () => {
  saveCollection({
    id: 101,
    owner: "tools",
    name: "writer",
    description: "writing helper",
    language: "TypeScript",
    categoryId: "content",
    oneLine: "帮助创作者整理长文章",
    usageTags: ["内容创作", "知识管理"],
    techTags: ["TypeScript", "Node.js"],
    stars: 20,
  });
  assert.throws(() => catalog.disableCategory("content"), /迁移目标/);
  catalog.disableCategory("content", "learning");
  assert.equal(
    catalog.listCategories().find((category) => category.id === "content")
      ?.enabled,
    false
  );
  assert.equal(catalog.findByRepositoryId(101)?.category.id, "learning");
});

test("AI 分类建议可以忽略或采纳为用户分类", () => {
  const first = catalog.recordCategorySuggestion("  开发者 教育  ");
  const duplicate = catalog.recordCategorySuggestion("开发者 教育");
  assert.equal(first.id, duplicate.id);
  assert.equal(catalog.listCategorySuggestions().length, 1);
  const adopted = catalog.adoptCategorySuggestion(first.id);
  assert.equal(adopted.name, "开发者 教育");
  assert.equal(catalog.listCategorySuggestions().length, 0);

  const ignored = catalog.recordCategorySuggestion("命令行美化");
  catalog.ignoreCategorySuggestion(ignored.id);
  assert.equal(catalog.listCategorySuggestions().length, 0);
});

test("分类说明：每个分类可以写几句说明告诉 AI 什么样的项目放这里，最多 200 字，各人互不影响", () => {
  const writer = store.forUser(resolveUserOrThrow(store, 13, "note-writer").id);
  const other = store.forUser(resolveUserOrThrow(store, 14, "note-other").id);
  const skills = writer
    .listCategories()
    .find((category) => category.id === "skills");
  assert.equal(skills?.note, "", "默认没有说明");

  const saved = writer.setCategoryNote(
    "skills",
    "  凡是给 AI 助手用的技能包，不管什么领域，一律放这里。  "
  );
  assert.equal(
    saved.note,
    "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。"
  );
  assert.equal(
    writer.listCategories().find((category) => category.id === "skills")?.note,
    "凡是给 AI 助手用的技能包，不管什么领域，一律放这里。"
  );
  assert.equal(
    other.listCategories().find((category) => category.id === "skills")?.note,
    "",
    "别人的同名分类不受影响"
  );
  assert.throws(
    () => writer.setCategoryNote("skills", "长".repeat(201)),
    /分类说明最多 200 字/u
  );
  assert.equal(
    writer.setCategoryNote("skills", "   ").note,
    "",
    "清空就是没有说明"
  );
  assert.throws(() => writer.setCategoryNote("no-such", "说明"), /分类不存在/u);
});

test("删除分类会把里面的收藏挪到「其他」，兜底分类本身删不掉", () => {
  const owner = store.forUser(resolveUserOrThrow(store, 9, "mover").id);
  const empty = owner.addCategory("空分类");
  owner.deleteCategory(empty.id);
  assert.equal(
    owner.listCategories().some((item) => item.id === empty.id),
    false,
    "空分类直接删掉"
  );

  const parent = owner.addCategory("有子分类的");
  owner.addCategory("子分类", parent.id);
  assert.throws(
    () => owner.deleteCategory(parent.id),
    /还有子分类/,
    "有子分类时拒绝删除并说明原因"
  );

  saveCollectionFor(owner, {
    id: 8001,
    owner: "m",
    name: "movable",
    description: "可移动",
    language: "Go",
    categoryId: "development",
    oneLine: "用来验证换分类",
    usageTags: ["测试"],
    techTags: ["Go"],
    stars: 1,
  });
  const collectionId = owner.findByRepositoryId(8001)?.id ?? 0;

  owner.deleteCategory("development");
  assert.equal(
    owner.listCategories().some((item) => item.id === "development"),
    false,
    "分类删掉了"
  );
  assert.equal(
    owner.getCollection(collectionId)?.category.id,
    "other",
    "里面的收藏挪到了「其他」，一条都没丢"
  );

  assert.throws(
    () => owner.deleteCategory("other"),
    /不能删除/,
    "兜底分类本身不能删，否则下次删分类就没地方放了"
  );

  const moved = owner.setCollectionCategory(collectionId, "design");
  assert.equal(moved.category.id, "design");
  assert.throws(
    () => owner.setCollectionCategory(collectionId, "不存在的分类"),
    /目标分类不存在/
  );

  owner.disableCategory("other");
  const doomed = owner.addCategory("没处安放");
  saveCollectionFor(owner, {
    id: 8002,
    owner: "m",
    name: "stuck",
    description: "无处安放",
    language: "Go",
    categoryId: doomed.id,
    oneLine: "验证兜底分类停用时的提示",
    usageTags: ["测试"],
    techTags: ["Go"],
    stars: 1,
  });
  assert.throws(
    () => owner.deleteCategory(doomed.id),
    /「其他」分类已停用.*请先在设置页重新启用它/,
    "兜底分类被停用时说清楚为什么删不了"
  );
});

test("停用的普通分类和兜底分类可以重新启用，且遵守父子约束、幂等性与多用户隔离", () => {
  const store = openCatalog(path.join(directory, "enable-category.sqlite"));
  try {
    const alice = store.forUser(resolveUserOrThrow(store, 401, "alice").id);
    const bob = store.forUser(resolveUserOrThrow(store, 402, "bob").id);

    // 1. 普通一级分类停用后再重新启用，重复启用幂等
    const custom = alice.addCategory("临时分类");
    alice.disableCategory(custom.id);
    assert.equal(
      alice.listCategories().find((item) => item.id === custom.id)?.enabled,
      false
    );
    const reenabled = alice.enableCategory(custom.id);
    assert.equal(reenabled.enabled, true);
    assert.equal(
      alice.listCategories().find((item) => item.id === custom.id)?.enabled,
      true
    );
    assert.equal(
      alice.enableCategory(custom.id).enabled,
      true,
      "已启用分类重复启用应保持安全幂等"
    );

    // 2. 兜底分类「其他」停用后删除其他分类报错，重新启用后恢复正常
    alice.disableCategory("other");
    const toDelete = alice.addCategory("待迁移分类");
    saveCollectionFor(alice, {
      id: 9001,
      owner: "m",
      name: "recover-other",
      description: "验证重新启用兜底分类后的迁移",
      language: "TypeScript",
      categoryId: toDelete.id,
      oneLine: "验证重新启用兜底分类",
      usageTags: ["测试"],
      techTags: ["TypeScript"],
      stars: 5,
    });
    const collectionId = alice.findByRepositoryId(9001)?.id ?? 0;
    assert.ok(collectionId > 0);
    assert.throws(
      () => alice.deleteCategory(toDelete.id),
      /「其他」分类已停用.*请先在设置页重新启用它/
    );
    const otherRestored = alice.enableCategory("other");
    assert.equal(otherRestored.id, "other");
    assert.equal(otherRestored.enabled, true);
    alice.deleteCategory(toDelete.id);
    assert.equal(
      alice.getCollection(collectionId)?.category.id,
      "other",
      "重新启用「其他」后删除分类可正常将收藏迁移到「其他」"
    );

    // 3. 父子层级约束：父分类停用时禁止直接启用子分类，先启用父分类再启用子分类成功
    const parent = alice.addCategory("父分类");
    const child = alice.addCategory("子分类", parent.id);
    alice.disableCategory(child.id);
    alice.disableCategory(parent.id);
    assert.throws(
      () => alice.enableCategory(child.id),
      /请先启用父分类/,
      "父分类停用时不得启用子分类"
    );
    assert.equal(
      alice.listCategories().find((item) => item.id === child.id)?.enabled,
      false
    );
    alice.enableCategory(parent.id);
    const enabledChild = alice.enableCategory(child.id);
    assert.equal(enabledChild.enabled, true);

    // 4. 多用户隔离与无效 ID
    const bobPrivate = bob.addCategory("仅乙可见");
    bob.disableCategory(bobPrivate.id);
    assert.throws(
      () => alice.enableCategory(bobPrivate.id),
      /分类不存在/,
      "不能启用其他用户的分类"
    );
    assert.equal(
      bob.listCategories().find((item) => item.id === bobPrivate.id)?.enabled,
      false,
      "跨用户调用不得改变他人分类状态"
    );
    bob.disableCategory("other");
    alice.enableCategory("other");
    assert.equal(
      bob.listCategories().find((item) => item.id === "other")?.enabled,
      false,
      "同名默认分类按用户隔离，互不影响"
    );
    assert.throws(
      () => alice.enableCategory("no-such-category"),
      /分类不存在/,
      "不存在的分类 ID 应明确报错"
    );
  } finally {
    store.close();
  }
});
