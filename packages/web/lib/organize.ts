// 用这个人的 AI 接口整理一个仓库
import { openAuthentication } from "../../auth/index.ts";
import type { Category } from "../../catalog/index.ts";
import type { RepositorySnapshot } from "../../github/index.ts";
import {
  OrganizerError,
  type RepositoryOrganizer,
  createOpenAICompatibleOrganizer,
} from "../../organizer/index.ts";
import type { WebServerOptions } from "./services.ts";

export function organizeRepository(
  options: WebServerOptions,
  authentication: ReturnType<typeof openAuthentication>,
  accountId: string,
  repository: RepositorySnapshot,
  categories: Category[]
): Promise<Awaited<ReturnType<RepositoryOrganizer["organize"]>>> {
  const configuration = authentication.getAiConfiguration(accountId);
  const organizer =
    options.organizer ??
    (configuration
      ? createOpenAICompatibleOrganizer({
          baseUrl: configuration.baseUrl,
          apiKey: configuration.apiKey,
          model: configuration.model,
        })
      : null);
  if (!organizer) {
    throw new OrganizerError(
      "not_configured",
      "尚未配置 AI 接口，请先到数据设置完成配置"
    );
  }
  return organizer.organize({
    repository,
    categories: categories
      .filter((category) => category.enabled)
      .map((category) => ({
        id: category.id,
        name: category.name,
        parentId: category.parentId,
        path: categoryPath(category, categories),
        // 用户写的分类说明交给 AI，按说明分类
        ...(category.note ? { note: category.note } : {}),
      })),
  });
}

export function categoryPath(
  category: Category,
  categories: Category[]
): string {
  if (!category.parentId) return category.name;
  const parent = categories.find(
    (candidate) => candidate.id === category.parentId
  );
  return parent ? `${parent.name} / ${category.name}` : category.name;
}
