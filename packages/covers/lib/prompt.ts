/**
 * 交给生图模型的提示词模板。{项目名}、{项目介绍} 会换成每个项目真正的名字和 README 简介。
 * 每个人可以在设置页改成自己的版本（存在封面模块里）；没改过的用这里的默认版本。
 * 默认模板不限定画风；修改时保留两个占位符，并更新对应的行为测试。
 */
export const defaultCoverPromptTemplate = `为下面的 GitHub 项目设计一张横向封面图，比例 2:1。
项目名称：{项目名}
项目介绍：{项目介绍}

围绕项目的实际用途选择清晰的视觉元素，构图简洁，项目名称易于阅读。`;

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
