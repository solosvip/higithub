// 找到封面图的地址并下载下来，顺带检查大小和是不是图片
import { GitHubRepositoryError, notFound, rateLimited } from "./api.ts";
import { isPrivateHost } from "./readme-images.ts";

// GitHub 只在 GraphQL 接口里说明「这张预览图是不是项目自己设置的」
export const projectCoverQuery = `query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    usesCustomOpenGraphImage
    openGraphImageUrl
  }
}`;

// 和上传封面的上限一样
const maxImageBytes = 10 * 1024 * 1024;

/** 文件列表里的文件（不要文件夹），给挑图用 */
export function readTreeFiles(
  body: unknown
): Array<{ path: string; size: number }> {
  const tree = (body as { tree?: unknown } | null)?.tree;
  if (!Array.isArray(tree)) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "GitHub 返回了无法识别的文件列表"
    );
  }
  return tree.flatMap((entry: unknown) => {
    const { type, path, size } = (entry ?? {}) as Record<string, unknown>;
    return type === "blob" &&
      typeof path === "string" &&
      typeof size === "number"
      ? [{ path, size }]
      : [];
  });
}

/**
 * 按顺序下载，拿到第一张真是图片的就停，最多试 3 张；图片不在了（4xx）或下载下来不是图片就试下一张。
 * 一张都没拿到：有下载失败的报那个失败，否则返回 null。
 */
export async function downloadFirstImage(
  fetchImplementation: typeof fetch,
  imageUrls: string[],
  what: string
): Promise<Uint8Array | null> {
  let failure: GitHubRepositoryError | null = null;
  for (const imageUrl of imageUrls.slice(0, 3)) {
    try {
      const image = await downloadImage(fetchImplementation, imageUrl, what, {
        missingIsEmpty: true,
      });
      if (image) return image;
    } catch (error) {
      if (!(error instanceof GitHubRepositoryError)) throw error;
      failure = error;
    }
  }
  if (failure) throw failure;
  return null;
}

/** 项目自己设置了预览图时返回图片地址，没设置时返回 null */
export function readProjectCoverUrl(body: unknown): string | null {
  const { data, errors } = (body ?? {}) as {
    data?: { repository?: Record<string, unknown> | null };
    errors?: Array<{ type?: string }>;
  };
  const errorType = errors?.[0]?.type;
  if (errorType === "NOT_FOUND") {
    throw new GitHubRepositoryError("not_found", notFound);
  }
  if (errorType === "RATE_LIMITED") {
    throw new GitHubRepositoryError("rate_limited", rateLimited);
  }
  const repository = data?.repository;
  if (errors?.length || !repository) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "GitHub 返回了无法识别的封面信息"
    );
  }
  if (repository.usesCustomOpenGraphImage !== true) return null;
  const imageUrl = repository.openGraphImageUrl;
  if (
    typeof imageUrl !== "string" ||
    !URL.canParse(imageUrl) ||
    new URL(imageUrl).protocol !== "https:"
  ) {
    throw new GitHubRepositoryError(
      "invalid_response",
      "项目封面的图片地址无效或不安全"
    );
  }
  return imageUrl;
}

/**
 * 下载一张图：图片放在别的服务器上，下载时不带用户的 GitHub 授权；边读边数，超过 10MB 就停。
 * 跳转自己一步步跟，每一步都查地址：只走 https、不进内网，最多跳 5 次。
 * 下载下来不是常见图片（比如其实是个网页、是 svg）、跳到不安全的地址返回 null；
 * missingIsEmpty 时，图片不在了（4xx）也返回 null；其余下载失败抛出带原因的错误。
 */
export async function downloadImage(
  fetchImplementation: typeof fetch,
  imageUrl: string,
  what: string,
  options: { missingIsEmpty?: boolean } = {}
): Promise<Uint8Array | null> {
  let response: Response | null = null;
  let url = imageUrl;
  for (let hop = 0; hop <= 5; hop += 1) {
    try {
      response = await fetchImplementation(url, {
        headers: { "user-agent": "HiGitHub" },
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GitHubRepositoryError("network", `${what}下载失败，请稍后重试`);
    }
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) break;
    await response.body?.cancel();
    if (!URL.canParse(location, url)) return null;
    const next = new URL(location, url);
    if (next.protocol !== "https:" || isPrivateHost(next.hostname)) {
      return null;
    }
    url = next.href;
    response = null;
  }
  if (!response) return null;
  if (
    options.missingIsEmpty &&
    response.status >= 400 &&
    response.status < 500
  ) {
    return null;
  }
  if (!response.ok) {
    throw new GitHubRepositoryError(
      "network",
      `${what}下载失败（图片服务器返回 ${response.status}）`
    );
  }
  const contentType = response.headers.get("content-type")?.toLowerCase();
  if (
    contentType &&
    (!contentType.startsWith("image/") || contentType.includes("svg"))
  ) {
    await response.body?.cancel();
    return null;
  }
  const tooLarge = new GitHubRepositoryError(
    "invalid_response",
    `${what}超过 10MB，没有下载`
  );
  if (Number(response.headers.get("content-length")) > maxImageBytes) {
    throw tooLarge;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > maxImageBytes) throw tooLarge;
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof GitHubRepositoryError) throw error;
    throw new GitHubRepositoryError(
      "network",
      `${what}下载时断开了，请稍后重试`
    );
  }
  const image = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    image.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return looksLikeImage(image) ? image : null;
}

/** 看文件开头的几个字节认图片：PNG、JPEG、GIF、WebP、AVIF/HEIC */
function looksLikeImage(bytes: Uint8Array): boolean {
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.slice(start, end));
  return (
    (bytes[0] === 0x89 && ascii(1, 4) === "PNG") ||
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    ascii(0, 4) === "GIF8" ||
    (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") ||
    ascii(4, 8) === "ftyp"
  );
}
