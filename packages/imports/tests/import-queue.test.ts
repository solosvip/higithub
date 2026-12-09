import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { openImportQueue } from "../index.ts";

const user1 = { userId: "user-1", includeUnowned: false };

test("预览不创建任务，确认后才产生持久化条目", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-imports-"));
  const databasePath = path.join(directory, "imports.sqlite");
  let queue = openImportQueue(databasePath);
  const preview = queue.createPreview(
    "user-1",
    [repository(1), repository(2), repository(3)],
    new Set([2]),
    1
  );

  assert.deepEqual(
    {
      total: preview.totalCount,
      pending: preview.pendingCount,
      existing: preview.existingCount,
      unavailable: preview.unavailableCount,
      calls: preview.estimatedAiCalls,
    },
    { total: 4, pending: 2, existing: 1, unavailable: 1, calls: 2 }
  );
  assert.equal(queue.getLatestTask("user-1"), null);

  const task = queue.start(preview.id, user1);
  assert.deepEqual(task.progress, {
    total: 2,
    waiting: 2,
    processing: 0,
    succeeded: 0,
    failed: 0,
  });
  const first = queue.claimNext();
  assert.ok(first);
  queue.markSucceeded(first.id);
  const second = queue.claimNext();
  assert.ok(second);
  queue.markFailed(second.id, "ai", "AI 额度不足");
  assert.deepEqual(queue.getTask(task.id, user1)?.progress, {
    total: 2,
    waiting: 0,
    processing: 0,
    succeeded: 1,
    failed: 1,
  });

  queue.close();
  queue = openImportQueue(databasePath);
  assert.equal(queue.getTask(task.id, user1)?.status, "completed");
  queue.retry(second.id, user1);
  queue.retry(second.id, user1);
  assert.equal(queue.getTask(task.id, user1)?.progress.waiting, 1);
  const retried = queue.claimNext();
  assert.equal(retried?.repository.id, 3);
  queue.close();
  await rm(directory, { recursive: true, force: true });
});

test("应用重启把遗留处理中条目恢复为等待", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-recovery-"));
  const databasePath = path.join(directory, "imports.sqlite");
  let queue = openImportQueue(databasePath);
  const preview = queue.createPreview("user-1", [repository(10)], new Set(), 0);
  const task = queue.start(preview.id, user1);
  assert.ok(queue.claimNext());
  queue.close();

  queue = openImportQueue(databasePath);
  queue.recoverInterrupted();
  assert.equal(queue.getTask(task.id, user1)?.progress.waiting, 1);
  assert.ok(queue.claimNext());
  queue.close();
  await rm(directory, { recursive: true, force: true });
});

test("停止后不再派活，重启也不会自己重开，继续才恢复", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-stop-"));
  const databasePath = path.join(directory, "imports.sqlite");
  let queue = openImportQueue(databasePath);
  const preview = queue.createPreview(
    "user-1",
    [repository(20), repository(21)],
    new Set(),
    0
  );
  const task = queue.start(preview.id, user1);

  queue.stop(task.id);
  assert.equal(queue.claimNext(), null);
  // 没轮到的条目留在原地，不能因为停止就丢掉
  assert.equal(queue.getTask(task.id, user1)?.progress.waiting, 2);

  queue.close();
  queue = openImportQueue(databasePath);
  queue.recoverInterrupted();
  assert.equal(queue.claimNext(), null, "重启后停止的任务被重新拉起来跑了");

  queue.resume(task.id);
  assert.equal(queue.claimNext()?.repository.id, 20);
  queue.close();
  await rm(directory, { recursive: true, force: true });
});

function repository(id: number) {
  return {
    id,
    fullName: `owner/repository-${id}`,
    canonicalUrl: `https://github.com/owner/repository-${id}`,
    starredAt: null,
  };
}

test("导入条目带着点星时间排队，重启后领到的还是那个时间；升级前的预览没有这一项也能开始", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-starred-"));
  const databasePath = path.join(directory, "imports.sqlite");
  let queue = openImportQueue(databasePath);
  const preview = queue.createPreview(
    "user-1",
    [{ ...repository(30), starredAt: "2024-12-03T10:15:00.000Z" }],
    new Set(),
    0
  );
  const task = queue.start(preview.id, user1);
  assert.equal(task.items[0]?.repository.starredAt, "2024-12-03T10:15:00.000Z");
  queue.close();
  queue = openImportQueue(databasePath);
  assert.equal(
    queue.claimNext()?.repository.starredAt,
    "2024-12-03T10:15:00.000Z"
  );
  queue.close();

  // 退回到导入条目没有点星时间的老结构，再塞一份升级前生成、还没点开始的预览
  const raw = new DatabaseSync(databasePath);
  raw.exec("ALTER TABLE import_items DROP COLUMN starred_at");
  raw
    .prepare(
      `INSERT INTO import_previews (id, user_id, repositories_json, total_count, pending_count,
         existing_count, unavailable_count, estimated_ai_calls, task_id, created_at)
       VALUES ('old-preview', 'user-1', ?, 1, 1, 0, 0, 1, NULL, '2026-12-01T00:00:00.000Z')`
    )
    .run(
      JSON.stringify([
        {
          id: 31,
          fullName: "owner/repository-31",
          canonicalUrl: "https://github.com/owner/repository-31",
        },
      ])
    );
  raw.close();
  queue = openImportQueue(databasePath);
  assert.equal(
    queue.getTask(task.id, user1)?.items[0]?.repository.starredAt,
    null,
    "老条目升级后点星时间是空的，入库后等同步星标时再补"
  );
  const oldTask = queue.start("old-preview", user1);
  assert.equal(oldTask.items[0]?.repository.starredAt, null);
  queue.close();
  await rm(directory, { recursive: true, force: true });
});
