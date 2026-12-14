// 整理器对外的数据长什么样
import type { RepositorySnapshot } from "../../github/index.ts";

export type OrganizerErrorCode =
  | "not_configured"
  | "unauthorized"
  | "quota"
  | "timeout"
  | "network"
  | "invalid_response";

export class OrganizerError extends Error {
  readonly code: OrganizerErrorCode;
  /** 这次失败是不是「再试一次可能就好了」那种偶发故障 */
  readonly retryable: boolean;
  /** AI 写出来了但不合要求时，哪里不合格；别的失败没有 */
  readonly rejection: string | undefined;

  constructor(
    code: OrganizerErrorCode,
    message: string,
    retryable = false,
    rejection?: string
  ) {
    super(message);
    this.name = "OrganizerError";
    this.code = code;
    this.retryable = retryable;
    this.rejection = rejection;
  }
}

export interface CategoryOption {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  /** 用户写的分类说明：什么样的项目放这里；没写就不带 */
  note?: string;
}

/** 标签表里的一个用途标签 */
export interface UsageTagOption {
  name: string;
  /** 用户写的标签说明：什么样的项目贴它；没写就不带 */
  note?: string;
}

/** 「怎么用上」里的几种形态，存的就是给人看的说法 */
export const usageForms = [
  "网页",
  "桌面软件",
  "手机 App",
  "命令行",
  "浏览器插件",
  "代码库",
  "AI 技能包",
  "资料",
] as const;

export type UsageForm = (typeof usageForms)[number];

/** 怎么用上：是什么形态的东西，用之前要不要先搭服务、填密钥 */
export interface Usage {
  forms: UsageForm[];
  /** 要自己部署 */
  selfHost: boolean;
  /** 要填密钥 */
  needsKey: boolean;
}

/** 用途标签怎么贴：usageTags 从标签表里挑；表里没有合适的，另提在 suggestedTags 里 */
export interface TagChoice {
  usageTags: string[];
  suggestedTags?: string[];
}

export interface Organization extends TagChoice {
  oneLine: string;
  detailedSummary: string;
  capabilities: string[];
  scenarios: string[];
  categoryId: string;
  techTags: string[];
  newCategorySuggestion: string | null;
  /** v0.43.0 之前整理的没有这一项 */
  usage?: Usage;
  /** 别人会怎么叫它；v0.43.0 之前整理的没有这一项 */
  aliases?: string[];
}

export interface RepositoryOrganizer {
  organize(input: {
    repository: RepositorySnapshot;
    categories: CategoryOption[];
    tags: UsageTagOption[];
  }): Promise<Organization>;
  /** 只重挑用途标签：照已经写好的整理结果挑，不用再读 README */
  pickTags(input: {
    repository: Pick<
      RepositorySnapshot,
      "fullName" | "description" | "topics" | "primaryLanguage"
    >;
    organization: Pick<
      Organization,
      "oneLine" | "detailedSummary" | "capabilities" | "scenarios"
    >;
    tags: UsageTagOption[];
  }): Promise<TagChoice>;
}
