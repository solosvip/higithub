// 「全部重新整理」的后台排队：对外的数据长什么样、有哪些方法

/** all＝文字和标签都重写；tags＝只重挑用途标签 */
export type ReorganizeMode = "all" | "tags";

/**
 * sampling 正在跑样品 → sampled 样品好了等用户看 → running 正在跑剩下的 → done 跑完；
 * 中途停下是 stopped（样品阶段停的，继续时还是先把样品跑完）
 */
export type ReorganizePhase =
  "sampling" | "sampled" | "running" | "stopped" | "done";

export interface ReorganizeRun {
  mode: ReorganizeMode;
  phase: ReorganizePhase;
  /** 这一段一共几个：样品阶段是样品的数，之后是全部 */
  target: number;
  /** 这一段处理完几个（成了的和没成的都算） */
  done: number;
  /** 这一段还要处理几个，也就是还要调用几次 AI */
  left: number;
  /** 一共几个 */
  total: number;
  /** 手头正在处理的那条收藏 */
  current: number | null;
  /** 没等用户按停、自己停下的原因 */
  note: string | null;
  /** 整理好的样品（收藏编号） */
  samples: number[];
  failed: Array<{
    id: number;
    collectionId: number;
    reason: string;
    /** 已经点了再试，还没出结果 */
    retrying: boolean;
  }>;
  /** 后台手上还有活 */
  busy: boolean;
}

export interface ReorganizeItem {
  id: number;
  userId: string;
  mode: ReorganizeMode;
  collectionId: number;
  /** 用户单独点了「再试一次」的 */
  retry: boolean;
}

/** 每人同时只有一趟；「到此为止」以后这一趟就不留了，已经换上的新内容在收藏里 */
export interface ReorganizeQueue {
  /** 开一趟：前 sampleSize 个是样品，跑完自己停下。上一趟还在跑时拒绝 */
  start(
    userId: string,
    mode: ReorganizeMode,
    collectionIds: number[],
    sampleSize: number
  ): void;
  current(userId: string): ReorganizeRun | null;
  /** 看过样品接着跑剩下的；或者停下以后接着跑 */
  proceed(userId: string): void;
  /** 停下；手头那个做完为止。note 是网站自己停下时的原因 */
  stop(userId: string, note?: string): void;
  /** 到此为止 */
  finish(userId: string): void;
  retry(userId: string, itemId: number): void;
  claimNext(): ReorganizeItem | null;
  markSucceeded(itemId: number): void;
  markFailed(itemId: number, reason: string): void;
  /** 这一条没轮到就不算了（中途归档了、标签改成自己定的了）：从这一趟里拿掉 */
  drop(itemId: number): void;
  /** 放回去等下次继续：接口不能用这类不怪这条收藏的毛病 */
  putBack(itemId: number): void;
  /** 网站重新启动时，做到一半的重新排上 */
  recoverInterrupted(): void;
  close(): void;
}
