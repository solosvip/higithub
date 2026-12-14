export { openCatalog } from "./lib/catalog.ts";
export { catalogSchemaVersion } from "./lib/schema.ts";
export {
  categoryColors,
  categoryIcons,
  maxCollectionOneLineLength,
  maxTechTagLength,
  maxUsageTagLength,
  type Catalog,
  type CatalogStore,
  type Category,
  type CategoryAppearance,
  type CategoryColor,
  type CategoryIcon,
  type CategorySuggestion,
  type CollectedFromFriend,
  type Collection,
  type CollectionDraft,
  type CollectionSearch,
  type FriendCollections,
  type HandEdited,
  type RelatedCollection,
  type User,
  type UserResolution,
} from "./lib/types.ts";
export {
  maxUsageTagNoteLength,
  maxUsageTagsPerCollection,
  type UsageTag,
} from "./lib/usage-tags.ts";
export type { PendingTag, PendingTagResult } from "./lib/pending-tags.ts";
export { defaultUsageTags, legacyUsageTagMap } from "./lib/usage-tag-table.ts";
