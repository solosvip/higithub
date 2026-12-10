/**
 * 星图封面的画法。页面直接加载 public/home/constellation.js，服务器画朋友页、归档页的卡片时也直接用它；
 * 这个入口只是让测试按包的入口去用。
 */
export {
  constellation,
  constellationShape,
  starCover,
} from "./public/home/constellation.js";
