// 向量接口有两种写法：OpenAI 的 /embeddings（多数服务商和中转站都是它）和 Gemini 自己的。
// 看接口地址就知道是哪种，不用人选
import type { EmbedderConfiguration, TextPurpose } from "./embedder.ts";

export interface EmbeddingFormat {
  url: string;
  headers: Record<string, string>;
  body(texts: string[], purpose: TextPurpose): unknown;
  /** 按问的顺序取出每段的数字；不是这种写法的返回就给 null */
  read(answer: unknown): unknown[] | null;
}

const geminiHost = "generativelanguage.googleapis.com";

export function formatOf({
  baseUrl,
  model,
  apiKey,
}: EmbedderConfiguration): EmbeddingFormat {
  const base = baseUrl.replace(/\/+$/u, "");
  const { host, origin } = new URL(base);
  // Google 的地址从文档里抄来有好几种（/v1beta、/v1beta/openai、一整条带模型名的），都认
  if (host === geminiHost) return gemini(`${origin}/v1beta`, model, apiKey);
  if (base.endsWith("/v1beta")) return gemini(base, model, apiKey);
  return {
    url: `${base}/embeddings`,
    headers: { authorization: `Bearer ${apiKey}` },
    body: (texts) => ({ model, input: texts }),
    read(answer) {
      const rows = (answer as { data?: unknown } | null)?.data;
      if (!Array.isArray(rows)) return null;
      return (rows as Array<{ index?: number; embedding?: unknown } | null>)
        .map((row, at) => ({ at: row?.index ?? at, values: row?.embedding }))
        .sort((a, b) => a.at - b.at)
        .map(({ values }) => values);
    },
  };
}

function gemini(
  base: string,
  modelName: string,
  apiKey: string
): EmbeddingFormat {
  const model = `models/${modelName.replace(/^models\//u, "")}`;
  // 收藏和搜索的那句话要分开标明，才找得准。第二代起写在文字里，之前的用单独一项
  const marksInText = /\/gemini-embedding-[2-9]/u.test(model);
  return {
    url: `${base}/${model}:batchEmbedContents`,
    headers: { "x-goog-api-key": apiKey },
    // 一段一个请求：第二代把放在同一个请求里的几段揉成一个向量
    body: (texts, purpose) => ({
      requests: texts.map((text) => ({
        model,
        content: {
          parts: [{ text: marksInText ? marked(text, purpose) : text }],
        },
        ...(marksInText
          ? {}
          : {
              taskType:
                purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
            }),
      })),
    }),
    read(answer) {
      const rows = (answer as { embeddings?: unknown } | null)?.embeddings;
      if (!Array.isArray(rows)) return null;
      return (rows as Array<{ values?: unknown } | null>).map(
        (row) => row?.values
      );
    },
  };
}

function marked(text: string, purpose: TextPurpose): string {
  return purpose === "query"
    ? `task: search result | query: ${text}`
    : `title: none | text: ${text}`;
}
