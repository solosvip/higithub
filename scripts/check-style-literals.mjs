import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const roots = [path.join(projectRoot, "packages/web")];
const excluded = new Set([
  path.join(projectRoot, "packages/web/public/tokens.css"),
]);
// 时长和叠放层级也只能引用令牌；旧页面的样式（styles/app/）还没改版，先不查
const legacyStyles = path.join(
  projectRoot,
  "packages/web/public/styles/app",
  path.sep
);
const violations = [];

for (const root of roots) scan(root);

if (violations.length > 0) {
  throw new Error(
    `发现绕过 DESIGN.md 令牌的样式值：\n${violations.join("\n")}`
  );
}

function scan(target) {
  if (excluded.has(target)) return;
  if (statSync(target).isDirectory()) {
    for (const entry of readdirSync(target)) scan(path.join(target, entry));
    return;
  }
  if (!/\.(?:css|ts|js)$/u.test(target)) return;

  const source = readFileSync(target, "utf8");
  for (const [index, line] of source.split("\n").entries()) {
    if (
      /#[\da-f]{3,8}\b/iu.test(line) ||
      /\b\d+(?:\.\d+)?px\b/u.test(line) ||
      /style\s*=/u.test(line) ||
      (target.endsWith(".css") &&
        !target.startsWith(legacyStyles) &&
        hasMotionOrLayerLiteral(line))
    ) {
      violations.push(`${path.relative(projectRoot, target)}:${index + 1}`);
    }
  }
}

// 写死的时长（0 除外）或 z-index 数字
function hasMotionOrLayerLiteral(line) {
  if (/z-index\s*:\s*-?\d/u.test(line)) return true;
  for (const [, value] of line.matchAll(/(?<![\w.-])(\d*\.?\d+)m?s\b/gu)) {
    if (Number.parseFloat(value) !== 0) return true;
  }
  return false;
}
