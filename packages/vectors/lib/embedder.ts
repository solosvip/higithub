/**
 * 调向量接口：一次给几段文字，按顺序拿回几个向量。两种写法的差别都在 formats.ts 里。
 * 拿回来的都换算成单位长度，之后比相近程度只要对应相乘再加起来。
 */
import { type EmbeddingFormat, formatOf } from "./formats.ts";

export interface EmbedderConfiguration {
  /** 写到 /v1 为止，比如 https://api.example.com/v1；Gemini 写到 /v1beta */
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 这段文字是收藏的介绍，还是搜索时打的那句话：有的模型要分开说明才找得准 */
export type TextPurpose = "document" | "query";

export type Embedder = (
  texts: string[],
  purpose: TextPurpose
) => Promise<Float32Array[]>;

export class EmbeddingError extends Error {
  /**
   * later  过一会儿再试可能就好：限流、服务商故障、连不上
   * input  它不收这几段文字：换一段，或一段一段给，可能就行
   * setup  密钥、地址、额度这类：不去改设置，试多少次都一样
   */
  readonly kind: "later" | "input" | "setup";

  constructor(message: string, kind: EmbeddingError["kind"]) {
    super(message);
    this.name = "EmbeddingError";
    this.kind = kind;
  }
}

const inputStatuses = new Set([400, 413, 422]);
/** Gemini 密钥不对、所在地区不让用时，回的也是 400，只能从它的原话里认出来 */
const setupWords = /API_KEY_INVALID|FAILED_PRECONDITION/u;

export function createEmbedder(
  configuration: EmbedderConfiguration,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {}
): Embedder {
  const fetchImplementation = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const format = formatOf(configuration);
  // 服务商的原话里万一带着密钥，先遮掉再给人看、再存
  const words = (text: string) =>
    providerWords(text.replaceAll(configuration.apiKey, "***"));

  return async (texts, purpose) => {
    let response: Response;
    let body: string;
    try {
      response = await fetchImplementation(format.url, {
        method: "POST",
        headers: {
          ...format.headers,
          "content-type": "application/json",
        },
        body: JSON.stringify(format.body(texts, purpose)),
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.text();
    } catch (error) {
      throw new EmbeddingError(
        error instanceof Error && error.name === "TimeoutError"
          ? `向量接口 ${Math.round(timeoutMs / 1_000)} 秒没有回应`
          : "连不上向量接口，请检查接口地址和网络",
        "later"
      );
    }
    if (!response.ok) {
      const { status } = response;
      throw new EmbeddingError(
        `向量接口报错（HTTP ${status}）：${words(body)}`,
        status === 429 || status >= 500
          ? "later"
          : inputStatuses.has(status) && !setupWords.test(body)
            ? "input"
            : "setup"
      );
    }
    const vectors = readVectors(body, format);
    if (!vectors) {
      throw new EmbeddingError(
        `看不懂向量接口的返回，它可能不是向量模型：${words(body)}`,
        "setup"
      );
    }
    // 有的中转站接第二代 Gemini 时，把一批揉成一个给回来：改成一段一段问就对了
    if (vectors.length !== texts.length) {
      throw new EmbeddingError(
        `向量接口的结果对不上：给了 ${texts.length} 段文字，回了 ${vectors.length} 个向量`,
        texts.length > 1 ? "input" : "setup"
      );
    }
    return vectors;
  };
}

/** 一段文字一个向量；看不懂返回 null */
function readVectors(
  body: string,
  format: EmbeddingFormat
): Float32Array[] | null {
  let answer: unknown;
  try {
    answer = JSON.parse(body);
  } catch {
    return null;
  }
  const vectors = format
    .read(answer)
    ?.map((values) => (Array.isArray(values) ? unitVector(values) : null));
  return vectors?.length && vectors.every((vector) => vector !== null)
    ? vectors
    : null;
}

function unitVector(values: unknown[]): Float32Array | null {
  const length = Math.hypot(...(values as number[]));
  return length > 0 && Number.isFinite(length)
    ? Float32Array.from(values as number[], (value) => value / length)
    : null;
}

/** 服务商的原话：JSON 里有 error.message / message 就取它，否则取原文，太长截断 */
function providerWords(text: string): string {
  let words = text.trim();
  try {
    const { error, message } = JSON.parse(words) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    const said = typeof error === "string" ? error : error?.message;
    words = String(said ?? message ?? words).trim();
  } catch {
    // 不是 JSON，用原文
  }
  return words.length > 300
    ? `${words.slice(0, 300)}…`
    : words || "（没有说明）";
}
