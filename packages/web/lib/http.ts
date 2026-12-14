// 收请求、发回应的小工具：读表单、发网页和数据、安全响应头
import type { IncomingMessage, ServerResponse } from "node:http";

import { CoverError, coverUpload, maxUploadBytes } from "../../covers/index.ts";

/** 表单里两种标签的字段名 */
export type TagKind = "usageTag" | "techTag";

export function submittedTags(form: URLSearchParams, name: TagKind): string[] {
  const added = form.get(`${name}Added`) ?? "";
  return [
    ...form.getAll(name),
    ...added.split(/\r?\n/u).filter((line) => line !== ""),
  ];
}

export function redirectToDraftPreview(
  response: ServerResponse,
  draftId: string
): void {
  response.writeHead(303, {
    location: `/drafts/${encodeURIComponent(draftId)}/preview`,
  });
  response.end();
}

export function sendHtml(
  response: ServerResponse,
  status: number,
  html: string
): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(html);
}

export function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown
): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

// 脚本和样式只许本站自己的；图片放宽为任意 https，收藏主人的头像在 GitHub 的图片域名上
export function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader("cache-control", "no-store");
  response.setHeader(
    "content-security-policy",
    "default-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; " +
      "base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://github.com"
  );
  response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("x-frame-options", "DENY");
}

export function isTrustedWriteRequest(
  request: IncomingMessage,
  baseUrl: URL
): boolean {
  const fetchSite = request.headers["sec-fetch-site"];
  if (fetchSite === "cross-site") return false;
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).origin === baseUrl.origin;
  } catch {
    return false;
  }
}

export function getBaseUrl(request: IncomingMessage, configured?: string): URL {
  if (configured) return new URL(configured);
  const host = request.headers.host;
  if (!host) throw new Error("请求缺少 Host");
  return new URL(`http://${host}`);
}

// 上传表单里除了图片还有分隔线和字段名，多留一点余量
const uploadOverheadBytes = 64 * 1024;

/** 读带文件的上传表单 */
export async function readUpload(request: IncomingMessage): Promise<FormData> {
  const body = await readBody(
    request,
    maxUploadBytes + uploadOverheadBytes,
    `图片太大了，支持 ${coverUpload.hint}`
  );
  return new Response(body, {
    headers: { "content-type": request.headers["content-type"] ?? "" },
  }).formData();
}

export async function readForm(
  request: IncomingMessage,
  limit = 8_192,
  tooLarge = "表单内容过大"
): Promise<URLSearchParams> {
  const body = await readBody(request, limit, tooLarge);
  return new URLSearchParams(body.toString("utf8"));
}

/** 读完整个请求体；超过上限就不再往下读，直接拒绝 */
async function readBody(
  request: IncomingMessage,
  limit: number,
  tooLarge: string
): Promise<Buffer<ArrayBuffer>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new CoverError(tooLarge);
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

/** 接口地址：只收 http 和 https、不带账号密码，去掉末尾的斜杠 */
export function serviceUrl(input: string): string {
  const invalid = new Error("接口地址必须是有效的 HTTP 或 HTTPS 地址");
  if (!URL.canParse(input.trim())) throw invalid;
  const url = new URL(input.trim());
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw invalid;
  }
  return url.toString().replace(/\/$/u, "");
}
