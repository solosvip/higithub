// 导入队列对外的数据长什么样、有哪些方法
import type { StarredRepository } from "../../github/index.ts";

export type ImportFailureStage = "github" | "ai" | "save";

export type ImportItemStatus =
  "waiting" | "processing" | "succeeded" | "failed";

export interface ImportPreview {
  id: string;
  totalCount: number;
  pendingCount: number;
  existingCount: number;
  unavailableCount: number;
  estimatedAiCalls: number;
}

export interface ImportTaskProgress {
  total: number;
  waiting: number;
  processing: number;
  succeeded: number;
  failed: number;
}

export interface ImportItem {
  id: number;
  taskId: string;
  /** 这条导入属于谁。老库里的历史任务没有归属人，是 null。 */
  userId: string | null;
  repository: StarredRepository;
  status: ImportItemStatus;
  failureStage: ImportFailureStage | null;
  errorMessage: string | null;
  retryCount: number;
  /**
   * 首页上摆在哪儿。fresh：还在「刚带回来的」或第一次同步里；wall：收进墙里时还没
   * 整理成，仍按点星时间摆着（后来整理好了也记在这一档）；history：首页不用再管它
   */
  shelf: ImportShelf;
  /** 停下的那批里点了「再试一次」：只有这一个接着跑 */
  solo: boolean;
}

export type ImportShelf = "fresh" | "wall" | "history";

export interface ImportTask {
  id: string;
  status: "running" | "completed";
  /** 这次同步是什么时候开始的（ISO 字符串） */
  createdAt: string;
  progress: ImportTaskProgress;
  items: ImportItem[];
}

/**
 * 正在查看或操作导入任务、导入预览的人。单人版留下的任务没有归属人，归站主，
 * 所以站主要带上 includeUnowned；漏了就会悄悄看不到自己的历史任务。
 */
export interface ImportViewer {
  userId: string;
  includeUnowned: boolean;
}

export interface ImportQueue {
  createPreview(
    userId: string,
    repositories: StarredRepository[],
    existingRepositoryIds: Set<number>,
    unavailableCount: number
  ): ImportPreview;
  getPreview(id: string): ImportPreview | null;
  /** 只能开始自己的导入预览，别人的当不存在。 */
  start(previewId: string, viewer: ImportViewer): ImportTask;
  /** 不是这个人的任务就当不存在。 */
  getTask(id: string, viewer: ImportViewer): ImportTask | null;
  getLatestTask(userId: string): ImportTask | null;
  /** 首页还要跟着的任务（里面有 history 以外的条目），早的在前。 */
  listOpen(userId: string): ImportTask[];
  /**
   * 「收进墙里」：把这几批里还摆在墙顶上的收起来。正在跑的任务里还没轮到的留着，
   * 停下的任务整个收起来。只是换个位置摆，没整理成的不会因此不见。
   */
  shelve(userId: string, taskIds: string[], knownRepositoryIds: number[]): void;
  /** 取消了星标的，墙上那个没整理成的占位撤掉（和已收藏的自动归档对应）。 */
  dropUnstarred(userId: string, starredRepositoryIds: number[]): void;
  /** 这几批里停下的、首页上还摆着没轮到条目的接着跑。 */
  resumeOpen(userId: string, taskIds: string[]): void;
  claimNext(): ImportItem | null;
  markSucceeded(itemId: number): void;
  markFailed(
    itemId: number,
    stage: ImportFailureStage,
    errorMessage: string
  ): void;
  /** 只能重试这个人自己任务里的导入项，别人的当不存在。 */
  retry(itemId: number, viewer: ImportViewer): void;
  /** 把这个人在跑的任务都停下，没轮到的条目原样留着，随时可以继续。 */
  stopAll(userId: string): void;
  /** 把停下的任务重新排进队列。 */
  resume(taskId: string): void;
  recoverInterrupted(): void;
  /** 只导出这个人的导入任务，别人的不能混进他的业务导出。 */
  exportData(viewer: ImportViewer): { tasks: ImportTask[] };
  close(): void;
}
