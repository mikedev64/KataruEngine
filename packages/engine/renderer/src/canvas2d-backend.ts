import { clamp01 } from "./layout";
import type {
  IRenderBackend,
  RenderBackendOptions,
  RenderFrame,
  RenderQuad,
  TextureInfo,
  TextureSource,
} from "./types";
import type { CreateImageBitmapFn } from "./webgpu-types";

export type Canvas2DBackendOptions = RenderBackendOptions & {
  createImageBitmapFn?: CreateImageBitmapFn;
  createScratchCanvas?: (
    width: number,
    height: number,
  ) => HTMLCanvasElement | OffscreenCanvas | null;
};

type Canvas2DTextureEntry = {
  readonly info: TextureInfo;
  readonly image: ImageBitmap | HTMLImageElement | HTMLCanvasElement;
  readonly ownsBitmap: boolean;
};

function resolveCreateImageBitmapFn(
  custom: CreateImageBitmapFn | undefined,
): CreateImageBitmapFn {
  if (custom !== undefined) {
    return custom;
  }
  const candidate = (
    globalThis as { createImageBitmap?: (source: Blob) => Promise<ImageBitmap> }
  ).createImageBitmap;
  if (typeof candidate === "function") {
    return (blob: Blob) => candidate.call(globalThis, blob);
  }
  return () =>
    Promise.reject(
      new Error(
        "Canvas2DBackend: createImageBitmap no está disponible en este entorno",
      ),
    );
}

function readDevicePixelRatio(): number {
  const candidate = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
  return typeof candidate === "number" &&
    Number.isFinite(candidate) &&
    candidate > 0
    ? candidate
    : 1;
}

function defaultCreateScratchCanvas(
  width: number,
  height: number,
): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof document === "undefined" || document === null) {
    return null;
  }
  if (typeof document.createElement !== "function") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function isBlob(source: TextureSource): source is Blob {
  return typeof Blob !== "undefined" && source instanceof Blob;
}

function resolveImageSize(source: ImageBitmap | HTMLImageElement | HTMLCanvasElement): {
  width: number;
  height: number;
} {
  const candidate = source as {
    naturalWidth?: number;
    naturalHeight?: number;
    width?: number;
    height?: number;
  };
  const width =
    typeof candidate.naturalWidth === "number" && candidate.naturalWidth > 0
      ? candidate.naturalWidth
      : (candidate.width ?? 0);
  const height =
    typeof candidate.naturalHeight === "number" && candidate.naturalHeight > 0
      ? candidate.naturalHeight
      : (candidate.height ?? 0);
  return { width, height };
}

function isWhiteTint(quad: RenderQuad): boolean {
  return quad.r >= 0.999 && quad.g >= 0.999 && quad.b >= 0.999;
}

export class Canvas2DBackend implements IRenderBackend {
  readonly kind = "canvas2d" as const;

  private readonly canvas: HTMLCanvasElement;
  private readonly createImageBitmapFn: CreateImageBitmapFn;
  private readonly createScratchCanvasFn: (
    width: number,
    height: number,
  ) => HTMLCanvasElement | OffscreenCanvas | null;
  private readonly initialWidth: number;
  private readonly initialHeight: number;
  private readonly initialDpr: number;

  private ctx: CanvasRenderingContext2D | null = null;
  private initialized = false;
  private disposed = false;
  private dpr = 1;
  private logicalWidth = 0;
  private logicalHeight = 0;
  private readonly textures = new Map<string, Canvas2DTextureEntry>();

  constructor(options: Canvas2DBackendOptions) {
    this.canvas = options.canvas;
    this.createImageBitmapFn = resolveCreateImageBitmapFn(
      options.createImageBitmapFn,
    );
    this.createScratchCanvasFn =
      options.createScratchCanvas ?? defaultCreateScratchCanvas;
    this.initialWidth = options.width ?? (this.canvas.width || 1280);
    this.initialHeight = options.height ?? (this.canvas.height || 720);
    this.initialDpr = options.dpr ?? readDevicePixelRatio();
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }
    if (this.disposed) {
      throw new Error(
        "Canvas2DBackend: no se puede inicializar un backend ya liberado",
      );
    }
    const ctx = this.canvas.getContext("2d");
    if (ctx === null) {
      throw new Error(
        "Canvas2DBackend: no se pudo obtener el contexto Canvas 2D",
      );
    }
    this.resize(this.initialWidth, this.initialHeight, this.initialDpr);
    this.ctx = ctx;
    this.initialized = true;
  }

  resize(width: number, height: number, dpr = 1): void {
    if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) {
      throw new RangeError(
        `Canvas2DBackend.resize: width inválido (${String(width)}); se esperaba un número finito > 0`,
      );
    }
    if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) {
      throw new RangeError(
        `Canvas2DBackend.resize: height inválido (${String(height)}); se esperaba un número finito > 0`,
      );
    }
    if (typeof dpr !== "number" || !Number.isFinite(dpr) || dpr <= 0) {
      throw new RangeError(
        `Canvas2DBackend.resize: dpr inválido (${String(dpr)}); se esperaba un número finito > 0`,
      );
    }
    this.logicalWidth = width;
    this.logicalHeight = height;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  async uploadTexture(assetId: string, source: TextureSource): Promise<TextureInfo> {
    if (this.disposed) {
      throw new Error(
        "Canvas2DBackend: no se pueden subir texturas en un backend liberado",
      );
    }
    if (!this.initialized) {
      throw new Error(
        "Canvas2DBackend: uploadTexture() llamado antes de init()",
      );
    }

    let image: ImageBitmap | HTMLImageElement | HTMLCanvasElement;
    let ownsBitmap = false;

    if (isBlob(source)) {
      const bitmap = await this.createImageBitmapFn(source);
      image = bitmap;
      ownsBitmap = true;
    } else {
      image = source;
    }

    const size = resolveImageSize(image);
    if (!(size.width > 0) || !(size.height > 0)) {
      if (ownsBitmap && "close" in image && typeof image.close === "function") {
        image.close();
      }
      throw new Error(
        `Canvas2DBackend: textura "${assetId}" con dimensiones inválidas (${String(size.width)}x${String(size.height)})`,
      );
    }

    if (this.textures.has(assetId)) {
      this.releaseTexture(assetId);
    }

    const info: TextureInfo = Object.freeze({
      id: assetId,
      width: size.width,
      height: size.height,
    });
    this.textures.set(assetId, { info, image, ownsBitmap });
    return info;
  }

  hasTexture(assetId: string): boolean {
    return this.textures.has(assetId);
  }

  releaseTexture(assetId: string): void {
    const entry = this.textures.get(assetId);
    if (entry === undefined) {
      return;
    }
    this.textures.delete(assetId);
    if (
      entry.ownsBitmap &&
      "close" in entry.image &&
      typeof entry.image.close === "function"
    ) {
      entry.image.close();
    }
  }

  render(frame: RenderFrame): void {
    if (this.disposed) {
      return;
    }
    if (!this.initialized || this.ctx === null) {
      throw new Error("Canvas2DBackend: render() llamado antes de init()");
    }
    const ctx = this.ctx;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const [clearR, clearG, clearB, clearA] = frame.clearColor;
    ctx.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
    if (clamp01(clearA) > 0) {
      const r = Math.round(clamp01(clearR) * 255);
      const g = Math.round(clamp01(clearG) * 255);
      const b = Math.round(clamp01(clearB) * 255);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${clamp01(clearA)})`;
      ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
    }

    for (const quad of frame.quads) {
      const entry = this.textures.get(quad.assetId);
      if (entry === undefined) {
        continue;
      }
      this.drawQuad(ctx, quad, entry);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.initialized = false;

    for (const assetId of Array.from(this.textures.keys())) {
      this.releaseTexture(assetId);
    }
    this.ctx = null;
  }

  private drawQuad(
    ctx: CanvasRenderingContext2D,
    quad: RenderQuad,
    entry: Canvas2DTextureEntry,
  ): void {
    const texW = entry.info.width;
    const texH = entry.info.height;
    const sx = quad.u0 * texW;
    const sy = quad.v0 * texH;
    const sw = (quad.u1 - quad.u0) * texW;
    const sh = (quad.v1 - quad.v0) * texH;

    ctx.save();
    ctx.globalAlpha = clamp01(quad.opacity * quad.a);

    let dx = quad.x;
    let dy = quad.y;
    if (quad.flipX) {
      ctx.translate(quad.x + quad.width, quad.y);
      ctx.scale(-1, 1);
      dx = 0;
      dy = 0;
    }

    if (isWhiteTint(quad)) {
      ctx.drawImage(entry.image, sx, sy, sw, sh, dx, dy, quad.width, quad.height);
    } else {
      const scratch = this.renderTintedQuad(
        entry.image,
        sx,
        sy,
        sw,
        sh,
        quad,
      );
      if (scratch !== null) {
        ctx.drawImage(scratch, dx, dy, quad.width, quad.height);
      } else {
        // Sin scratch canvas disponible: degradación segura sin tint.
        ctx.drawImage(
          entry.image,
          sx,
          sy,
          sw,
          sh,
          dx,
          dy,
          quad.width,
          quad.height,
        );
      }
    }

    ctx.restore();
  }

  private renderTintedQuad(
    image: ImageBitmap | HTMLImageElement | HTMLCanvasElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    quad: RenderQuad,
  ): HTMLCanvasElement | OffscreenCanvas | null {
    const scratchW = Math.max(1, Math.ceil(quad.width));
    const scratchH = Math.max(1, Math.ceil(quad.height));
    const scratch = this.createScratchCanvasFn(scratchW, scratchH);
    if (scratch === null) {
      return null;
    }
    const scratchCtx = (
      scratch as unknown as { getContext(id: string): unknown }
    ).getContext("2d") as CanvasRenderingContext2D | null;
    if (scratchCtx === null || scratchCtx === undefined) {
      return null;
    }

    scratchCtx.globalCompositeOperation = "source-over";
    scratchCtx.globalAlpha = 1;
    scratchCtx.clearRect(0, 0, scratchW, scratchH);
    scratchCtx.drawImage(image, sx, sy, sw, sh, 0, 0, scratchW, scratchH);

    scratchCtx.globalCompositeOperation = "multiply";
    const r = Math.round(clamp01(quad.r) * 255);
    const g = Math.round(clamp01(quad.g) * 255);
    const b = Math.round(clamp01(quad.b) * 255);
    scratchCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    scratchCtx.fillRect(0, 0, scratchW, scratchH);

    scratchCtx.globalCompositeOperation = "destination-in";
    scratchCtx.drawImage(image, sx, sy, sw, sh, 0, 0, scratchW, scratchH);
    scratchCtx.globalCompositeOperation = "source-over";

    return scratch;
  }
}
