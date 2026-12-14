// 整理器：把一个仓库交给 OpenAI 兼容的接口，拿回合格的整理结果
import type { RepositorySnapshot } from "../../github/index.ts";
import {
  organizationSchema,
  organizePrompt,
  pickTagsPrompt,
  pickTagsSchema,
} from "./prompt.ts";
import { OrganizerError, type RepositoryOrganizer } from "./types.ts";
import { validateOrganization, validateTagChoice } from "./validate.ts";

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

/** 问 AI 一件事：要求、材料、要它照着写的结构，和怎么读它的回答 */
interface Question<T> {
  name: string;
  prompt: string;
  input: unknown;
  schema: unknown;
  read: (answer: unknown) => T;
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
  const attempt = async <T>(
    question: Question<T>,
    rejection?: string
  ): Promise<T> => {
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
              { role: "system", content: question.prompt },
              { role: "user", content: JSON.stringify(question.input) },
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
                name: question.name,
                strict: true,
                schema: question.schema,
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
    return question.read(parsed);
  };

  const ask = async <T>(question: Question<T>): Promise<T> => {
    let lastError: OrganizerError | undefined;
    let rejection: string | undefined;
    for (let round = 1; round <= maxAttempts; round += 1) {
      try {
        return await attempt(question, rejection);
      } catch (error) {
        // 鉴权、额度、超时重试也是白等，直接抛给调用方
        if (!(error instanceof OrganizerError) || !error.retryable) throw error;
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
  };

  return {
    organize: ({ repository, categories, tags }) =>
      ask({
        name: "repository_organization",
        prompt: organizePrompt,
        input: { repository: truncateReadme(repository), categories, tags },
        schema: organizationSchema(tags),
        read: (answer) => validateOrganization(answer, categories, repository),
      }),
    pickTags: ({ repository, organization, tags }) =>
      ask({
        name: "repository_usage_tags",
        prompt: pickTagsPrompt,
        // 只带判断用途要看的几样，收藏里存着的别的东西不发出去
        input: {
          repository: {
            fullName: repository.fullName,
            description: repository.description,
            topics: repository.topics,
            primaryLanguage: repository.primaryLanguage,
          },
          organization: {
            oneLine: organization.oneLine,
            detailedSummary: organization.detailedSummary,
            capabilities: organization.capabilities,
            scenarios: organization.scenarios,
          },
          tags,
        },
        schema: pickTagsSchema(tags),
        read: validateTagChoice,
      }),
  };
}
