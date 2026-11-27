import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const projectRoot = path.resolve(import.meta.dirname, "..");
const designPath = path.join(projectRoot, "DESIGN.md");
const outputPath = path.join(projectRoot, "packages/web/public/tokens.css");
const allowedRoots = new Set([
  "colors",
  "typography",
  "rounded",
  "spacing",
  "shadows",
  "components",
]);

const design = readFileSync(designPath, "utf8");
const frontmatter = design.match(/^---\n([\s\S]*?)\n---/u)?.[1];

if (!frontmatter) {
  throw new Error("DESIGN.md 缺少 YAML 令牌区");
}

const variables = parseTokenVariables(frontmatter);
ensureCategoryContrast(variables);
const css = [
  "/* 此文件由 DESIGN.md 生成，请勿手改。 */",
  ":root {",
  ...variables.map(([name, value]) => `  --${name}: ${value};`),
  "}",
  "",
].join("\n");

if (process.argv.includes("--check")) {
  const current = readFileSync(outputPath, "utf8");
  if (current !== css) {
    throw new Error("设计令牌已过期，请运行 npm run generate:tokens");
  }
} else {
  writeFileSync(outputPath, css);
}

function parseTokenVariables(yaml) {
  const stack = [];
  const variables = [];

  for (const line of yaml.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const match = /^(\s*)([A-Za-z][\w-]*):(?:\s+(.*))?$/u.exec(line);
    if (!match) continue;

    const indent = match[1].length;
    const depth = indent / 2;
    const key = match[2];
    const rawValue = match[3];
    stack.length = depth;
    stack[depth] = key;

    if (rawValue === undefined || !allowedRoots.has(stack[0])) continue;

    const name = stack
      .join("-")
      .replaceAll(/([a-z])([A-Z])/g, "$1-$2")
      .toLowerCase();
    const value = unquote(rawValue).replaceAll(
      /\{([\w.-]+)\}/g,
      (_, reference) => `var(--${reference.replaceAll(".", "-")})`
    );
    variables.push([name, value]);
  }

  return variables;
}

// 分类色要托得住白字（色块封面上是白字），也要在浅底上看得清（分类图标）
// 分类色用在两处：色块封面上衬白字（按文字标准 4.5），以及浅色底上的图标（按图形标准 3）
function ensureCategoryContrast(variables) {
  const values = new Map(variables);
  const tint =
    Number.parseFloat(values.get("components-category-icon-tint-strength")) /
    100;
  if (!(tint > 0 && tint < 1)) {
    throw new Error(
      "components-category-icon-tint-strength 必须是 0 到 100 之间的百分比"
    );
  }
  const white = [255, 255, 255];
  const canvas = parseHex(values.get("colors-canvas") ?? "");
  for (const [name, value] of variables) {
    if (!name.startsWith("colors-category-")) continue;
    const color = parseHex(value);
    const onWhite = contrast(color, white);
    if (onWhite < 4.5) {
      throw new Error(
        `${name}（${value}）与白色的对比度只有 ${onWhite.toFixed(2)}，至少要 4.5`
      );
    }
    // 跟样式里 color-mix(in srgb, 分类色 N%, 画布色) 同一个算法
    const tinted = color.map(
      (channel, index) => channel * tint + canvas[index] * (1 - tint)
    );
    const onTint = contrast(color, tinted);
    if (onTint < 3) {
      throw new Error(
        `${name}（${value}）放在图标淡底上的对比度只有 ${onTint.toFixed(2)}，至少要 3`
      );
    }
  }
}

function parseHex(hex) {
  const channels = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu
    .exec(hex)
    ?.slice(1)
    .map((part) => Number.parseInt(part, 16));
  if (!channels) throw new Error(`颜色必须写成 #RRGGBB：${hex}`);
  return channels;
}

function contrast(first, second) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (left, right) => right - left
  );
  return (lighter + 0.05) / (darker + 0.05);
}

function luminance(channels) {
  const [red, green, blue] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function unquote(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}
