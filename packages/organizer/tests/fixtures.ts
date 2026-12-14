// 整理器测试共用的样例：一个仓库、一棵分类树、一份合格的整理结果
export const repository = {
  id: 1,
  owner: "openai",
  name: "openai-node",
  fullName: "openai/openai-node",
  canonicalUrl: "https://github.com/openai/openai-node",
  description: "Official JavaScript library",
  topics: ["openai", "typescript"],
  primaryLanguage: "TypeScript",
  license: { name: "Apache License 2.0", spdxId: "Apache-2.0" },
  stars: 10,
  archived: false,
  updatedAt: "2026-07-20T12:00:00Z",
  readme: "# OpenAI Node",
};
export const categories = [
  {
    id: "ai",
    name: "AI 与智能工具",
    parentId: null,
    path: "AI 与智能工具",
  },
  { id: "other", name: "其他", parentId: null, path: "其他" },
];

/** 收藏者自己的标签表 */
export const tags = [
  { name: "AI 开发", note: "写程序调用 AI 的库、框架和脚手架。" },
  { name: "API 客户端" },
  { name: "演示文稿" },
];

export const validOrganization = {
  oneLine: "用于调用 OpenAI API 的 TypeScript 官方工具包",
  detailedSummary: "它为 Node.js 应用提供类型安全的 OpenAI API 调用能力。",
  capabilities: ["流式响应", "类型安全请求"],
  scenarios: ["构建 AI 应用", "接入结构化输出"],
  categoryId: "ai",
  usage: { forms: ["代码库"], selfHost: false, needsKey: true },
  aliases: ["OpenAI 的 SDK", "调 GPT 接口的库"],
  usageTags: ["AI 开发", "API 客户端"],
  suggestedTags: [],
  techTags: ["TypeScript", "Node.js"],
  newCategorySuggestion: null,
};
