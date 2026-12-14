// AI 写回来的东西合不合要求：能将就的将就（丢掉超长的标签），不能将就的说清哪里不合格
import type { RepositorySnapshot } from "../../github/index.ts";
import { limits } from "./prompt.ts";
import {
  type CategoryOption,
  type Organization,
  OrganizerError,
  type TagChoice,
  type Usage,
  usageForms,
} from "./types.ts";

export function validateOrganization(
  value: unknown,
  categories: CategoryOption[],
  repository: RepositorySnapshot
): Organization {
  const candidate = requiredObject(value, "返回的");
  const oneLine = requiredChineseString("一句话说明", candidate.oneLine, 8, 40);
  const detailedSummary = requiredChineseString(
    "详细摘要",
    candidate.detailedSummary,
    30,
    180
  );
  const capabilities = requiredChineseStringArray(
    "核心能力",
    candidate.capabilities,
    2,
    4,
    30
  );
  const scenarios = requiredChineseStringArray(
    "使用情境",
    candidate.scenarios,
    2,
    4,
    40
  );
  const usage = requiredUsage(candidate.usage);
  const aliases = requiredAliases(candidate.aliases, repository);
  const tags = validateTagChoice(candidate);
  const techTags = removeLicenseTags(
    requiredTags(
      "技术标签",
      candidate.techTags,
      limits.techTags,
      limits.techTagLength
    ),
    repository
  );
  if (!techTags.length) {
    throw invalidResponse("技术标签里只填了许可证，去掉后一个都不剩");
  }
  const categoryId = requiredString("分类", candidate.categoryId);
  if (!categories.some((category) => category.id === categoryId)) {
    throw invalidResponse(`分类「${categoryId}」不在你的分类表里`);
  }
  const suggestion = candidate.newCategorySuggestion;
  if (suggestion !== null && typeof suggestion !== "string") {
    throw invalidResponse("新分类建议既不是文字也不是空");
  }
  if (categoryId === "other" && !suggestion?.trim()) {
    throw invalidResponse("归到了「其他」却没给出新分类建议");
  }
  if (suggestion?.trim() && !/[\u3400-\u9fff]/u.test(suggestion)) {
    throw invalidResponse("新分类建议里没有中文");
  }
  return {
    oneLine,
    detailedSummary,
    capabilities,
    scenarios,
    usage,
    aliases,
    categoryId,
    ...tags,
    techTags,
    newCategorySuggestion: suggestion?.trim() || null,
  };
}

/**
 * 用途标签和建议标签。不强制中文：Agent、RAG、MCP 这些词硬翻成中文反而看不懂。
 * 挑的标签在不在表里由收藏库把关（表在那边），这里只管数量、字数和有没有写。
 */
export function validateTagChoice(
  value: unknown
): Required<Pick<TagChoice, "usageTags" | "suggestedTags">> {
  const candidate = requiredObject(value, "返回的");
  const written = (tags: unknown) => Array.isArray(tags) && tags.length > 0;
  if (!written(candidate.usageTags) && !written(candidate.suggestedTags)) {
    throw invalidResponse("用途标签一个都没挑，也没另提建议标签");
  }
  return {
    usageTags: written(candidate.usageTags)
      ? requiredTags(
          "用途标签",
          candidate.usageTags,
          limits.usageTags,
          limits.usageTagLength
        )
      : [],
    suggestedTags: written(candidate.suggestedTags)
      ? requiredTags(
          "建议标签",
          candidate.suggestedTags,
          limits.suggestedTags,
          limits.usageTagLength
        )
      : [],
  };
}

function requiredUsage(value: unknown): Usage {
  const candidate = requiredObject(value, "「怎么用上」");
  const forms = usageForms.filter(
    (form) => Array.isArray(candidate.forms) && candidate.forms.includes(form)
  );
  if (!forms.length) {
    throw invalidResponse(
      `「怎么用上」没写是什么形态，要从 ${usageForms.join("、")} 里选`
    );
  }
  const { selfHost, needsKey } = candidate;
  if (typeof selfHost !== "boolean" || typeof needsKey !== "boolean") {
    throw invalidResponse("「怎么用上」没写清要不要自己部署、要不要填密钥");
  }
  return { forms, selfHost, needsKey };
}

/** 几种叫法只给搜索补漏，写多了、写长了的丢掉就行；一个能用的都没有才算不合格 */
function requiredAliases(
  value: unknown,
  repository: RepositorySnapshot
): string[] {
  const name = repository.name.toLocaleLowerCase();
  const usable = (Array.isArray(value) ? value : [])
    .filter((alias): alias is string => typeof alias === "string")
    .map((alias) => alias.trim())
    .filter(
      (alias) =>
        alias &&
        alias.length <= limits.aliasLength &&
        alias.toLocaleLowerCase() !== name
    );
  if (!usable.length) {
    throw invalidResponse("「别人会怎么叫它」没有一个能用的叫法");
  }
  return unique(usable).slice(0, limits.aliases);
}

function requiredObject(
  value: unknown,
  field: string
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidResponse(`${field}不是一个对象`);
  }
  return value as Record<string, unknown>;
}

const unique = (items: string[]): string[] => [
  ...new Map(items.map((item) => [item.toLocaleLowerCase(), item])).values(),
];

function removeLicenseTags(
  tags: string[],
  repository: RepositorySnapshot
): string[] {
  const licenseNames = new Set(
    [repository.license?.name, repository.license?.spdxId]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLocaleLowerCase())
  );
  return tags.filter((tag) => !licenseNames.has(tag.toLocaleLowerCase()));
}

function requiredChineseString(
  field: string,
  value: unknown,
  minLength: number,
  maxLength: number
): string {
  const result = requiredString(field, value, maxLength);
  if (result.length < minLength) {
    throw invalidResponse(
      `${field}只有 ${result.length} 个字，要求 ${minLength} 到 ${maxLength} 个字`
    );
  }
  if (!/[\u3400-\u9fff]/u.test(result)) {
    throw invalidResponse(`${field}里没有中文`);
  }
  return result;
}

function requiredString(
  field: string,
  value: unknown,
  maxLength = Number.POSITIVE_INFINITY
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw invalidResponse(`${field}是空的`);
  }
  const result = value.trim();
  if (result.length > maxLength) {
    throw invalidResponse(
      `${field}有 ${result.length} 个字，超过了 ${maxLength} 个字的上限`
    );
  }
  return result;
}

function requiredStringArray(
  field: string,
  value: unknown,
  minItems: number,
  maxItems: number,
  maxItemLength: number
): string[] {
  if (!Array.isArray(value)) throw invalidResponse(`${field}不是一组内容`);
  if (value.length < minItems || value.length > maxItems) {
    throw invalidResponse(
      `${field}写了 ${value.length} 条，要求 ${minItems} 到 ${maxItems} 条`
    );
  }
  const result = value.map((item) =>
    requiredString(field, item, maxItemLength)
  );
  const distinct = unique(result);
  if (distinct.length < minItems) {
    throw invalidResponse(`${field}去重后只剩 ${distinct.length} 条，写重复了`);
  }
  return distinct;
}

/**
 * 标签里有超长的只丢掉那一个：专有名词本来就短不了（比如 23 个字的 Kitty Graphics
 * Protocol），AI 重写几遍还是它，不能为一个标签作废整份结果。全都超长才算不合格。
 */
function requiredTags(
  field: string,
  value: unknown,
  maxItems: number,
  maxLength: number
): string[] {
  const fitting = Array.isArray(value)
    ? value.filter(
        (tag) => typeof tag !== "string" || tag.trim().length <= maxLength
      )
    : [];
  return requiredStringArray(
    field,
    fitting.length ? fitting : value,
    1,
    maxItems,
    maxLength
  );
}

function requiredChineseStringArray(
  field: string,
  value: unknown,
  minItems: number,
  maxItems: number,
  maxItemLength: number
): string[] {
  const result = requiredStringArray(
    field,
    value,
    minItems,
    maxItems,
    maxItemLength
  );
  const foreign = result.find((item) => !/[\u3400-\u9fff]/u.test(item));
  if (foreign) throw invalidResponse(`${field}里的「${foreign}」不是中文`);
  return result;
}

// 校验不通过多半是模型这一次没发挥好，重新生成往往就对了，所以算可重试
function invalidResponse(reason: string): OrganizerError {
  return new OrganizerError(
    "invalid_response",
    `AI 返回的内容不符合要求：${reason}`,
    true,
    reason
  );
}
