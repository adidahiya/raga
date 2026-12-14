export {
  default as AudioFileConverter,
  type MP3ConversionOptions,
} from "./audio-file-converter/audioFileConverter.js";
export {
  getDefaultSwinsianExportFolder,
  getOutputLibraryPath,
  getSwinsianLibraryPath,
} from "./convert-swinsian-to-itunes-xml-library/consts.js";
export {
  default as convertSwinsianToItunesXmlLibrary,
  loadSwinsianLibrary,
  serializeLibraryPlist,
} from "./convert-swinsian-to-itunes-xml-library/index.js";
export {
  buildBandcampSearchUrl,
  buildDiscoverySearchQuery,
  type DiscoverySearchTarget,
} from "./discovery/searchQuery.js";
export { type ParsedTitleClauses, parseTitleClauses } from "./discovery/titleClauses.js";
export {
  buildMusicAppLibraryPlist,
  serializeNativeLibraryToRekordboxXml,
} from "./native-library/exportNativeLibraryToMusicAppPlist.js";
export * from "./native-library/pathUtils.js";
export * from "./utils/index.js";
