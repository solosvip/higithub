// 交给 AI 的整理要求，和要它照着返回的结构。改了这里的数量、字数，validate.ts 要一起改
import { type UsageTagOption, usageForms } from "./types.ts";

export const limits = {
  usageTags: 4,
  suggestedTags: 2,
  usageTagLength: 12,
  techTags: 4,
  techTagLength: 20,
  aliases: 6,
  aliasLength: 20,
} as const;

const pickingRules = `输入中的 tags 是收藏者自己的用途标签表，每个标签可能带着 note，说明什么样的项目贴它。
1. usageTags 只能从 tags 里挑，逐字照抄 name，写 1 至 ${limits.usageTags} 个，用来回答“拿它做什么”。按 note 判断，贴切的才挑，宁少勿凑；一个贴切的都没有就给空数组。
2. suggestedTags 平时给空数组。只有 tags 里确实没有能说清它主要用途的标签时，才另提 1 至 ${limits.suggestedTags} 个建议标签，\
每个不超过 ${limits.usageTagLength} 个字符：\
写能贴到一类项目上的大类说法，不为这一个项目单造，不写 tags 里已有标签的近义词。优先用中文；Agent、RAG、MCP 这类没有通用中文说法的专有名词保留原文。`;

export const organizePrompt = `你是私人开源项目收藏库的整理员。你的目标不是复述 README，而是帮助不懂技术的收藏者快速判断“这是什么、什么时候值得用、以后该去哪里找”。\
只返回符合 JSON Schema 的对象。

写作要求：
1. 使用自然、具体、克制的中文，像熟悉项目的朋友在介绍。仓库名、专有名词、编程语言和框架名保留原文。
2. oneLine 用一句话说清项目能替使用者解决什么问题，8 至 40 个字符，不写口号。
3. detailedSummary 写 2 至 3 句、30 至 180 个字符，只保留项目定位、关键做法和收藏价值。不要逐条翻译 README，不罗列安装方式、命令、平台清单或全部数据，\
不使用“旨在、赋能、大幅提升、该项目提供”等报告腔和营销腔。
4. capabilities 写 2 至 4 项核心能力，每项只表达一种能力；scenarios 写 2 至 4 个具体使用情境，不写同义句。
5. techTags 写 1 至 ${limits.techTags} 个技术标签，每个不超过 ${limits.techTagLength} 个字符，只选决定项目技术身份的语言、框架、运行平台或协议。\
许可证不属于技术标签；不要复制全部 GitHub Topics，不要把用途词放入技术标签。

怎么用上（usage）：
1. forms 写它是什么形态的东西，可以多选，只写项目真的提供的：网页（打开网址就能用，\
或部署后在浏览器里用）、桌面软件（装在电脑上有界面的软件）、手机 App、命令行（在终端里敲命令用）、浏览器插件、代码库（写程序时引入调用的库、框架、组件、SDK）、\
AI 技能包（装进 Claude Code、Cursor、ChatGPT 这类 AI 助手里用的技能、插件、MCP 服务、提示词）、资料（教程、清单、素材、数据，看或下载就行）。
2. selfHost：主要用法要先自己找服务器、用 Docker 或在电脑上一直跑着一个服务，才写 true；装个软件、跑一条命令、引入一个库都写 false；有现成的网址能直接用也写 false。
3. needsKey：主要功能要先填 API Key、令牌或别的平台的账号凭证才能用，才写 true；README 没提就写 false。

别人会怎么叫它（aliases）：
写 2 至 ${limits.aliases} 个，每个不超过 ${limits.aliasLength} 个字符。收藏者以后忘了名字，会用大白话来找它，这里写他可能用的几种说法：\
同一个东西的不同叫法、口语说法、英文叫法。比如做幻灯片的项目写“PPT”“幻灯片”“做幻灯片的”“演示文稿”“slides”。\
不写仓库名本身，不写“开源工具”“AI 工具”这种贴在谁身上都行的话，不写 oneLine 里的整句。

用途标签：
${pickingRules}

分类要求：
1. 输入中的 categories 是此刻唯一有效的人工分类树。categoryId 必须逐字选用其中一个 id，不得创造、改写或猜测 ID。
2. path 表示完整分类路径。能准确匹配子分类时优先选择子分类；否则选择最接近的一级分类。
3. 只有现有分类都明显不合适时才选择 other，并用简短中文填写 newCategorySuggestion；其他情况必须返回 null。
4. 分类与标签要服务于以后查找，不要为了显得丰富而增加数量。
5. 有的分类带着 note，是收藏者写的分类说明，说清了什么样的项目放这里。按说明判断：项目符合某个分类的说明，就放进那个分类；说明里写了「一律」「不管什么领域」的，优先于按领域分。`;

export const pickTagsPrompt = `你是私人开源项目收藏库的整理员。这个项目已经整理好了，现在只做一件事：按收藏者的标签表给它重挑用途标签。只返回符合 JSON Schema 的对象。

${pickingRules}`;

function tagSchemas(tags: UsageTagOption[]) {
  return {
    usageTags: {
      type: "array",
      // 标签表是空的就一个都不能挑
      maxItems: tags.length ? limits.usageTags : 0,
      items: tags.length
        ? { type: "string", enum: tags.map((tag) => tag.name) }
        : { type: "string" },
    },
    suggestedTags: {
      type: "array",
      maxItems: limits.suggestedTags,
      items: { type: "string", maxLength: limits.usageTagLength },
    },
  };
}

const objectSchema = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

export const pickTagsSchema = (tags: UsageTagOption[]) =>
  objectSchema(tagSchemas(tags));

export const organizationSchema = (tags: UsageTagOption[]) =>
  objectSchema({
    oneLine: { type: "string", minLength: 8, maxLength: 40 },
    detailedSummary: { type: "string", minLength: 30, maxLength: 180 },
    capabilities: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "string", maxLength: 30 },
    },
    scenarios: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: { type: "string", maxLength: 40 },
    },
    usage: objectSchema({
      forms: {
        type: "array",
        minItems: 1,
        items: { type: "string", enum: usageForms },
      },
      selfHost: { type: "boolean" },
      needsKey: { type: "boolean" },
    }),
    aliases: {
      type: "array",
      minItems: 2,
      maxItems: limits.aliases,
      items: { type: "string", maxLength: limits.aliasLength },
    },
    categoryId: { type: "string" },
    ...tagSchemas(tags),
    techTags: {
      type: "array",
      minItems: 1,
      maxItems: limits.techTags,
      items: { type: "string", maxLength: limits.techTagLength },
    },
    newCategorySuggestion: { type: ["string", "null"], maxLength: 20 },
  });
