export type {
  AssetEntry,
  AssetType,
  CharacterEntry,
  GraphEntry,
  KataruPrimitive,
  KataruVar,
  KatcBinaryOp,
  KatcChoiceOption,
  KatcExpr,
  KatcInstruction,
  KatcScene,
  RawStoreState,
  SceneVarsProxy,
  StoreChangeEvent,
  StoryManifest,
} from "./types";
export { KataruStore } from "./store";
export {
  KATARU_UI_FRAME,
  KATARU_UI_WIDGET,
  createWidgetUI,
  isUIFrame,
  isUIWidget,
} from "./ui-bridge";
export type {
  ChoiceFrameOption,
  ChoiceFramePayload,
  DialogueFramePayload,
  UIFramePayload,
  UIPayload,
  UIWidgetPayload,
} from "./ui-bridge";
export { evaluateExpr, interpolateText, resolveExtPath } from "./evaluator";
export type { EvalContext } from "./evaluator";
export { SceneManager } from "./scene-manager";
export type {
  KataruFunc,
  KataruNovelAPI,
  KataruProps,
  SceneLoader,
  SceneManagerOptions,
  SceneState,
  SceneStatus,
} from "./scene-manager";
export { BacklogBuffer } from "./backlog";
export type { BacklogEntry } from "./backlog";
export {
  MemoryStorageAdapter,
  SAVE_FORMAT_VERSION,
  WebStorageAdapter,
} from "./storage";
export type {
  IStorageAdapter,
  RollbackSnapshot,
  SaveGameData,
  SaveSlotMeta,
  WebStorageAdapterOptions,
} from "./storage";
export { VirtualSceneLoader } from "./virtual-memory";
export type { VirtualSceneLoaderOptions } from "./virtual-memory";
export {
  SlidingAssetCache,
  defaultExtractAssetIds,
} from "./asset-cache";
export type {
  AssetExtractor,
  CachedAssetEntry,
  SlidingAssetCacheOptions,
  UpdateWindowParams,
} from "./asset-cache";
export { appendCacheBust, createKataruHmrClient } from "./hmr-client";
export type {
  KataruHmrClient,
  KataruHmrClientOptions,
  KataruHmrDiagnostic,
  KataruHmrDiagnosticsPayload,
  KataruHmrLogger,
  KataruHmrUpdatePayload,
  ViteHotLike,
} from "./hmr-client";
