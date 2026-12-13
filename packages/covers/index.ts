export { openCovers } from "./lib/covers.ts";
export { compressCover, coverUpload, maxUploadBytes } from "./lib/compress.ts";
export {
  CoverError,
  coverSources,
  type CoverInfo,
  type CoverSource,
  type CoverStore,
  type CoverTask,
  type CoverTaskStatus,
} from "./lib/types.ts";
export {
  ImageGenerationError,
  createImageGenerator,
  type ImageGenerator,
  type ImageGeneratorConfiguration,
} from "./lib/generator.ts";
export {
  coverPrompt,
  coverPromptPlaceholders,
  defaultCoverPromptTemplate,
  maxCoverPromptLength,
} from "./lib/prompt.ts";
