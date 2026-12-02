/**
 * 交给生图模型的提示词模板。{项目名}、{项目介绍} 会换成每个项目真正的名字和 README 简介。
 * 每个人可以在设置页改成自己的版本（存在封面模块里）；没改过的用这里的默认版本。
 * 默认版本是作者长期在用、对比后认为效果最好的第 3 版，不给任何画风；它和试过没采用的第 4 版
 * 全文见 docs/封面提示词.md。
 */
export const defaultCoverPromptTemplate = `生成这个 GitHub 开源项目的封面图，比例2:1。
项目名称：{项目名}
项目介绍：{项目介绍}

这张图是这个项目在 GitHub 上的封面（仓库的 Social preview：在 GitHub 上分享仓库链接、出现在各种推荐卡片顶部时显示的那张横图），要让刷到它的开发者一眼认出这个项目、想点进来看。

1. 这是一张封面，不是宣传海报或信息图：画面围绕一个最核心的视觉展开，主次分明，留出呼吸的空间。
2. 项目名称是画面里唯一的文字，清晰、拼写正确。
3. 不要：罗列功能、数字统计、按钮、一排排图标、说明小字、GitHub 标志、「Open Source」字样。
4. 不要：机器人、AI 美女脸、发光粒子、霓虹渐变。
5. 画面要让人一眼看出这个项目是干什么的：表现它真正在做的事、它解决的那个问题被解决的那一刻；可以用产品本身的样子（界面或它产出的东西）的一个精炼特写，只取最能说明问题的那一处。
6. 不要：照项目名的字面意思画（名字叫 magpie 就画一只喜鹊）；不要大片风景当背景（山峦、云海、日出日落）；不要「一个人背对镜头眺望远方」这种空镜头。`;

export const coverPromptPlaceholders = ["{项目名}", "{项目介绍}"] as const;
export const maxCoverPromptLength = 4_000;

export function coverPrompt(
  project: { name: string; introduction: string },
  template: string = defaultCoverPromptTemplate
): string {
  return template
    .replaceAll("{项目名}", project.name)
    .replaceAll("{项目介绍}", project.introduction);
}
