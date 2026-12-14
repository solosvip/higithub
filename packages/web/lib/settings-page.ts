import type {
  AiConfiguration,
  AuthenticatedUser,
  ImageConfiguration,
  VectorConfiguration,
} from "../../auth/index.ts";
import type { BackupResult } from "../../backups/index.ts";
import {
  maxCollectionOneLineLength,
  maxUsageTagLength,
  maxUsageTagNoteLength,
  maxUsageTagsPerCollection,
  type Category,
  type CategorySuggestion,
  type Collection,
  type PendingTag,
  type UsageTag,
  type User,
} from "../../catalog/index.ts";
import { maxCoverPromptLength, type CoverInfo } from "../../covers/index.ts";
import type { ImportTask } from "../../imports/index.ts";
import type { ReorganizeRun } from "../../reorganize/index.ts";
import { categoryAppearanceOptions } from "./category-appearance.ts";
import type { CoverTestState } from "./cover-test.ts";
import { brandStar, coverUrl, embedJson, paperDocument } from "./home-page.ts";
import { reorganizeData } from "./reorganize-data.ts";
import type { VectorProgress } from "./vector-data.ts";

/**
 * 设置页：一次看一块（总览、分类、标签、重新整理、接口、同步记录、备份和导出、已归档、账号和朋友）。
 * 和首页一样，页面只是个架子，这个人的设置整份嵌在页面里，各块在浏览器里画（public/settings/）。
 * 改了什么都走原来那些地址、带上 JSON 请求头，服务器办完回一份新的设置数据（settingsData），页面照着重画。
 */

export interface SettingsPageInput {
  user: AuthenticatedUser;
  account: User;
  registrationOpen: boolean;
  /** 同一套部署里除了自己还有几位 */
  friendCount: number;
  categories: Category[];
  suggestions: CategorySuggestion[];
  /** 本人在用的收藏：数分类和标签各用在几个上、给标签找几个例子 */
  collections: Collection[];
  archived: Collection[];
  covers: Map<number, CoverInfo>;
  usageTags: UsageTag[];
  pendingTags: PendingTag[];
  ai: AiConfiguration | null;
  /** 部署时在服务器上配了一套共用的 AI，没自己填也能整理 */
  aiFromServer: boolean;
  image: ImageConfiguration | null;
  vector: (VectorConfiguration & { progress: VectorProgress }) | null;
  coverPrompt: { template: string; custom: boolean };
  coverTest: CoverTestState | null;
  /** 这个人所有的同步任务，从早到晚 */
  importTasks: ImportTask[];
  /** 正在跑、或等他看过样品的那一趟「重新整理」 */
  reorganize: ReorganizeRun | null;
  latestBackup: BackupResult | null;
}

/** 标签编辑里给几个「贴着它的项目」看看 */
const tagSampleCount = 6;

function project(collection: Collection, covers: Map<number, CoverInfo>) {
  const cover = covers.get(collection.id);
  return {
    id: collection.id,
    owner: collection.repository.owner,
    name: collection.repository.name,
    one: collection.organization.oneLine,
    cover: cover ? coverUrl(cover) : null,
  };
}

function syncData(tasks: ImportTask[], collected: Set<number>) {
  const latest = tasks.at(-1) ?? null;
  // 同一个项目可能带回过好几次，只看最近一次
  const attempts = new Map(
    tasks
      .flatMap((task) => task.items)
      .map((item) => [item.repository.id, item] as const)
  );
  // 和首页同一个算法：已经收进来的、早就不在星标里的（history）不用再管
  const failed = [...attempts.values()]
    .filter(
      (item) =>
        item.status === "failed" &&
        item.shelf !== "history" &&
        !collected.has(item.repository.id)
    )
    .map((item) => ({
      id: item.id,
      full: item.repository.fullName,
      stage: item.failureStage,
      reason: item.errorMessage ?? "",
      retries: item.retryCount,
    }));
  return {
    // 停下来的任务和跑完的任务在库里都是 completed，靠还剩没剩活儿区分
    task: latest
      ? {
          phase:
            latest.status === "running"
              ? "running"
              : latest.progress.waiting > 0
                ? "stopped"
                : "finished",
          progress: latest.progress,
        }
      : null,
    failed,
    // 后台还有活儿在跑：停下时手头那个、单个重试的那条（可能属于更早一次同步）。页面据此接着问进度
    busy: tasks.some(
      (task) => task.status === "running" || task.progress.processing > 0
    ),
    runs: tasks
      .map((task) => ({
        // 带时间和时区交给页面：哪一天按看的人本地时间算，和首页一致
        at: task.createdAt,
        done: task.progress.succeeded,
        failed: task.progress.failed,
        total: task.progress.total,
      }))
      .reverse(),
  };
}

function backupData(backup: BackupResult | null) {
  if (!backup) return { state: "none" as const, name: "", lines: [] };
  const name = backup.backupPath.split(/[\\/]/u).at(-1) ?? "";
  if (backup.ok) return { state: "ok" as const, name, lines: [] };
  return {
    state: "fail" as const,
    name,
    lines: (backup.error ?? "未知原因").split("\n").filter(Boolean),
  };
}

function coverTestData(test: CoverTestState | null) {
  if (!test) return null;
  if (test.status === "running") {
    return {
      phase: "running" as const,
      waited: Math.round((Date.now() - test.startedAt) / 1_000),
    };
  }
  if (test.status === "failed") {
    return {
      phase: "fail" as const,
      seconds: test.seconds,
      message: test.message,
    };
  }
  return {
    phase: "ok" as const,
    seconds: test.seconds,
    kilobytes: Math.round(test.image.byteLength / 1024),
    image: `data:image/webp;base64,${Buffer.from(test.image).toString("base64")}`,
  };
}

/**
 * 标签表给人看的顺序：用得多的在前、同样多按名字。设置页和预览栏的候选都用它；
 * 顺序在服务器这边定好，页面每次拿到的都一样，翻「下一个」不会跳到别的标签上。
 */
export function usageTagsByUse(tags: UsageTag[]): UsageTag[] {
  return [...tags].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN")
  );
}

export function settingsData(input: SettingsPageInput) {
  const counts = new Map<string, number>();
  const tagged = new Map<string, Collection[]>();
  for (const collection of input.collections) {
    counts.set(
      collection.category.id,
      (counts.get(collection.category.id) ?? 0) + 1
    );
    for (const tag of collection.organization.usageTags) {
      const list = tagged.get(tag) ?? [];
      list.push(collection);
      tagged.set(tag, list);
    }
  }
  return {
    viewer: {
      login: input.user.login,
      name: input.user.name,
      avatarUrl: input.user.avatarUrl || null,
    },
    isOwner: input.account.isOwner,
    share: input.account.sharesCollections,
    join: input.registrationOpen,
    friends: input.friendCount,
    counts: {
      active: input.collections.length,
      archived: input.archived.length,
    },
    categories: input.categories.map((category) => ({
      id: category.id,
      name: category.name,
      parent: category.parentId,
      color: category.color,
      icon: category.icon,
      note: category.note,
      enabled: category.enabled,
      count: counts.get(category.id) ?? 0,
    })),
    suggestions: input.suggestions.map(({ id, name }) => ({ id, name })),
    tags: usageTagsByUse(input.usageTags).map((tag) => ({
      name: tag.name,
      note: tag.note,
      count: tag.count,
      samples: (tagged.get(tag.name) ?? [])
        .slice(0, tagSampleCount)
        .map((collection) => project(collection, input.covers)),
    })),
    pending: input.pendingTags.map((pending) => ({
      id: pending.id,
      name: pending.name,
      projects: pending.collections,
    })),
    interfaces: {
      chat: {
        filled: Boolean(input.ai),
        fromServer: input.aiFromServer,
        baseUrl: input.ai?.baseUrl ?? "",
        model: input.ai?.model ?? "",
      },
      image: {
        filled: Boolean(input.image),
        baseUrl: input.image?.baseUrl ?? "",
        model: input.image?.model ?? "",
        concurrency: input.image?.concurrency ?? 4,
        extra:
          input.image && Object.keys(input.image.extraParameters).length > 0
            ? JSON.stringify(input.image.extraParameters)
            : "",
        prompt: input.coverPrompt.template,
        promptCustom: input.coverPrompt.custom,
        cover: coverTestData(input.coverTest),
      },
      vector: {
        filled: Boolean(input.vector),
        baseUrl: input.vector?.baseUrl ?? "",
        model: input.vector?.model ?? "",
        progress: input.vector?.progress ?? null,
      },
    },
    sync: syncData(
      input.importTasks,
      new Set(
        [...input.collections, ...input.archived].map(
          ({ repository }) => repository.id
        )
      )
    ),
    reorganize: reorganizeData(
      input.reorganize,
      input.collections,
      (collection) => project(collection, input.covers)
    ),
    backup: backupData(input.latestBackup),
    archived: input.archived.map((collection) => ({
      ...project(collection, input.covers),
      // GitHub 上的仓库编号：星图按它画，和首页是同一张
      rid: collection.repository.id,
      cat: collection.category.id,
      at: collection.starredAt ?? collection.collectedAt,
      atKind: collection.starredAt ? "star" : "collect",
    })),
    appearance: categoryAppearanceOptions(),
    limits: {
      categoryName: 30,
      categoryNote: 200,
      tagName: maxUsageTagLength,
      tagNote: maxUsageTagNoteLength,
      tagsPerProject: maxUsageTagsPerCollection,
      oneLine: maxCollectionOneLineLength,
      coverPrompt: maxCoverPromptLength,
    },
  };
}

export type SettingsData = ReturnType<typeof settingsData>;

export function renderSettingsPage(
  data: SettingsData,
  assetVersion: string
): string {
  return paperDocument({
    title: "设置 · HiGitHub",
    styles: ["settings", "constellation"],
    script: "settings/main",
    assetVersion,
    bodyClass: "is-booting",
    body: `
    <a class="skip" href="#main">跳到设置内容</a>
    <div class="page" id="page">
      <header class="top" id="top">
        <a class="brand" href="/" aria-label="HiGitHub 首页">${brandStar}<span class="brand-name">HiGitHub</span></a>
        <nav class="tabs" aria-label="回到星标墙">
          <a class="tab" href="/">我的<span class="tab-n">${data.counts.active}</span></a>
          <a class="tab" href="/friends">朋友</a>
        </nav>
        <div class="top-space"></div>
        <button class="me" id="me" type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="我的账号和设置"></button>
      </header>
      <div class="head" id="head"></div>
      <div class="body">
        <div class="nav-sentinel" id="nav-sentinel" aria-hidden="true"></div>
        <nav class="nav" id="nav"></nav>
        <main class="main" id="main">
          <noscript><p class="noscript">设置页要用浏览器脚本，请打开脚本后刷新。</p></noscript>
        </main>
      </div>
    </div>
    <aside class="dock" id="dock" hidden></aside>
    <div class="layer" id="layer"></div>
    <div class="toasts" id="toasts" role="status" aria-live="polite"></div>
    <form id="logout" action="/logout" method="post" hidden></form>
    <script type="application/json" id="settings-data">${embedJson(data)}</script>`,
  });
}
