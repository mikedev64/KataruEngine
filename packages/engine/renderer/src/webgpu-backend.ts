import { INSTANCE_OFFSETS, INSTANCE_STRIDE_BYTES, SpriteInstanceBuffer } from "./instance-buffer";
import { clamp01 } from "./layout";
import spritesShader from "./shaders/sprites.wgsl?raw";
import type {
  IRenderBackend,
  RenderBackendOptions,
  RenderFrame,
  RenderQuad,
  TextureInfo,
  TextureSource,
} from "./types";
import {
  GPU_BUFFER_USAGE,
  GPU_SHADER_STAGE,
  GPU_TEXTURE_USAGE,
} from "./webgpu-types";
import type {
  CreateImageBitmapFn,
  GPUAdapterLike,
  GPUBindGroupLayoutLike,
  GPUBindGroupLike,
  GPUBufferLike,
  GPUCanvasContextLike,
  GPUDeviceLike,
  GPUProviderLike,
  GPURenderPipelineLike,
  GPUSamplerLike,
  GPUTextureLike,
} from "./webgpu-types";

export type WebGPUBackendOptions = RenderBackendOptions & {
  gpu?: GPUProviderLike | null;
  createImageBitmapFn?: CreateImageBitmapFn;
  initialInstanceCapacity?: number;
};

type TextureEntry = {
  readonly texture: GPUTextureLike;
  readonly bindGroup: GPUBindGroupLike;
  readonly info: TextureInfo;
};

type DrawableSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

function resolveDefaultGpu(): GPUProviderLike | null {
  const navigatorLike = (globalThis as { navigator?: { gpu?: GPUProviderLike } })
    .navigator;
  return navigatorLike?.gpu ?? null;
}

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
        "WebGPUBackend: createImageBitmap no está disponible en este entorno",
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

function isBlob(source: TextureSource): source is Blob {
  return typeof Blob !== "undefined" && source instanceof Blob;
}

function resolveDrawableSize(source: DrawableSource): {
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

function getWebGPUContext(canvas: HTMLCanvasElement): GPUCanvasContextLike | null {
  const maybe = canvas as unknown as {
    getContext?: (contextId: string) => unknown;
  };
  if (typeof maybe.getContext !== "function") {
    return null;
  }
  const context = maybe.getContext("webgpu");
  if (context === null || context === undefined) {
    return null;
  }
  return context as GPUCanvasContextLike;
}

function roundUpToFour(value: number): number {
  return Math.ceil(value / 4) * 4;
}

export class WebGPUBackend implements IRenderBackend {
  readonly kind = "webgpu" as const;

  private readonly canvas: HTMLCanvasElement;
  private readonly gpu: GPUProviderLike | null;
  private readonly createImageBitmapFn: CreateImageBitmapFn;
  private readonly initialWidth: number;
  private readonly initialHeight: number;
  private readonly initialDpr: number;
  private readonly instanceBuffer: SpriteInstanceBuffer;

  private initialized = false;
  private disposed = false;
  private lost = false;

  private logicalWidth = 0;
  private logicalHeight = 0;
  private dpr = 1;

  private device: GPUDeviceLike | null = null;
  private context: GPUCanvasContextLike | null = null;
  private textureLayout: GPUBindGroupLayoutLike | null = null;
  private viewportLayout: GPUBindGroupLayoutLike | null = null;
  private sampler: GPUSamplerLike | null = null;
  private pipeline: GPURenderPipelineLike | null = null;
  private viewportBuffer: GPUBufferLike | null = null;
  private viewportBindGroup: GPUBindGroupLike | null = null;
  private gpuInstanceBuffer: GPUBufferLike | null = null;
  private gpuInstanceCapacityBytes = 0;
  private readonly textures = new Map<string, TextureEntry>();

  constructor(options: WebGPUBackendOptions) {
    this.canvas = options.canvas;
    this.gpu = options.gpu !== undefined ? options.gpu : resolveDefaultGpu();
    this.createImageBitmapFn = resolveCreateImageBitmapFn(
      options.createImageBitmapFn,
    );
    this.initialWidth = options.width ?? (this.canvas.width || 1280);
    this.initialHeight = options.height ?? (this.canvas.height || 720);
    this.initialDpr = options.dpr ?? readDevicePixelRatio();
    this.instanceBuffer = new SpriteInstanceBuffer(
      options.initialInstanceCapacity ?? 32,
    );
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }
    if (this.disposed) {
      throw new Error(
        "WebGPUBackend: no se puede inicializar un backend ya liberado",
      );
    }
    const gpu = this.gpu;
    if (gpu === null) {
      throw new Error(
        "WebGPUBackend: WebGPU no está disponible (navigator.gpu ausente)",
      );
    }

    // Orden crítico: adapter y device primero; el canvas se toca al final para
    // que un fallo de WebGPU deje el <canvas> limpio para Canvas 2D.
    const adapter: GPUAdapterLike | null = await gpu.requestAdapter();
    if (adapter === null) {
      throw new Error("WebGPUBackend: no se pudo obtener un GPUAdapter");
    }
    const device = await adapter.requestDevice();

    const lostPromise = device.lost;
    if (lostPromise !== undefined) {
      lostPromise.then(
        () => {
          this.lost = true;
        },
        () => {
          this.lost = true;
        },
      );
    }

    const context = getWebGPUContext(this.canvas);
    if (context === null) {
      throw new Error("WebGPUBackend: el canvas no soporta contexto 'webgpu'");
    }

    const format = gpu.getPreferredCanvasFormat?.() ?? "bgra8unorm";
    context.configure({ device, format, alphaMode: "premultiplied" });

    const shaderModule = device.createShaderModule({
      label: "kataru-sprites-shader",
      code: spritesShader,
    });

    const viewportLayout = device.createBindGroupLayout({
      label: "kataru-viewport-layout",
      entries: [
        {
          binding: 0,
          visibility: GPU_SHADER_STAGE.VERTEX,
          buffer: { type: "uniform" },
        },
      ],
    });
    const textureLayout = device.createBindGroupLayout({
      label: "kataru-sprite-texture-layout",
      entries: [
        {
          binding: 0,
          visibility: GPU_SHADER_STAGE.FRAGMENT,
          sampler: { type: "filtering" },
        },
        {
          binding: 1,
          visibility: GPU_SHADER_STAGE.FRAGMENT,
          texture: { sampleType: "float", viewDimension: "2d" },
        },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({
      label: "kataru-sprites-pipeline-layout",
      bindGroupLayouts: [viewportLayout, textureLayout],
    });

    const pipeline = device.createRenderPipeline({
      label: "kataru-sprites-pipeline",
      layout: pipelineLayout,
      vertex: {
        module: shaderModule,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: INSTANCE_STRIDE_BYTES,
            stepMode: "instance",
            attributes: [
              {
                shaderLocation: 0,
                offset: INSTANCE_OFFSETS.x * 4,
                format: "float32x4",
              },
              {
                shaderLocation: 1,
                offset: INSTANCE_OFFSETS.u0 * 4,
                format: "float32x4",
              },
              {
                shaderLocation: 2,
                offset: INSTANCE_OFFSETS.r * 4,
                format: "float32x4",
              },
              {
                shaderLocation: 3,
                offset: INSTANCE_OFFSETS.opacity * 4,
                format: "float32x4",
              },
            ],
          },
        ],
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_main",
        targets: [
          {
            format,
            blend: {
              color: {
                srcFactor: "src-alpha",
                dstFactor: "one-minus-src-alpha",
                operation: "add",
              },
              alpha: {
                srcFactor: "one",
                dstFactor: "one-minus-src-alpha",
                operation: "add",
              },
            },
          },
        ],
      },
      primitive: { topology: "triangle-list" },
    });

    const sampler = device.createSampler({
      label: "kataru-sprite-sampler",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      magFilter: "linear",
      minFilter: "linear",
    });

    const viewportBuffer = device.createBuffer({
      label: "kataru-viewport-buffer",
      size: 16,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });

    const viewportBindGroup = device.createBindGroup({
      label: "kataru-viewport-bind-group",
      layout: viewportLayout,
      entries: [{ binding: 0, resource: { buffer: viewportBuffer } }],
    });

    const gpuInstanceBuffer = device.createBuffer({
      label: "kataru-instance-buffer",
      size: this.instanceBuffer.getByteLength(),
      usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    });

    this.device = device;
    this.context = context;
    this.viewportLayout = viewportLayout;
    this.textureLayout = textureLayout;
    this.sampler = sampler;
    this.pipeline = pipeline;
    this.viewportBuffer = viewportBuffer;
    this.viewportBindGroup = viewportBindGroup;
    this.gpuInstanceBuffer = gpuInstanceBuffer;
    this.gpuInstanceCapacityBytes = this.instanceBuffer.getByteLength();

    this.resize(this.initialWidth, this.initialHeight, this.initialDpr);
    this.initialized = true;
  }

  resize(width: number, height: number, dpr = 1): void {
    if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) {
      throw new RangeError(
        `WebGPUBackend.resize: width inválido (${String(width)}); se esperaba un número finito > 0`,
      );
    }
    if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) {
      throw new RangeError(
        `WebGPUBackend.resize: height inválido (${String(height)}); se esperaba un número finito > 0`,
      );
    }
    if (typeof dpr !== "number" || !Number.isFinite(dpr) || dpr <= 0) {
      throw new RangeError(
        `WebGPUBackend.resize: dpr inválido (${String(dpr)}); se esperaba un número finito > 0`,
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
        "WebGPUBackend: no se pueden subir texturas en un backend liberado",
      );
    }
    if (!this.initialized) {
      throw new Error(
        "WebGPUBackend: uploadTexture() llamado antes de init()",
      );
    }
    if (this.lost) {
      throw new Error(
        "WebGPUBackend: no se pueden subir texturas tras perder el dispositivo",
      );
    }
    const device = this.requireDevice();

    let temporaryBitmap: ImageBitmap | null = null;
    let drawable: DrawableSource;
    let width: number;
    let height: number;

    if (isBlob(source)) {
      temporaryBitmap = await this.createImageBitmapFn(source);
      drawable = temporaryBitmap;
      width = temporaryBitmap.width;
      height = temporaryBitmap.height;
    } else {
      drawable = source;
      const size = resolveDrawableSize(source);
      width = size.width;
      height = size.height;
    }

    try {
      if (!(width > 0) || !(height > 0)) {
        throw new Error(
          `WebGPUBackend: textura "${assetId}" con dimensiones inválidas (${String(width)}x${String(height)})`,
        );
      }

      if (this.textures.has(assetId)) {
        this.releaseTexture(assetId);
      }

      const texture = device.createTexture({
        label: `kataru-texture-${assetId}`,
        size: [width, height],
        format: "rgba8unorm",
        usage:
          GPU_TEXTURE_USAGE.TEXTURE_BINDING |
          GPU_TEXTURE_USAGE.COPY_DST |
          GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
      });

      device.queue.copyExternalImageToTexture(
        { source: drawable },
        { texture },
        [width, height],
      );

      const textureLayout = this.textureLayout;
      const sampler = this.sampler;
      if (textureLayout === null || sampler === null) {
        texture.destroy();
        throw new Error("WebGPUBackend: recursos de textura no inicializados");
      }

      const bindGroup = device.createBindGroup({
        label: `kataru-texture-bind-group-${assetId}`,
        layout: textureLayout,
        entries: [
          { binding: 0, resource: sampler },
          { binding: 1, resource: texture.createView() },
        ],
      });

      const info: TextureInfo = Object.freeze({
        id: assetId,
        width,
        height,
      });
      this.textures.set(assetId, { texture, bindGroup, info });
      return info;
    } finally {
      if (temporaryBitmap !== null) {
        temporaryBitmap.close();
      }
    }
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
    entry.texture.destroy();
  }

  render(frame: RenderFrame): void {
    if (this.disposed || this.lost) {
      return;
    }
    if (!this.initialized) {
      throw new Error("WebGPUBackend: render() llamado antes de init()");
    }
    const device = this.requireDevice();
    const context = this.context;
    const pipeline = this.pipeline;
    const viewportBindGroup = this.viewportBindGroup;
    const viewportBuffer = this.viewportBuffer;
    if (
      context === null ||
      pipeline === null ||
      viewportBindGroup === null ||
      viewportBuffer === null
    ) {
      throw new Error("WebGPUBackend: recursos de render no inicializados");
    }

    device.queue.writeBuffer(
      viewportBuffer,
      0,
      new Float32Array([frame.width, frame.height, 0, 0]),
    );

    const visible: Array<{ quad: RenderQuad; entry: TextureEntry }> = [];
    for (const quad of frame.quads) {
      const entry = this.textures.get(quad.assetId);
      if (entry !== undefined) {
        visible.push({ quad, entry });
      }
    }

    const packed = this.instanceBuffer.packFrame({
      width: frame.width,
      height: frame.height,
      clearColor: frame.clearColor,
      quads: visible.map((item) => item.quad),
    });

    if (packed.byteLength > 0) {
      if (
        packed.byteLength > this.gpuInstanceCapacityBytes ||
        this.gpuInstanceBuffer === null
      ) {
        const nextBytes = roundUpToFour(
          Math.max(
            packed.byteLength,
            Math.max(this.gpuInstanceCapacityBytes, 1) * 2,
          ),
        );
        if (this.gpuInstanceBuffer !== null) {
          this.gpuInstanceBuffer.destroy();
        }
        this.gpuInstanceBuffer = device.createBuffer({
          label: "kataru-instance-buffer",
          size: nextBytes,
          usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
        });
        this.gpuInstanceCapacityBytes = nextBytes;
      }

      if (this.gpuInstanceBuffer === null) {
        throw new Error("WebGPUBackend: buffer de instancias no disponible");
      }
      device.queue.writeBuffer(
        this.gpuInstanceBuffer,
        0,
        packed.buffer as ArrayBuffer,
        packed.byteOffset,
        packed.byteLength,
      );
    }

    const encoder = device.createCommandEncoder({ label: "kataru-frame-encoder" });
    const currentTexture = context.getCurrentTexture();
    const pass = encoder.beginRenderPass({
      label: "kataru-main-pass",
      colorAttachments: [
        {
          view: currentTexture.createView(),
          clearValue: {
            r: clamp01(frame.clearColor[0]),
            g: clamp01(frame.clearColor[1]),
            b: clamp01(frame.clearColor[2]),
            a: clamp01(frame.clearColor[3]),
          },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });

    if (visible.length > 0 && this.gpuInstanceBuffer !== null) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, viewportBindGroup);
      pass.setVertexBuffer(0, this.gpuInstanceBuffer);

      let runStart = 0;
      while (runStart < visible.length) {
        const first = visible[runStart];
        if (first === undefined) {
          break;
        }
        const assetId = first.quad.assetId;
        let runEnd = runStart + 1;
        while (runEnd < visible.length) {
          const next = visible[runEnd];
          if (next === undefined || next.quad.assetId !== assetId) {
            break;
          }
          runEnd += 1;
        }
        pass.setBindGroup(1, first.entry.bindGroup);
        pass.draw(6, runEnd - runStart, 0, runStart);
        runStart = runEnd;
      }
    }

    pass.end();
    device.queue.submit([encoder.finish()]);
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

    if (this.gpuInstanceBuffer !== null) {
      this.gpuInstanceBuffer.destroy();
      this.gpuInstanceBuffer = null;
    }
    if (this.viewportBuffer !== null) {
      this.viewportBuffer.destroy();
      this.viewportBuffer = null;
    }
    if (this.context !== null) {
      this.context.unconfigure?.();
      this.context = null;
    }

    this.viewportBindGroup = null;
    this.pipeline = null;
    this.sampler = null;
    this.textureLayout = null;
    this.viewportLayout = null;
    this.device = null;
    this.gpuInstanceCapacityBytes = 0;
  }

  private requireDevice(): GPUDeviceLike {
    if (this.device === null) {
      throw new Error("WebGPUBackend: dispositivo WebGPU no inicializado");
    }
    return this.device;
  }
}
