import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const roots = [path.join(projectRoot, "packages/web")];
const excluded = new Set([
  path.join(projectRoot, "packages/web/public/tokens.css"),
]);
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
      /style\s*=/u.test(line)
    ) {
      violations.push(`${path.relative(projectRoot, target)}:${index + 1}`);
    }
  }
}
