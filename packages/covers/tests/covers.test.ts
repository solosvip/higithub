import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import sharp from "sharp";

import {
  CoverError,
  defaultCoverPromptTemplate,
  openCovers,
} from "../index.ts";

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-covers-"));
after(() => rm(directory, { force: true, recursive: true }));

const picture = (width: number, height: number, format: "png" | "jpeg") =>
  sharp({
    create: { width, height, channels: 3, background: "#3366cc" },
  })
    .composite([
      {
        input: Buffer.from(
          `<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 3}" fill="#ffcc00"/></svg>`
        ),
      },
    ])
    [format]()
    .toBuffer();

test("上传的图片一律裁成 2:1、缩到 1280×640、压成 WebP，体积在合理范围", async () => {
  const covers = openCovers(path.join(directory, "size.sqlite"));
  for (const [id, input] of [
    [1, await picture(3000, 1200, "png")],
    [2, await picture(800, 1600, "jpeg")],
  ] as const) {
    await covers.saveUpload(id, input);
    const image = covers.image(id);
    assert.ok(image);
    const metadata = await sharp(image.data).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, 1280);
    assert.equal(metadata.height, 640);
    assert.ok(image.data.byteLength > 1_000 && image.data.byteLength < 150_000);
  }
  covers.close();
});

test("上传、替换、恢复默认：替换后版本号变了，恢复默认后就没有图片封面", async () => {
  const covers = openCovers(path.join(directory, "replace.sqlite"));
  assert.equal(covers.current([7]).size, 0, "还没有封面");

  const first = await covers.saveUpload(7, await picture(1600, 800, "png"));
  assert.equal(first.source, "upload");
  assert.equal(covers.current([7]).get(7)?.version, first.version);

  const second = await covers.saveUpload(7, await picture(2000, 900, "jpeg"));
  assert.notEqual(
    second.version,
    first.version,
    "换了图片，地址里的版本号跟着变"
  );
  assert.equal(covers.current([7, 8]).size, 1, "只返回有封面的收藏");

  covers.removeUpload(7);
  assert.equal(covers.current([7]).size, 0);
  assert.equal(covers.image(7), null);
  covers.close();
});

test("收藏被删掉时忘掉它：各种封面和封面任务都清掉，别的收藏不受影响", async () => {
  const covers = openCovers(path.join(directory, "forget.sqlite"));
  covers.queueTasks([
    { collectionId: 31, userId: "someone" },
    { collectionId: 32, userId: "someone" },
  ]);
  assert.ok(covers.getTask(31), "先排上了封面任务");
  await covers.saveUpload(31, await picture(1600, 800, "png"));
  await covers.saveGenerated(31, await picture(1600, 800, "jpeg"));
  await covers.saveUpload(32, await picture(1600, 800, "png"));

  covers.forget(31);
  assert.equal(covers.image(31), null);
  assert.deepEqual(covers.storedSources(31), []);
  assert.equal(covers.getTask(31), null, "封面任务一起清掉");
  assert.ok(covers.image(32), "别的收藏的封面还在");
  assert.ok(covers.getTask(32));
  covers.close();
});

test("不是图片、SVG、超过 10MB 的文件都不收", async () => {
  const covers = openCovers(path.join(directory, "reject.sqlite"));
  const rejects = async (input: Uint8Array, message: RegExp) =>
    assert.rejects(
      () => covers.saveUpload(1, input),
      (error) => error instanceof CoverError && message.test(error.message)
    );
  await rejects(new TextEncoder().encode("这不是图片"), /不是能识别的图片/u);
  await rejects(
    new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"></svg>'
    ),
    /格式不支持/u
  );
  await rejects(new Uint8Array(10 * 1024 * 1024 + 1), /太大/u);
  assert.equal(covers.current([1]).size, 0);
  covers.close();
});

test("项目自带封面排在上传之后：两种都有时显示上传的，去掉上传后显示项目自带的", async () => {
  const covers = openCovers(path.join(directory, "project.sqlite"));
  const project = await covers.saveProject(5, await picture(1280, 640, "png"));
  assert.equal(project.source, "project");
  assert.equal(covers.current([5]).get(5)?.source, "project");

  const upload = await covers.saveUpload(5, await picture(900, 900, "jpeg"));
  assert.equal(covers.current([5]).get(5)?.source, "upload");
  assert.equal(covers.image(5)?.version, upload.version);

  covers.removeUpload(5);
  assert.equal(covers.current([5]).get(5)?.version, project.version);
  covers.close();
});

test("封面任务：每条收藏只查一次——没封面、没排过的排上，上次失败的重排，已经有结果的不再排；新排的先做；做到一半重启后回到等待", async () => {
  const file = path.join(directory, "tasks.sqlite");
  const covers = openCovers(file);
  await covers.saveUpload(3, await picture(1280, 640, "png"));
  const old = [1, 2, 3].map((collectionId) => ({ collectionId, userId: "u1" }));

  assert.equal(covers.queueTasks(old), 2, "3 号已经有封面，不用查");
  assert.equal(covers.queueTasks([{ collectionId: 4, userId: "u2" }]), 1);
  assert.equal(covers.hasWaiting(), true);
  assert.equal(covers.getTask(4)?.status, "waiting");

  const first = covers.claimNext();
  assert.deepEqual(
    first,
    {
      collectionId: 4,
      userId: "u2",
      status: "processing",
      errorMessage: null,
      projectChecked: false,
      regenerate: false,
    },
    "刚收藏的先做，不用排在老收藏后面"
  );
  covers.markFinished(4, "saved");
  assert.equal(covers.getTask(4)?.status, "saved");

  const second = covers.claimNext();
  assert.equal(second?.userId, "u1");
  covers.markFinished(second?.collectionId ?? 0, "no_cover");
  const third = covers.claimNext();
  covers.markFailed(third?.collectionId ?? 0, "下载项目封面失败");
  assert.deepEqual(
    [covers.getTask(1)?.status, covers.getTask(2)?.status].sort(),
    ["failed", "no_cover"]
  );
  assert.equal(
    covers.getTask(third?.collectionId ?? 0)?.errorMessage,
    "下载项目封面失败"
  );
  assert.equal(covers.claimNext(), null, "都做完了");
  assert.equal(covers.hasWaiting(), false);

  assert.equal(
    covers.queueTasks([...old, { collectionId: 4, userId: "u2" }]),
    1,
    "再排一遍：只有上次失败的那条重排，存到了的、确认没有的都不再查"
  );
  assert.deepEqual(
    covers.getTask(third?.collectionId ?? 0),
    {
      collectionId: third?.collectionId,
      userId: "u1",
      status: "waiting",
      errorMessage: null,
      projectChecked: false,
      regenerate: false,
    },
    "重排的清掉上次的失败原因"
  );
  assert.equal(covers.claimNext()?.collectionId, third?.collectionId);
  covers.close();

  const reopened = openCovers(file);
  reopened.recoverInterrupted();
  assert.equal(
    reopened.claimNext()?.collectionId,
    third?.collectionId,
    "网站重启前领走没做完的，重启后接着做"
  );
  reopened.close();
});

test("优先级：上传 > AI 生成 > 作者封面 > README 第一张图；去掉 AI 那张就换回原来的", async () => {
  const covers = openCovers(path.join(directory, "priority.sqlite"));
  const readme = await covers.saveReadmeImage(
    6,
    await picture(1280, 640, "png")
  );
  assert.equal(readme.source, "readme");
  assert.equal(covers.current([6]).get(6)?.source, "readme");
  const project = await covers.saveProject(6, await picture(1280, 640, "jpeg"));
  assert.equal(covers.current([6]).get(6)?.source, "project");
  const generated = await covers.saveGenerated(
    6,
    await picture(1600, 800, "jpeg")
  );
  assert.equal(generated.source, "ai");
  assert.equal(covers.current([6]).get(6)?.source, "ai", "AI 图盖过作者的图");
  assert.deepEqual(covers.storedSources(6), ["ai", "project", "readme"]);

  await covers.saveUpload(6, await picture(900, 900, "png"));
  assert.equal(covers.current([6]).get(6)?.source, "upload", "上传的永远第一");
  covers.removeUpload(6);

  covers.removeGenerated(6);
  assert.equal(covers.current([6]).get(6)?.version, project.version);
  covers.close();
});

test("重新生成：已经有结果的也能排上，领到时带着「重新生成」，做完就清掉；查过作者封面的以后不再查", async () => {
  const covers = openCovers(path.join(directory, "regenerate.sqlite"));
  covers.queueTasks([{ collectionId: 1, userId: "u1" }]);
  const first = covers.claimNext();
  assert.deepEqual([first?.projectChecked, first?.regenerate], [false, false]);
  covers.rememberProjectChecked(1);
  covers.markFailed(1, "下载 README 图片失败");
  covers.queueTasks([{ collectionId: 1, userId: "u1" }]);
  assert.equal(
    covers.claimNext()?.projectChecked,
    true,
    "失败重排时不再去查作者封面，只接着找 README 图片"
  );
  covers.markFinished(1, "no_cover");

  covers.queueRegenerate(1, "u1");
  const regenerating = covers.claimNext();
  assert.equal(regenerating?.regenerate, true);
  covers.markFinished(1, "saved");
  assert.deepEqual(
    [covers.getTask(1)?.regenerate, covers.getTask(1)?.projectChecked],
    [false, true]
  );
  assert.equal(
    covers.queueTasks([{ collectionId: 1, userId: "u1" }]),
    0,
    "做完的不再排"
  );
  covers.close();
});

test("正在找封面时再点「重新生成」不会多排一次（不会同时画两张、扣两次钱）；不是处理中的任务记不了结果", () => {
  const covers = openCovers(path.join(directory, "no-double.sqlite"));
  covers.queueTasks([{ collectionId: 1, userId: "u1" }]);
  covers.claimNext();
  covers.queueRegenerate(1, "u1");
  assert.equal(covers.getTask(1)?.status, "processing", "还在处理，不改成等待");
  assert.equal(covers.hasWaiting(), false);
  covers.markFinished(1, "saved");
  covers.markFailed(1, "迟到的结果");
  assert.equal(
    covers.getTask(1)?.status,
    "saved",
    "已经做完的不被迟到的结果改掉"
  );
  covers.close();
});

test("v0.29 的老表升级：封面表能存 README 图片，原来的封面原样留着；当时查出没有自带封面的，重新排上去找 README 图片、不再查作者封面", async () => {
  const file = path.join(directory, "upgrade.sqlite");
  const image = await sharp(await picture(1280, 640, "png"))
    .webp()
    .toBuffer();
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE covers (
      collection_id INTEGER NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('upload', 'project', 'ai')),
      image BLOB NOT NULL,
      version TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (collection_id, source)
    ) STRICT;
    CREATE TABLE cover_tasks (
      collection_id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('waiting', 'processing', 'saved', 'no_project_cover', 'failed')),
      error_message TEXT,
      queued_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    INSERT INTO cover_tasks VALUES (8, 'u1', 'saved', NULL, '2026-10-17T00:00:00Z', '2026-10-17T00:00:00Z');
    INSERT INTO cover_tasks VALUES (9, 'u1', 'no_project_cover', NULL, '2026-10-17T00:00:00Z', '2026-10-17T00:00:00Z');
  `);
  old
    .prepare(
      "INSERT INTO covers VALUES (8, 'project', ?, 'old-version', '2026-10-17T00:00:00Z')"
    )
    .run(image);
  old.close();

  const covers = openCovers(file);
  assert.equal(
    covers.current([8]).get(8)?.version,
    "old-version",
    "原来的封面还在"
  );
  assert.equal(covers.getTask(8)?.status, "saved");
  assert.deepEqual(covers.getTask(9), {
    collectionId: 9,
    userId: "u1",
    status: "waiting",
    errorMessage: null,
    projectChecked: true,
    regenerate: false,
  });
  await covers.saveReadmeImage(9, await picture(1280, 640, "png"));
  assert.equal(covers.current([9]).get(9)?.source, "readme");
  covers.close();
  const reopened = openCovers(file);
  assert.equal(
    reopened.getTask(9)?.status,
    "waiting",
    "只升级一次，不会每次打开都重排"
  );
  reopened.close();
});

test("AI 重新生成失败后清掉「重新生成」：之后重启、重新登录时的补排不会自己再去画（不会自己花钱）", () => {
  const covers = openCovers(path.join(directory, "regenerate-failed.sqlite"));
  covers.queueRegenerate(1, "u1");
  covers.claimNext();
  covers.markFailed(1, "生图接口报错（HTTP 401）");
  assert.equal(covers.getTask(1)?.regenerate, false);
  covers.queueTasks([{ collectionId: 1, userId: "u1" }]);
  assert.equal(covers.claimNext()?.regenerate, false, "补排的只自动找封面");
  covers.close();
});

test("封面提示词每人一份：没改过用默认的，保存后用自己的，能恢复默认；占位符缺了、太长都不让存", () => {
  const covers = openCovers(path.join(directory, "prompts.sqlite"));
  assert.equal(covers.promptTemplate("u1"), defaultCoverPromptTemplate);
  assert.equal(covers.hasCustomPromptTemplate("u1"), false);

  covers.savePromptTemplate("u1", "  画 {项目名}：{项目介绍}  ");
  assert.equal(covers.promptTemplate("u1"), "画 {项目名}：{项目介绍}");
  assert.equal(covers.hasCustomPromptTemplate("u1"), true);
  assert.equal(
    covers.promptTemplate("u2"),
    defaultCoverPromptTemplate,
    "别人的不受影响"
  );

  assert.throws(
    () => covers.savePromptTemplate("u1", "画一张封面：{项目介绍}"),
    (error) => error instanceof CoverError && /\{项目名\}/u.test(error.message)
  );
  assert.throws(
    () => covers.savePromptTemplate("u1", "画 {项目名}"),
    (error) =>
      error instanceof CoverError && /\{项目介绍\}/u.test(error.message)
  );
  assert.throws(
    () =>
      covers.savePromptTemplate("u1", `{项目名}{项目介绍}${"长".repeat(4000)}`),
    (error) => error instanceof CoverError && /4000/u.test(error.message)
  );
  assert.equal(
    covers.promptTemplate("u1"),
    "画 {项目名}：{项目介绍}",
    "没存进去"
  );

  covers.resetPromptTemplate("u1");
  assert.equal(covers.promptTemplate("u1"), defaultCoverPromptTemplate);
  assert.equal(covers.hasCustomPromptTemplate("u1"), false);
  covers.close();
});
