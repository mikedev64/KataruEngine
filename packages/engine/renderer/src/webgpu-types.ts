// Subconjunto estructural mínimo de WebGPU. No depende de @webgpu/types:
// cualquier implementación real o mock que cumpla estas firmas es compatible.

export type CreateImageBitmapFn = (blob: Blob) => Promise<ImageBitmap>;

type GpuConstantContainer = Record<string, number> | undefined;

function readGpuConstant(
  container: GpuConstantContainer,
  name: string,
  fallback: number,
): number {
  if (container === undefined) {
    return fallback;
  }
  const value = container[name];
  return typeof value === "number" ? value : fallback;
}

const gpuGlobals = globalThis as unknown as {
  GPUBufferUsage?: Record<string, number>;
  GPUTextureUsage?: Record<string, number>;
  GPUShaderStage?: Record<string, number>;
};

const BUFFER_USAGE_DEFAULTS = {
  MAP_READ: 0x0001,
  MAP_WRITE: 0x0002,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  INDIRECT: 0x0100,
  QUERY_RESOLVE: 0x0200,
} as const;

const TEXTURE_USAGE_DEFAULTS = {
  COPY_SRC: 0x01,
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  STORAGE_BINDING: 0x08,
  RENDER_ATTACHMENT: 0x10,
} as const;

const SHADER_STAGE_DEFAULTS = {
  VERTEX: 0x1,
  FRAGMENT: 0x2,
  COMPUTE: 0x4,
} as const;

/** Valores estándar de GPUBufferUsage (0x40 = UNIFORM, 0x20 = VERTEX...). */
export const GPU_BUFFER_USAGE = Object.freeze({
  MAP_READ: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "MAP_READ",
    BUFFER_USAGE_DEFAULTS.MAP_READ,
  ),
  MAP_WRITE: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "MAP_WRITE",
    BUFFER_USAGE_DEFAULTS.MAP_WRITE,
  ),
  COPY_SRC: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "COPY_SRC",
    BUFFER_USAGE_DEFAULTS.COPY_SRC,
  ),
  COPY_DST: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "COPY_DST",
    BUFFER_USAGE_DEFAULTS.COPY_DST,
  ),
  INDEX: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "INDEX",
    BUFFER_USAGE_DEFAULTS.INDEX,
  ),
  VERTEX: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "VERTEX",
    BUFFER_USAGE_DEFAULTS.VERTEX,
  ),
  UNIFORM: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "UNIFORM",
    BUFFER_USAGE_DEFAULTS.UNIFORM,
  ),
  STORAGE: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "STORAGE",
    BUFFER_USAGE_DEFAULTS.STORAGE,
  ),
  INDIRECT: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "INDIRECT",
    BUFFER_USAGE_DEFAULTS.INDIRECT,
  ),
  QUERY_RESOLVE: readGpuConstant(
    gpuGlobals.GPUBufferUsage,
    "QUERY_RESOLVE",
    BUFFER_USAGE_DEFAULTS.QUERY_RESOLVE,
  ),
});

/** Valores estándar de GPUTextureUsage. */
export const GPU_TEXTURE_USAGE = Object.freeze({
  COPY_SRC: readGpuConstant(
    gpuGlobals.GPUTextureUsage,
    "COPY_SRC",
    TEXTURE_USAGE_DEFAULTS.COPY_SRC,
  ),
  COPY_DST: readGpuConstant(
    gpuGlobals.GPUTextureUsage,
    "COPY_DST",
    TEXTURE_USAGE_DEFAULTS.COPY_DST,
  ),
  TEXTURE_BINDING: readGpuConstant(
    gpuGlobals.GPUTextureUsage,
    "TEXTURE_BINDING",
    TEXTURE_USAGE_DEFAULTS.TEXTURE_BINDING,
  ),
  STORAGE_BINDING: readGpuConstant(
    gpuGlobals.GPUTextureUsage,
    "STORAGE_BINDING",
    TEXTURE_USAGE_DEFAULTS.STORAGE_BINDING,
  ),
  RENDER_ATTACHMENT: readGpuConstant(
    gpuGlobals.GPUTextureUsage,
    "RENDER_ATTACHMENT",
    TEXTURE_USAGE_DEFAULTS.RENDER_ATTACHMENT,
  ),
});

/** Valores estándar de GPUShaderStage. */
export const GPU_SHADER_STAGE = Object.freeze({
  VERTEX: readGpuConstant(
    gpuGlobals.GPUShaderStage,
    "VERTEX",
    SHADER_STAGE_DEFAULTS.VERTEX,
  ),
  FRAGMENT: readGpuConstant(
    gpuGlobals.GPUShaderStage,
    "FRAGMENT",
    SHADER_STAGE_DEFAULTS.FRAGMENT,
  ),
  COMPUTE: readGpuConstant(
    gpuGlobals.GPUShaderStage,
    "COMPUTE",
    SHADER_STAGE_DEFAULTS.COMPUTE,
  ),
});

export type GPUTextureViewLike = { readonly label?: string };

export type GPUSamplerLike = { readonly label?: string };

export type GPUShaderModuleLike = {
  readonly label?: string;
  getCompilationInfo?(): Promise<{
    readonly messages?: ReadonlyArray<{
      readonly type?: string;
      readonly message?: string;
    }>;
  }>;
};

export type GPUBindGroupLayoutLike = { readonly label?: string };

export type GPUBindGroupLike = { readonly label?: string };

export type GPUPipelineLayoutLike = { readonly label?: string };

export type GPURenderPipelineLike = { readonly label?: string };

export type GPUCommandBufferLike = { readonly label?: string };

export interface GPUBufferLike {
  readonly label?: string;
  readonly size?: number;
  destroy(): void;
}

export interface GPUTextureLike {
  readonly label?: string;
  createView(descriptor?: Record<string, unknown>): GPUTextureViewLike;
  destroy(): void;
}

export interface GPUQueueLike {
  writeBuffer(
    buffer: GPUBufferLike,
    bufferOffset: number,
    data: ArrayBufferView | ArrayBuffer,
    dataOffset?: number,
    size?: number,
  ): void;
  copyExternalImageToTexture(
    source: GPUExternalImageSourceLike,
    destination: GPUExternalImageDestinationLike,
    copySize: readonly [number, number] | readonly [number, number, number],
  ): void;
  submit(commandBuffers: readonly GPUCommandBufferLike[]): void;
}

export type GPUExternalImageSourceLike = {
  source: ImageBitmap | HTMLImageElement | HTMLCanvasElement;
};

export type GPUExternalImageDestinationLike = {
  texture: GPUTextureLike;
};

export type GPUExtent3DLike =
  | readonly [number, number]
  | readonly [number, number, number]
  | { readonly width: number; readonly height: number; readonly depthOrArrayLayers?: number };

export type GPUBufferDescriptorLike = {
  label?: string;
  size: number;
  usage: number;
  mappedAtCreation?: boolean;
};

export type GPUTextureDescriptorLike = {
  label?: string;
  size: GPUExtent3DLike;
  format: string;
  usage: number;
  sampleCount?: number;
  mipLevelCount?: number;
};

export type GPUShaderModuleDescriptorLike = {
  label?: string;
  code: string;
};

export type GPUBindingResourceLike =
  | GPUSamplerLike
  | GPUTextureViewLike
  | { readonly buffer: GPUBufferLike; readonly offset?: number; readonly size?: number };

export type GPUBindGroupEntryLike = {
  binding: number;
  resource: GPUBindingResourceLike;
};

export type GPUBindGroupDescriptorLike = {
  label?: string;
  layout: GPUBindGroupLayoutLike;
  entries: readonly GPUBindGroupEntryLike[];
};

export type GPURenderPassColorAttachmentLike = {
  view: GPUTextureViewLike;
  resolveTarget?: GPUTextureViewLike;
  clearValue?:
    | { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
    | readonly [number, number, number, number];
  loadOp: "load" | "clear";
  storeOp: "store" | "discard";
};

export type GPURenderPassDescriptorLike = {
  label?: string;
  colorAttachments: readonly GPURenderPassColorAttachmentLike[];
};

export interface GPURenderPassEncoderLike {
  setPipeline(pipeline: GPURenderPipelineLike): void;
  setBindGroup(
    index: number,
    bindGroup: GPUBindGroupLike,
    dynamicOffsets?: Iterable<number>,
  ): void;
  setVertexBuffer(slot: number, buffer: GPUBufferLike, offset?: number, size?: number): void;
  draw(
    vertexCount: number,
    instanceCount?: number,
    firstVertex?: number,
    firstInstance?: number,
  ): void;
  end(): void;
}

export interface GPUCommandEncoderLike {
  beginRenderPass(descriptor: GPURenderPassDescriptorLike): GPURenderPassEncoderLike;
  finish(): GPUCommandBufferLike;
}

export interface GPUCanvasContextLike {
  configure(configuration: {
    device: GPUDeviceLike;
    format: string;
    alphaMode?: "opaque" | "premultiplied";
  }): void;
  unconfigure?(): void;
  getCurrentTexture(): GPUTextureLike;
}

export interface GPUDeviceLike {
  readonly queue: GPUQueueLike;
  readonly lost?: PromiseLike<{
    readonly reason?: string;
    readonly message?: string;
  }>;
  createShaderModule(descriptor: GPUShaderModuleDescriptorLike): GPUShaderModuleLike;
  createBuffer(descriptor: GPUBufferDescriptorLike): GPUBufferLike;
  createSampler(descriptor?: Record<string, unknown>): GPUSamplerLike;
  createTexture(descriptor: GPUTextureDescriptorLike): GPUTextureLike;
  createBindGroupLayout(descriptor: Record<string, unknown>): GPUBindGroupLayoutLike;
  createPipelineLayout(descriptor: {
    label?: string;
    bindGroupLayouts: readonly GPUBindGroupLayoutLike[];
  }): GPUPipelineLayoutLike;
  createBindGroup(descriptor: GPUBindGroupDescriptorLike): GPUBindGroupLike;
  createRenderPipeline(descriptor: Record<string, unknown>): GPURenderPipelineLike;
  createCommandEncoder(descriptor?: { label?: string }): GPUCommandEncoderLike;
  destroy?(): void;
}

export interface GPUAdapterLike {
  requestDevice(descriptor?: Record<string, unknown>): Promise<GPUDeviceLike>;
}

export interface GPUProviderLike {
  requestAdapter(options?: {
    powerPreference?: "low-power" | "high-performance";
    forceFallbackAdapter?: boolean;
  }): Promise<GPUAdapterLike | null>;
  getPreferredCanvasFormat?(): string;
}
