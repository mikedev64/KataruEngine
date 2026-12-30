// Tipos públicos de @kataru/renderer. Ningún backend está acoplado a WebGPU o
// Canvas2D: IRenderBackend define el contrato mínimo que ambos implementarán.

export type RendererBackendKind = "webgpu" | "canvas2d";

export type TransitionKind =
  | "none"
  | "fade"
  | "crossfade"
  | "slide-left"
  | "slide-right";

export type SpriteAnchor = "left" | "center" | "right" | "custom";

/** Componentes normalizados 0..1 (RGBA). */
export type ColorRGBA = readonly [number, number, number, number];

export type TextureSource =
  | Blob
  | ImageBitmap
  | HTMLImageElement
  | HTMLCanvasElement;

export type TextureInfo = {
  readonly id: string;
  readonly width: number;
  readonly height: number;
};

export type QuadKind = "background" | "sprite";

export type RenderQuad = {
  assetId: string;
  kind: QuadKind;
  x: number;
  y: number;
  width: number;
  height: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  r: number;
  g: number;
  b: number;
  a: number;
  opacity: number;
  flipX: boolean;
  zIndex: number;
};

export type RenderFrame = {
  width: number;
  height: number;
  clearColor: ColorRGBA;
  quads: RenderQuad[];
};

export type BackgroundCommand = {
  assetId: string | null;
  transition?: TransitionKind;
  durationMs?: number;
  tint?: ColorRGBA;
};

export type SpriteCommand = {
  id: string;
  assetId: string;
  anchor?: SpriteAnchor;
  x?: number;
  y?: number;
  scale?: number;
  maxHeightRatio?: number;
  opacity?: number;
  flipX?: boolean;
  zIndex?: number;
  transition?: TransitionKind;
  durationMs?: number;
  tint?: ColorRGBA;
};

export type StageSnapshotBackground = {
  assetId: string;
  tint: ColorRGBA;
};

export type StageSnapshotSprite = {
  id: string;
  assetId: string;
  anchor: SpriteAnchor;
  x: number;
  y: number;
  scale: number;
  maxHeightRatio: number;
  opacity: number;
  flipX: boolean;
  zIndex: number;
  tint: ColorRGBA;
};

/**
 * Estado visual estable y serializable (JSON puro, sin Map ni funciones):
 * fondo actual, sprites activos, clearColor y dimensiones. Los tamaños de
 * textura son opcionales para conservar la geometría al restaurar en otra
 * instancia.
 */
export type StageSnapshot = {
  width: number;
  height: number;
  clearColor: ColorRGBA;
  background: StageSnapshotBackground | null;
  sprites: StageSnapshotSprite[];
  textureSizes?: Record<string, { width: number; height: number }>;
};

export type RenderBackendOptions = {
  canvas: HTMLCanvasElement;
  width?: number;
  height?: number;
  dpr?: number;
  clearColor?: ColorRGBA;
};

export interface IRenderBackend {
  readonly kind: RendererBackendKind;
  init(): Promise<void>;
  resize(width: number, height: number, dpr?: number): void;
  uploadTexture(assetId: string, source: TextureSource): Promise<TextureInfo>;
  hasTexture(assetId: string): boolean;
  releaseTexture(assetId: string): void;
  render(frame: RenderFrame): void;
  dispose(): void;
}
