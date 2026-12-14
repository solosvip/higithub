import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { openCatalog } from "../index.ts";
import {
  catalog,
  directory,
  resolveUserOrThrow,
  saveCollection,
  saveCollectionFor,
  store,
  visitor,
} from "./fixtures.ts";

test("每个人有各自的分类树和收藏，同一个仓库两个人都能收藏", () => {
  const friend = store.forUser(resolveUserOrThrow(store, 2, "friend").id);
  friend.renameCategory("content", "朋友改过的分类");

  assert.equal(
    catalog.listCategories().find((item) => item.id === "content")?.name,
    "内容与媒体"
  );

  const shared = {
    id: 909,
    owner: "shared",
    name: "repo",
    description: "两个人都收藏",
    language: "Rust",
    categoryId: "development",
    oneLine: "两个人都会收藏的仓库",
    usageTags: ["共同"],
    techTags: ["Rust"],
    stars: 1,
  };
  saveCollection(shared);
  saveCollectionFor(friend, shared);

  assert.equal(catalog.findByRepositoryId(909)?.repository.name, "repo");
  assert.equal(friend.findByRepositoryId(909)?.repository.name, "repo");
  assert.equal(
    friend.listCollections().length,
    1,
    "朋友的收藏库里只有自己收藏的那一条"
  );
});

test("好朋友的收藏只在对方公开时可见，且去掉自己已有的仓库", () => {
  const friendUser = resolveUserOrThrow(store, 3, "sharer");
  const friend = store.forUser(friendUser.id);
  saveCollectionFor(friend, {
    id: 910,
    owner: "sharer",
    name: "only-theirs",
    description: "只有朋友收藏了",
    language: "Go",
    categoryId: "development",
    oneLine: "只有朋友收藏的仓库",
    usageTags: ["独有"],
    techTags: ["Go"],
    stars: 5,
  });
  saveCollectionFor(friend, {
    id: 909,
    owner: "shared",
    name: "repo",
    description: "两个人都收藏",
    language: "Rust",
    categoryId: "development",
    oneLine: "两个人都会收藏的仓库",
    usageTags: ["共同"],
    techTags: ["Rust"],
    stars: 1,
  });

  const me = resolveUserOrThrow(store, 1, "owner");
  const visible = store
    .listSharedCollections(me.id)
    .find((item) => item.owner.id === friendUser.id);
  assert.deepEqual(
    visible?.collections.map((item) => item.repository.name),
    ["only-theirs"],
    "我已经收藏过的仓库不再重复展示"
  );
  assert.equal(visible?.total, 2, "总数照算，好分清「没收藏」和「我都有了」");

  const theirs = friend.findByRepositoryId(910);
  assert.ok(theirs);
  assert.equal(
    store.canViewCollection(me.id, theirs.id),
    true,
    "对方公开时能看"
  );
  assert.equal(store.canViewCollection(friendUser.id, theirs.id), true);

  store.setSharesCollections(friendUser.id, false);
  assert.equal(
    store
      .listSharedCollections(me.id)
      .filter((item) => item.owner.id === friendUser.id).length,
    0,
    "关掉公开开关后对方的收藏立刻不可见"
  );
  assert.equal(
    store.canViewCollection(me.id, theirs.id),
    false,
    "关掉公开开关后单条也看不到"
  );
  assert.equal(
    store.canViewCollection(friendUser.id, theirs.id),
    true,
    "自己的总能看"
  );
  assert.equal(
    store.canViewCollection(me.id, 987_654),
    false,
    "不存在的看不到"
  );
});

test("关闭注册后新账号进不来，已注册账号仍可登录", () => {
  store.setRegistrationOpen(false);
  assert.equal(
    store.resolveUser({
      githubId: 999,
      login: "stranger",
      name: null,
      avatarUrl: null,
    }).status,
    "registration_closed"
  );
  assert.equal(
    store.resolveUser({
      githubId: 1,
      login: "owner",
      name: null,
      avatarUrl: null,
    }).status,
    "ok"
  );
  store.setRegistrationOpen(true);
});

test("指定了站主账号的新站点：别人先到进不来也当不了站主，站主本人进来后注册默认关闭", () => {
  const claimed = openCatalog(path.join(directory, "claimed.sqlite"), {
    ownerLogin: " Site-Owner ",
  });
  assert.equal(
    claimed.resolveUser(visitor(900, "stranger")).status,
    "awaiting_owner"
  );
  assert.equal(claimed.listUsers().length, 0, "被拒的人不留下任何账号");

  // GitHub 账号名不区分大小写
  const owner = claimed.resolveUser(visitor(901, "site-OWNER"));
  assert.equal(owner.status === "ok" && owner.user.isOwner, true);
  assert.equal(claimed.isRegistrationOpen(), false, "注册默认关闭");
  assert.equal(
    claimed.resolveUser(visitor(900, "stranger")).status,
    "registration_closed"
  );

  // 站主手动开放后朋友能进来，但不是站主；重启后开关保持站主改的样子
  claimed.setRegistrationOpen(true);
  claimed.close();
  const reopened = openCatalog(path.join(directory, "claimed.sqlite"), {
    ownerLogin: "Site-Owner",
  });
  const friend = reopened.resolveUser(visitor(902, "friend"));
  assert.equal(friend.status === "ok" && friend.user.isOwner, false);
  assert.equal(reopened.isRegistrationOpen(), true);
  reopened.close();
});

test("没指定站主账号的新站点：谁先登录谁是站主，注册默认开放", () => {
  const open = openCatalog(path.join(directory, "unclaimed.sqlite"));
  const first = open.resolveUser(visitor(910, "whoever"));
  assert.equal(first.status === "ok" && first.user.isOwner, true);
  assert.equal(open.isRegistrationOpen(), true);
  const second = open.resolveUser(visitor(911, "friend"));
  assert.equal(second.status === "ok" && second.user.isOwner, false);
  open.close();
});

test("已经有站主的站点，升级后再指定别的站主账号：站主、注册开关和现有用户都不变", () => {
  for (const closedBefore of [false, true]) {
    const sitePath = path.join(directory, `running-${closedBefore}.sqlite`);
    const before = openCatalog(sitePath);
    const owner = resolveUserOrThrow(before, 920, "veteran");
    resolveUserOrThrow(before, 921, "old-friend");
    // 没碰过开关的老站点库里根本没有这一项，靠读取时的默认值算“开放”
    if (closedBefore) before.setRegistrationOpen(false);
    before.close();

    const after = openCatalog(sitePath, { ownerLogin: "someone-else" });
    assert.deepEqual(
      after
        .listUsers()
        .filter((user) => user.isOwner)
        .map((user) => user.id),
      [owner.id],
      "站主还是原来那位"
    );
    assert.equal(after.isRegistrationOpen(), !closedBefore, "开关保持原样");
    assert.equal(
      after.resolveUser(visitor(921, "old-friend")).status,
      "ok",
      "现有用户照常登录"
    );
    const newcomer = after.resolveUser(visitor(922, "someone-else"));
    if (closedBefore) {
      assert.equal(newcomer.status, "registration_closed");
    } else {
      assert.equal(
        newcomer.status === "ok" && newcomer.user.isOwner,
        false,
        "新配置的账号进来也只是普通用户"
      );
    }
    assert.equal(after.isRegistrationOpen(), !closedBefore);
    after.close();
  }
});

test("单人版数据库升级后原有收藏全部归到站主名下", () => {
  const legacyPath = path.join(directory, "legacy.sqlite");
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      parent_id TEXT REFERENCES categories(id),
      position INTEGER NOT NULL UNIQUE,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
    ) STRICT;
    CREATE TABLE collection_drafts (
      id TEXT PRIMARY KEY,
      repository_json TEXT NOT NULL,
      organization_json TEXT,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE category_suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('pending', 'adopted', 'ignored')),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_repository_id INTEGER NOT NULL UNIQUE,
      repository_json TEXT NOT NULL,
      organization_json TEXT NOT NULL,
      category_id TEXT NOT NULL REFERENCES categories(id),
      status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
      collected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX categories_name_nocase ON categories(name COLLATE NOCASE);
    INSERT INTO app_metadata (key, value) VALUES ('schema_version', '3');
    INSERT INTO categories (id, name, parent_id, position, enabled)
      VALUES ('development', '开发与编程', NULL, 0, 1),
             ('cli', '命令行工具', 'development', 1, 1);
    INSERT INTO category_suggestions (name, normalized_name, status, created_at)
      VALUES ('旧建议', '旧建议', 'pending', '2026-07-01T00:00:00Z');
    INSERT INTO collections (github_repository_id, repository_json, organization_json,
                             category_id, status, collected_at, updated_at)
      VALUES (5001, '{"id":5001,"owner":"old","name":"tool","fullName":"old/tool","canonicalUrl":"https://github.com/old/tool",\
"description":null,"topics":[],"primaryLanguage":"Rust","license":null,"stars":3,"archived":false,"updatedAt":"2026-07-01T00:00:00Z"}',
              '{"oneLine":"升级前就在的收藏","detailedSummary":"升级前就在的收藏。","capabilities":["能力"],"scenarios":["场景"],"categoryId":"cli",\
"usageTags":["旧标签"],"techTags":["Rust"],"newCategorySuggestion":null}',
              'cli', 'active', '2026-07-01T00:00:00Z', '2026-07-01T00:00:00Z');
  `);
  legacy.close();

  // 没指定站主账号时旧数据没法归属，拒绝启动且不动数据
  assert.throws(() => openCatalog(legacyPath), /GITHUB_ALLOWED_LOGIN/);

  const upgraded = openCatalog(legacyPath, { ownerLogin: "owner" });
  const owner = upgraded.listUsers();
  assert.equal(owner.length, 1);
  assert.equal(owner[0]?.isOwner, true);
  assert.equal(owner[0]?.githubId, null, "站主还没绑 GitHub 数字 ID");

  const ownerCatalog = upgraded.forUser(owner[0]?.id ?? "");
  assert.deepEqual(
    ownerCatalog.listCategories().map((category) => category.id),
    ["development", "cli"],
    "分类和层级原样保留"
  );
  const collection = ownerCatalog.findByRepositoryId(5001);
  assert.equal(collection?.repository.fullName, "old/tool");
  assert.equal(collection?.category.id, "cli");
  assert.deepEqual(
    ownerCatalog.listCategorySuggestions().map((item) => item.name),
    ["旧建议"]
  );

  // 站主第一次用 GitHub 登录时认领这条记录，而不是另开一个空间
  const resolved = upgraded.resolveUser({
    githubId: 77,
    login: "owner",
    name: "示例用户",
    avatarUrl: null,
  });
  assert.equal(resolved.status === "ok" && resolved.created, false);
  assert.equal(upgraded.listUsers().length, 1);
  assert.equal(upgraded.listUsers()[0]?.githubId, 77);
  upgraded.close();
});
