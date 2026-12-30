export type {
  BackgroundCommand,
  ColorRGBA,
  IRenderBackend,
  QuadKind,
  RenderBackendOptions,
  RendererBackendKind,
  RenderFrame,
  RenderQuad,
  SpriteAnchor,
  SpriteCommand,
  StageSnapshot,
  StageSnapshotBackground,
  StageSnapshotSprite,
  TextureInfo,
  TextureSource,
  TransitionKind,
} from "./types";
export { clamp01, computeCoverRect, computeSpriteRect } from "./layout";
export type { QuadGeometry, SpriteRectOptions } from "./layout";
export {
  INSTANCE_OFFSETS,
  INSTANCE_STRIDE_BYTES,
  INSTANCE_STRIDE_FLOATS,
  SpriteInstanceBuffer,
} from "./instance-buffer";
export { StageController } from "./stage-controller";
export type { StageControllerOptions } from "./stage-controller";
