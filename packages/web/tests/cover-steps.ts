// 封面测试共用：填生图接口、等封面任务做完、看存了哪几种封面
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { type CoverTask, openCovers } from "../../covers/index.ts";
import { databasePath, serverUrl } from "./fake-site.ts";

/** 等某条收藏的封面任务做完（不管成功、没有还是失败） */
export async function waitForCoverTask(
  collectionId: number
): Promise<CoverTask> {
  const covers = openCovers(databasePath);
  try {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const task = covers.getTask(collectionId);
      if (task && task.status !== "waiting" && task.status !== "processing") {
        return task;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    covers.close();
  }
  assert.fail(`等收藏 ${collectionId} 的封面任务超时`);
}

/** 给当前登录的人保存一份生图配置 */
export async function saveImageConfiguration(
  cookie: string,
  model: string,
  concurrency = "4"
): Promise<void> {
  const saved = await fetch(serverUrl("/settings/data/cover"), {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      baseUrl: "https://img.example.com/v1",
      model,
      apiKey: "private-image-key",
      concurrency,
    }),
    redirect: "manual",
  });
  assert.equal(saved.status, 303);
}

/** 等后台把排着的封面任务都做完（保存生图配置会给还没封面的收藏排一批） */
export async function waitForCoversIdle(): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const inspection = new DatabaseSync(databasePath, { readOnly: true });
    const busy = Number(
      inspection
        .prepare(
          "SELECT COUNT(*) AS count FROM cover_tasks WHERE status IN ('waiting', 'processing')"
        )
        .get()?.count
    );
    inspection.close();
    if (busy === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("等后台封面任务做完超时");
}

/** 某条收藏现在存着哪几种封面 */
export function storedCoverSources(collectionId: number): string[] {
  const covers = openCovers(databasePath);
  try {
    return covers.storedSources(collectionId);
  } finally {
    covers.close();
  }
}
