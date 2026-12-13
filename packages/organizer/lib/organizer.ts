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

export interface Organization {
  oneLine: string;
  detailedSummary: string;
  capabilities: string[];
  scenarios: string[];
  categoryId: string;
  usageTags: string[];
  techTags: string[];
  newCategorySuggestion: string | null;
}

export interface RepositoryOrganizer {
  organize(input: {
    repository: RepositorySnapshot;
    categories: CategoryOption[];
  }): Promise<Organization>;
}

// 推理模型会先想很久再吐字，一次整理跑上几分钟是正常的，不是卡死。
// 上限放到 10 分钟，宁可等，也不要把还在算的请求判成超时白白浪费额度。
const requestTimeoutMs = 600_000;
// 服务可能以 HTTP 200 返回被截断的内容；对这类可恢复错误进行有限重试。
const maxAttempts = 3;
const retryBackoffMs = 1_500;
// README 只把开头这么多字发给 AI：开头就是项目定位和用法，后面多是安装细节、
// 接口清单和更新日志；整份照发，长的能有十几万字，只是白花额度。
const readmeCharacterLimit = 20_000;
const readmeTruncationNote = "\n\n…（README 太长，后面的内容已省略）";

function truncateReadme(repository: RepositorySnapshot): RepositorySnapshot {
  const readme = repository.readme;
  if (!readme || readme.length <= readmeCharacterLimit) return repository;
  return {
    ...repository,
    readme: readme.slice(0, readmeCharacterLimit) + readmeTruncationNote,
  };
}

// 服务商返回的原话截一段带出来。错误信息说实话，排查才不会被带偏。
function providerDetail(body: string): string {
  let message = body;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    message = parsed.error?.message ?? body;
  } catch {
    // 不是 JSON 就用原文
  }
  const flattened = message.replace(/\s+/gu, " ").trim();
  if (!flattened) return "";
  return `：${flattened.length > 160 ? `${flattened.slice(0, 160)}…` : flattened}`;
}

export function createOpenAICompatibleOrganizer(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
  /** 两次重试之间等多久。测试传 0 就不用真的等。 */
  retryBackoffMs?: number;
}): RepositoryOrganizer {
  const fetchImplementation = options.fetch ?? fetch;
  const backoffMs = options.retryBackoffMs ?? retryBackoffMs;
  // rejection：上一次写的哪里不合格。原样重发，AI 多半照样写错，所以要告诉它
  const attempt = async (
    { repository, categories }: Parameters<RepositoryOrganizer["organize"]>[0],
    rejection?: string
  ): Promise<Organization> => {
    let response: Response;
    try {
      response = await fetchImplementation(
        `${options.baseUrl.replace(/\/$/u, "")}/chat/completions`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: options.model,
            temperature: 0.2,
            messages: [
              {
                role: "system",
                content: `你是私人开源项目收藏库的整理员。你的目标不是复述 README，而是帮助不懂技术的收藏者快速判断“这是什么、什么时候值得用、以后该去哪里找”。只返回符合 JSON Schema 的对象。

写作要求：
1. 使用自然、具体、克制的中文，像熟悉项目的朋友在介绍。仓库名、专有名词、编程语言和框架名保留原文。
2. oneLine 用一句话说清项目能替使用者解决什么问题，8 至 40 个字符，不写口号。
3. detailedSummary 写 2 至 3 句、30 至 180 个字符，只保留项目定位、关键做法和收藏价值。不要逐条翻译 README，不罗列安装方式、命令、平台清单或全部数据，不使用“旨在、赋能、大幅提升、该项目提供”等报告腔和营销腔。
4. capabilities 写 2 至 4 项核心能力，每项只表达一种能力；scenarios 写 2 至 4 个具体使用情境，不写同义句。
5. usageTags 写 1 至 4 个用途标签，每个不超过 12 个字符，用来回答“拿它做什么”。优先用中文；Agent、RAG、MCP 这类没有通用中文说法的专有名词保留原文。不要把一句话拆成多个近义标签。
6. techTags 写 1 至 4 个技术标签，每个不超过 20 个字符，只选决定项目技术身份的语言、框架、运行平台或协议。许可证不属于技术标签；不要复制全部 GitHub Topics，不要把用途词放入技术标签。

分类要求：
1. 输入中的 categories 是此刻唯一有效的人工分类树。categoryId 必须逐字选用其中一个 id，不得创造、改写或猜测 ID。
2. path 表示完整分类路径。能准确匹配子分类时优先选择子分类；否则选择最接近的一级分类。
3. 只有现有分类都明显不合适时才选择 other，并用简短中文填写 newCategorySuggestion；其他情况必须返回 null。
4. 分类与标签要服务于以后查找，不要为了显得丰富而增加数量。
5. 有的分类带着 note，是收藏者写的分类说明，说清了什么样的项目放这里。按说明判断：项目符合某个分类的说明，就放进那个分类；说明里写了「一律」「不管什么领域」的，优先于按领域分。`,
              },
              {
                role: "user",
                content: JSON.stringify({
                  repository: truncateReadme(repository),
                  categories,
                }),
              },
              ...(rejection
                ? [
                    {
                      role: "user",
                      content: `你上一次写的不合格：${rejection}。改正这一处，其他要求不变，重新返回完整的对象。`,
                    },
                  ]
                : []),
            ],
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "repository_organization",
                strict: true,
                schema: organizationSchema,
              },
            },
          }),
          signal: AbortSignal.timeout(requestTimeoutMs),
        }
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        // 已经等满 10 分钟了，再等三轮没有意义
        throw new OrganizerError("timeout", "AI 整理超时，请重试");
      }
      throw new OrganizerError("network", "无法连接 AI 服务，请稍后重试", true);
    }
    if (!response.ok) {
      const detail = providerDetail(await response.text());
      if (response.status === 401 || response.status === 403) {
        throw new OrganizerError(
          "unauthorized",
          `AI 服务拒绝了这次请求${detail}`
        );
      }
      if (response.status === 402 || response.status === 429) {
        throw new OrganizerError("quota", `AI 服务额度不足或请求过多${detail}`);
      }
      throw new OrganizerError(
        "network",
        `AI 服务返回了 ${response.status}${detail}`,
        response.status >= 500
      );
    }

    let content: string;
    try {
      const body = (await response.json()) as {
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: string };
        }>;
      };
      const choice = body.choices?.[0];
      // 上游出错时 HTTP 仍是 200，内容却是半截的，只能靠 finish_reason 认出来
      if (choice?.finish_reason === "error" || !choice?.message?.content) {
        throw new OrganizerError(
          "invalid_response",
          "AI 服务商这次没能生成内容，请重试",
          true
        );
      }
      content = choice.message.content;
    } catch (error) {
      if (error instanceof OrganizerError) throw error;
      throw new OrganizerError(
        "invalid_response",
        "AI 返回的不是有效响应，请重试",
        true
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new OrganizerError(
        "invalid_response",
        "AI 返回的内容被截断了，请重试",
        true
      );
    }
    return validateOrganization(parsed, categories, repository);
  };

  return {
    async organize(input) {
      let lastError: OrganizerError | undefined;
      let rejection: string | undefined;
      for (let round = 1; round <= maxAttempts; round += 1) {
        try {
          return await attempt(input, rejection);
        } catch (error) {
          // 鉴权、额度、超时重试也是白等，直接抛给调用方
          if (!(error instanceof OrganizerError) || !error.retryable)
            throw error;
          lastError = error;
          rejection = error.rejection ?? rejection;
          if (round < maxAttempts) {
            await new Promise((resolve) =>
              setTimeout(resolve, backoffMs * round)
            );
          }
        }
      }
      throw lastError as OrganizerError;
    },
  };
}

const organizationSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "oneLine",
    "detailedSummary",
    "capabilities",
    "scenarios",
    "categoryId",
    "usageTags",
    "techTags",
    "newCategorySuggestion",
  ],
  properties: {
    oneLine: { type: "string", minLength: 8, maxLength: 40 },
    detailedSummary: { type: "string", minLength: 30, maxLength: 180 },
    capabilities: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "string", maxLength: 30 },
    },
    scenarios: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "string", maxLength: 40 },
    },
    categoryId: { type: "string" },
    usageTags: {
      type: "array",
      minItems: 1,
      maxItems: 4,
      items: { type: "string", maxLength: 12 },
    },
    techTags: {
      type: "array",
      minItems: 1,
      maxItems: 4,
      items: { type: "string", maxLength: 20 },
    },
    newCategorySuggestion: {
      type: ["string", "null"],
      maxLength: 20,
    },
  },
} as const;

function validateOrganization(
  value: unknown,
  categories: CategoryOption[],
  repository: RepositorySnapshot
): Organization {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidResponse("返回的不是一个对象");
  }
  const candidate = value as Record<string, unknown>;
  const oneLine = requiredChineseString("一句话说明", candidate.oneLine, 8, 40);
  const detailedSummary = requiredChineseString(
    "详细摘要",
    candidate.detailedSummary,
    30,
    180
  );
  const capabilities = requiredChineseStringArray(
    "核心能力",
    candidate.capabilities,
    2,
    4,
    30
  );
  const scenarios = requiredChineseStringArray(
    "使用情境",
    candidate.scenarios,
    2,
    4,
    40
  );
  // 用途标签不强制中文：Agent、RAG、MCP 这些词硬翻成中文反而看不懂
  const usageTags = requiredTags("用途标签", candidate.usageTags, 12);
  const techTags = removeLicenseTags(
    requiredTags("技术标签", candidate.techTags, 20),
    repository
  );
  if (!techTags.length) {
    throw invalidResponse("技术标签里只填了许可证，去掉后一个都不剩");
  }
  const categoryId = requiredString("分类", candidate.categoryId);
  if (!categories.some((category) => category.id === categoryId)) {
    throw invalidResponse(
      `\u5206\u7c7b\u300c${categoryId}\u300d\u4e0d\u5728\u4f60\u7684\u5206\u7c7b\u8868\u91cc`
    );
  }
  const suggestion = candidate.newCategorySuggestion;
  if (suggestion !== null && typeof suggestion !== "string") {
    throw invalidResponse("新分类建议既不是文字也不是空");
  }
  if (categoryId === "other" && !suggestion?.trim()) {
    throw invalidResponse("归到了「其他」却没给出新分类建议");
  }
  if (suggestion?.trim() && !/[\u3400-\u9fff]/u.test(suggestion)) {
    throw invalidResponse("新分类建议里没有中文");
  }
  return {
    oneLine,
    detailedSummary,
    capabilities,
    scenarios,
    categoryId,
    usageTags,
    techTags,
    newCategorySuggestion: suggestion?.trim() || null,
  };
}

function removeLicenseTags(
  tags: string[],
  repository: RepositorySnapshot
): string[] {
  const licenseNames = new Set(
    [repository.license?.name, repository.license?.spdxId]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLocaleLowerCase())
  );
  return tags.filter((tag) => !licenseNames.has(tag.toLocaleLowerCase()));
}

function requiredChineseString(
  field: string,
  value: unknown,
  minLength: number,
  maxLength: number
): string {
  const result = requiredString(field, value, maxLength);
  if (result.length < minLength) {
    throw invalidResponse(
      `${field}\u53ea\u6709 ${result.length} \u4e2a\u5b57\uff0c\u8981\u6c42 ${minLength} \u5230 ${maxLength} \u4e2a\u5b57`
    );
  }
  if (!/[\u3400-\u9fff]/u.test(result)) {
    throw invalidResponse(`${field}\u91cc\u6ca1\u6709\u4e2d\u6587`);
  }
  return result;
}

function requiredString(
  field: string,
  value: unknown,
  maxLength = Number.POSITIVE_INFINITY
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw invalidResponse(`${field}是空的`);
  }
  const result = value.trim();
  if (result.length > maxLength) {
    throw invalidResponse(
      `${field}有 ${result.length} 个字，超过了 ${maxLength} 个字的上限`
    );
  }
  return result;
}

function requiredStringArray(
  field: string,
  value: unknown,
  minItems: number,
  maxItems: number,
  maxItemLength: number
): string[] {
  if (!Array.isArray(value)) throw invalidResponse(`${field}不是一组内容`);
  if (value.length < minItems || value.length > maxItems) {
    throw invalidResponse(
      `${field}写了 ${value.length} 条，要求 ${minItems} 到 ${maxItems} 条`
    );
  }
  const result = value.map((item) =>
    requiredString(field, item, maxItemLength)
  );
  const unique = [
    ...new Map(result.map((item) => [item.toLocaleLowerCase(), item])).values(),
  ];
  if (unique.length < minItems) {
    throw invalidResponse(`${field}去重后只剩 ${unique.length} 条，写重复了`);
  }
  return unique;
}

/**
 * 标签里有超长的只丢掉那一个：专有名词本来就短不了（比如 23 个字的 Kitty Graphics
 * Protocol），AI 重写几遍还是它，不能为一个标签作废整份结果。全都超长才算不合格。
 */
function requiredTags(
  field: string,
  value: unknown,
  maxLength: number
): string[] {
  const fitting = Array.isArray(value)
    ? value.filter(
        (tag) => typeof tag !== "string" || tag.trim().length <= maxLength
      )
    : [];
  return requiredStringArray(
    field,
    fitting.length ? fitting : value,
    1,
    4,
    maxLength
  );
}

function requiredChineseStringArray(
  field: string,
  value: unknown,
  minItems: number,
  maxItems: number,
  maxItemLength: number
): string[] {
  const result = requiredStringArray(
    field,
    value,
    minItems,
    maxItems,
    maxItemLength
  );
  const foreign = result.find((item) => !/[\u3400-\u9fff]/u.test(item));
  if (foreign) throw invalidResponse(`${field}里的「${foreign}」不是中文`);
  return result;
}

// 校验不通过多半是模型这一次没发挥好，重新生成往往就对了，所以算可重试
function invalidResponse(reason: string): OrganizerError {
  return new OrganizerError(
    "invalid_response",
    `AI 返回的内容不符合要求：${reason}`,
    true,
    reason
  );
}
