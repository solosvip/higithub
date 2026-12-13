/**
 * 调生图接口画一张封面，拿回原图（还没压缩）。
 * 兼容两种服务商：提交后直接返回图片（图片数据或图片地址）；先返回任务号、再轮询取图。
 * 出错时把服务商的原话带出来（密钥遮掉），并标明值不值得重试：鉴权、余额重试也没用；
 * 限流、服务商故障、服务商那边任务失败、超时、连不上可以过一会儿再试。
 */

import { maxUploadBytes } from "./compress.ts";

export interface ImageGeneratorConfiguration {
  /** 写到 /v1 为止，比如 https://api.example.com/v1 */
  baseUrl: string;
  model: string;
  apiKey: string;
  /**
   * 使用者在设置里加的额外请求参数（比如 quality、resolution）。
   * 可以改写默认的 size（有的服务商只认像素写法），但顶替不了 model、prompt、n。
   */
  extraParameters?: Record<string, unknown> | undefined;
}

/**
 * 封面固定是 2:1 的横图，请求里一律要 2:1，不让服务商默认出方图再由我们裁。
 * 服务商的模型不支持 2:1 时，它会报错，页面照原话显示，使用者换一个支持的模型。
 */
const coverSize = "2:1";

export interface ImageGenerator {
  generate(prompt: string): Promise<Uint8Array>;
}

export class ImageGenerationError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "ImageGenerationError";
    this.retryable = retryable;
  }
}

// 一张图通常半分钟左右，给足五分钟；原图和上传的图一样，超过 10MB 不收
const defaultTimeoutMs = 5 * 60_000;
const defaultPollIntervalMs = 3_000;

export function createImageGenerator(
  configuration: ImageGeneratorConfiguration,
  options: {
    fetch?: typeof fetch;
    pollIntervalMs?: number;
    timeoutMs?: number;
  } = {}
): ImageGenerator {
  const fetchImplementation = options.fetch ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? defaultPollIntervalMs;
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
  const baseUrl = configuration.baseUrl.replace(/\/+$/u, "");
  const headers = {
    authorization: `Bearer ${configuration.apiKey}`,
    "content-type": "application/json",
  };

  // 服务商的原话里万一带着密钥，先遮掉再给人看、再存
  const words = (text: string) =>
    providerWords(
      configuration.apiKey ? text.replaceAll(configuration.apiKey, "***") : text
    );

  // 当场出图的服务商一次请求就要等到图画完，所以等待时间和整张图的时限一样
  const request = async (
    url: string,
    init: RequestInit,
    waitMs: number
  ): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchImplementation(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(waitMs),
      });
    } catch (error) {
      throw new ImageGenerationError(
        error instanceof Error && error.name === "TimeoutError"
          ? `生图接口 ${Math.round(waitMs / 1_000)} 秒没有回应，先停下了`
          : "连不上生图接口，请检查接口地址和网络",
        true
      );
    }
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      throw new ImageGenerationError(
        `生图接口报错（HTTP ${response.status}）：${words(text)}`,
        response.status === 429 || response.status >= 500
      );
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ImageGenerationError(
        `看不懂生图接口的返回：${words(text)}`,
        false
      );
    }
  };

  const download = async (imageUrl: string): Promise<Uint8Array> => {
    let response: Response;
    try {
      // 图片放在服务商的存储上，下载时不带密钥
      response = await fetchImplementation(imageUrl, {
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ImageGenerationError(
        "生成好的图片下载不下来，请稍后重试",
        true
      );
    }
    if (!response.ok) {
      throw new ImageGenerationError(
        `生成好的图片下载不下来（HTTP ${response.status}）`,
        response.status >= 500
      );
    }
    const image = new Uint8Array(await response.arrayBuffer());
    if (image.byteLength > maxUploadBytes) {
      throw new ImageGenerationError("生成的图片超过 10MB，用不了", false);
    }
    return image;
  };

  // 结果里的一张图：图片数据直接用，图片地址就去下载
  const takeImage = async (item: unknown): Promise<Uint8Array | null> => {
    const image = (item ?? {}) as { b64_json?: unknown; url?: unknown };
    if (typeof image.b64_json === "string") {
      return new Uint8Array(Buffer.from(image.b64_json, "base64"));
    }
    const url = Array.isArray(image.url) ? image.url[0] : image.url;
    return typeof url === "string" ? download(url) : null;
  };

  return {
    async generate(prompt) {
      const submitted = await request(
        `${baseUrl}/images/generations`,
        {
          method: "POST",
          body: JSON.stringify({
            size: coverSize,
            ...configuration.extraParameters,
            model: configuration.model,
            prompt,
            n: 1,
          }),
        },
        timeoutMs
      );
      const data = (submitted as { data?: unknown }).data;
      const first = (Array.isArray(data) ? data[0] : data) as
        { task_id?: unknown; id?: unknown } | undefined;
      const direct = await takeImage(first);
      if (direct) return direct;
      const taskId = first?.task_id ?? first?.id;
      if (typeof taskId !== "string") {
        throw new ImageGenerationError(
          `看不懂生图接口的返回：${words(JSON.stringify(submitted))}`,
          false
        );
      }

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
        let polled: { data?: Record<string, unknown> };
        try {
          polled = (await request(
            `${baseUrl}/tasks/${encodeURIComponent(taskId)}`,
            { method: "GET" },
            30_000
          )) as { data?: Record<string, unknown> };
        } catch (error) {
          // 服务商偶尔出错或网络断一下时，任务还在那边画着，接着等；鉴权这类问题才停
          if (error instanceof ImageGenerationError && error.retryable)
            continue;
          throw error;
        }
        const task = polled.data ?? {};
        const status = String(task.status ?? "").toLowerCase();
        if (["completed", "succeeded", "success"].includes(status)) {
          const result = (task.result ?? {}) as { images?: unknown[] };
          const image = await takeImage(result.images?.[0]);
          if (image) return image;
          throw new ImageGenerationError(
            `生图任务完成了，但没给图片：${words(JSON.stringify(polled))}`,
            false
          );
        }
        if (["failed", "error", "cancelled", "canceled"].includes(status)) {
          throw new ImageGenerationError(
            `生图任务失败：${words(JSON.stringify(task.error ?? task.fail_reason ?? polled))}`,
            true
          );
        }
      }
      throw new ImageGenerationError(
        `等了 ${Math.round(timeoutMs / 60_000) || 1} 分钟还没生成完，先停下了`,
        true
      );
    },
  };
}

/** 服务商的原话：JSON 里有 error.message / message 就取它，否则取原文，太长截断 */
function providerWords(text: string): string {
  let words = text.trim();
  try {
    const body = JSON.parse(words) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    const message =
      typeof body.error === "string"
        ? body.error
        : (body.error?.message ?? body.message);
    if (typeof message === "string" && message.trim()) words = message.trim();
  } catch {
    // 不是 JSON，用原文
  }
  return words.length > 300
    ? `${words.slice(0, 300)}…`
    : words || "（没有说明）";
}
