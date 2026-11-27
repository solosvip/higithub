import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// 项目 2026-10-18 改名为 HiGitHub（docs/adr/0003）：给人看的地方——页面文字、提示语、
// 对外标识、文档、文件名——不许再出现旧名。全小写的 hotgithub 是内部代号（数据库文件、
// 备份文件、服务器目录、容器名、登录凭证名等），照常可用。历史记录保留当时的写法，不查。
const projectRoot = path.resolve(import.meta.dirname, "..");
const history = [
  /^版本管理\.md$/u,
  /^docs\/adr\//u,
  /^\.scratch\//u,
  /^scripts\/check-product-name\.mjs$/u,
];
const oldName = /hot[\s_-]*git[\s_-]*hub/giu;
const internalCodename = "hotgithub";
const violations = [];

const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { cwd: projectRoot, encoding: "utf8" }
)
  .split("\0")
  .filter(Boolean);

for (const file of new Set(files)) {
  if (history.some((pattern) => pattern.test(file))) continue;
  if (hasOldName(file)) violations.push(`${file}（文件名）`);
  const fullPath = path.join(projectRoot, file);
  if (!existsSync(fullPath)) continue;
  const content = readFileSync(fullPath);
  // 图片这类二进制文件不查
  if (content.includes(0)) continue;
  for (const [index, line] of content.toString("utf8").split("\n").entries()) {
    if (hasOldName(line)) {
      violations.push(`${file}:${index + 1}  ${line.trim().slice(0, 80)}`);
    }
  }
}

if (violations.length > 0) {
  throw new Error(
    `给人看的地方还写着旧项目名，请改成 HiGitHub（全小写 hotgithub 是内部代号，可以用；见 docs/adr/0003）：\n${violations.join("\n")}`
  );
}

function hasOldName(text) {
  return [...text.matchAll(oldName)].some(
    (match) => match[0] !== internalCodename
  );
}
