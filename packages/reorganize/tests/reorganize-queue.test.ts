import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { type ReorganizeQueue, openReorganizeQueue } from "../index.ts";

const directory = await mkdtemp(path.join(tmpdir(), "hotgithub-reorganize-"));
after(() => rm(directory, { recursive: true, force: true }));

/** 一直领、一直做成，直到没得领；返回领到的收藏编号 */
function work(queue: ReorganizeQueue): number[] {
  const done: number[] = [];
  for (let item = queue.claimNext(); item; item = queue.claimNext()) {
    done.push(item.collectionId);
    queue.markSucceeded(item.id);
  }
  return done;
}

const ids = [11, 12, 13, 14, 15];

test("先跑样品自己停下，点了继续才跑剩下的，写的次数就是实际次数", () => {
  const queue = openReorganizeQueue(":memory:");
  queue.start("me", "all", ids, 2);
  assert.deepEqual(
    [queue.current("me")?.phase, queue.current("me")?.left],
    ["sampling", 2]
  );
  assert.deepEqual(work(queue), [11, 12]);
  const sampled = queue.current("me");
  assert.equal(sampled?.phase, "sampled");
  assert.deepEqual(sampled?.samples, [11, 12]);
  assert.equal(sampled?.busy, false);

  queue.proceed("me");
  const running = queue.current("me");
  assert.deepEqual(
    [running?.phase, running?.done, running?.left, running?.target],
    ["running", 2, 3, 5]
  );
  assert.deepEqual(work(queue), [13, 14, 15]);
  assert.equal(queue.current("me")?.phase, "done");
  queue.finish("me");
  assert.equal(queue.current("me"), null);
  queue.close();
});

test("不到 20 个的一次跑完，不用再点继续", () => {
  const queue = openReorganizeQueue(":memory:");
  queue.start("me", "tags", ids, 20);
  assert.equal(work(queue).length, 5);
  assert.equal(queue.current("me")?.phase, "done");
  queue.close();
});

test("停下以后不再领新的，手头那个照样算数；接着跑还是先把样品跑完", () => {
  const queue = openReorganizeQueue(":memory:");
  queue.start("me", "all", ids, 3);
  const first = queue.claimNext();
  queue.stop("me");
  assert.equal(queue.claimNext(), null);
  assert.equal(queue.current("me")?.busy, true, "手头那个还没做完");
  assert.throws(() => queue.start("me", "all", ids, 3), /还在跑/u);
  queue.markSucceeded(first?.id ?? 0);
  const stopped = queue.current("me");
  assert.deepEqual(
    [stopped?.phase, stopped?.done, stopped?.left, stopped?.busy],
    ["stopped", 1, 2, false]
  );
  queue.proceed("me");
  assert.deepEqual(work(queue), [12, 13]);
  assert.equal(queue.current("me")?.phase, "sampled");
  queue.close();
});

test("网站重启：做到一半的重新排上，做完的不重做，停下的还是停下", () => {
  const file = path.join(directory, "restart.sqlite");
  const before = openReorganizeQueue(file);
  before.start("me", "all", ids, 5);
  before.markSucceeded(before.claimNext()?.id ?? 0);
  before.claimNext();
  before.start("friend", "all", [21, 22], 2);
  before.stop("friend");
  before.close();

  const restarted = openReorganizeQueue(file);
  restarted.recoverInterrupted();
  assert.deepEqual(work(restarted), [12, 13, 14, 15]);
  assert.equal(restarted.current("friend")?.phase, "stopped");
  restarted.close();
});

test("没整理成的单个再试：不改变跑到哪一步，停下时也能试，别人的试不了", () => {
  const queue = openReorganizeQueue(":memory:");
  queue.start("me", "all", ids, 2);
  queue.start("friend", "all", [21], 1);
  queue.stop("friend");
  const first = queue.claimNext();
  queue.markFailed(first?.id ?? 0, "AI 整理超时，请重试");
  work(queue);
  assert.equal(queue.current("me")?.phase, "sampled");
  assert.equal(queue.current("me")?.failed[0]?.reason, "AI 整理超时，请重试");

  queue.retry("friend", first?.id ?? 0);
  assert.equal(queue.claimNext(), null);
  queue.retry("me", first?.id ?? 0);
  const retrying = queue.current("me");
  assert.deepEqual(
    [retrying?.phase, retrying?.failed[0]?.retrying, retrying?.busy],
    ["sampled", true, true]
  );
  const again = queue.claimNext();
  assert.equal(again?.retry, true);
  queue.markSucceeded(again?.id ?? 0);
  assert.deepEqual(queue.current("me")?.failed, []);
  assert.deepEqual(queue.current("me")?.samples, [11, 12]);
  queue.close();
});

test("两个人同时在跑时轮着来", async () => {
  const queue = openReorganizeQueue(":memory:");
  queue.start("me", "all", [1, 2, 3], 3);
  queue.start("friend", "all", [21, 22, 23], 3);
  const order: string[] = [];
  // 真跑起来每个要等 AI 几秒；这里隔两毫秒，好分出谁先谁后
  const wait = () => new Promise((resolve) => setTimeout(resolve, 2));
  await wait();
  for (let item = queue.claimNext(); item; item = queue.claimNext()) {
    order.push(item.userId);
    queue.markSucceeded(item.id);
    await wait();
  }
  assert.deepEqual(order.slice(0, 4), ["me", "friend", "me", "friend"]);
  queue.close();
});
