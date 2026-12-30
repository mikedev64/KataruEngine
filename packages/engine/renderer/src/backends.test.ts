import { describe, expect, it } from "vitest";
import {
  Canvas2DBackend,
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  INSTANCE_OFFSETS,
  INSTANCE_STRIDE_BYTES,
  StageController,
  WebGPUBackend,
  createRenderer,
  type CreateImageBitmapFn,
  type GPUAdapterLike,
  type GPUBindGroupDescriptorLike,
  type GPUBindGroupLayoutLike,
  type GPUBindGroupLike,
  type GPUBufferDescriptorLike,
  type GPUBufferLike,
  type GPUCanvasContextLike,
  type GPUCommandBufferLike,
  type GPUCommandEncoderLike,
  type GPUDeviceLike,
  type GPUExternalImageDestinationLike,
  type GPUExternalImageSourceLike,
  type GPUPipelineLayoutLike,
  type GPUProviderLike,
  type GPUQueueLike,
  type GPURenderPassDescriptorLike,
  type GPURenderPassEncoderLike,
  type GPURenderPipelineLike,
  type GPUSamplerLike,
  type GPUShaderModuleDescriptorLike,
  type GPUShaderModuleLike,
  type GPUTextureDescriptorLike,
  type GPUTextureLike,
  type GPUTextureViewLike,
  type RenderFrame,
  type RenderQuad,
  type WebGPUBackendOptions,
} from "./index";
import spritesShader from "./shaders/sprites.wgsl?raw";

function makeQuad(overrides: Partial<RenderQuad> = {}): RenderQuad {
  return {
    assetId: "a",
    kind: "sprite",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    u0: 0,
    v0: 0,
    u1: 1,
    v1: 1,
    r: 1,
    g: 1,
    b: 1,
    a: 1,
    opacity: 1,
    flipX: false,
    zIndex: 0,
    ...overrides,
  };
}

function makeFrame(
  quads: RenderQuad[],
  overrides: Partial<RenderFrame> = {},
): RenderFrame {
  return {
    width: 800,
    height: 450,
    clearColor: [0, 0, 0, 1],
    quads,
    ...overrides,
  };
}

class FakeBitmap {
  closeCount = 0;

  constructor(
    public readonly width: number,
    public readonly height: number,
  ) {}

  close(): void {
    this.closeCount += 1;
  }

  asImageBitmap(): ImageBitmap {
    return this as unknown as ImageBitmap;
  }
}

type WriteBufferCall = {
  buffer: MockBuffer;
  bufferOffset: number;
  data: ArrayBufferView | ArrayBuffer;
  dataOffset?: number;
  size?: number;
};

class MockBuffer implements GPUBufferLike {
  destroyed = false;
  destroyCount = 0;

  constructor(readonly descriptor: GPUBufferDescriptorLike) {}

  get label(): string | undefined {
    return this.descriptor.label;
  }

  get size(): number {
    return this.descriptor.size;
  }

  destroy(): void {
    this.destroyed = true;
    this.destroyCount += 1;
  }
}

class MockTexture implements GPUTextureLike {
  destroyed = false;
  destroyCount = 0;
  viewCount = 0;

  constructor(readonly descriptor: GPUTextureDescriptorLike) {}

  get label(): string | undefined {
    return this.descriptor.label;
  }

  createView(_descriptor?: Record<string, unknown>): GPUTextureViewLike {
    this.viewCount += 1;
    return { label: `${this.label ?? "texture"}-view-${this.viewCount}` };
  }

  destroy(): void {
    this.destroyed = true;
    this.destroyCount += 1;
  }
}

class MockBindGroup implements GPUBindGroupLike {
  constructor(readonly descriptor: GPUBindGroupDescriptorLike) {}

  get label(): string | undefined {
    return this.descriptor.label;
  }
}

class MockQueue implements GPUQueueLike {
  readonly writeBufferCalls: WriteBufferCall[] = [];
  readonly copyCalls: Array<{
    source: GPUExternalImageSourceLike;
    destination: GPUExternalImageDestinationLike;
    copySize: readonly [number, number] | readonly [number, number, number];
  }> = [];
  readonly submitCalls: GPUCommandBufferLike[][] = [];

  writeBuffer(
    buffer: GPUBufferLike,
    bufferOffset: number,
    data: ArrayBufferView | ArrayBuffer,
    dataOffset?: number,
    size?: number,
  ): void {
    this.writeBufferCalls.push({
      buffer: buffer as MockBuffer,
      bufferOffset,
      data,
      dataOffset,
      size,
    });
  }

  copyExternalImageToTexture(
    source: GPUExternalImageSourceLike,
    destination: GPUExternalImageDestinationLike,
    copySize: readonly [number, number] | readonly [number, number, number],
  ): void {
    this.copyCalls.push({ source, destination, copySize });
  }

  submit(commandBuffers: readonly GPUCommandBufferLike[]): void {
    this.submitCalls.push([...commandBuffers]);
  }
}

class MockPass implements GPURenderPassEncoderLike {
  pipeline: GPURenderPipelineLike | null = null;
  readonly bindGroups: Array<{ index: number; bindGroup: GPUBindGroupLike }> =
    [];
  readonly vertexBuffers: Array<{
    slot: number;
    buffer: GPUBufferLike;
    offset?: number;
    size?: number;
  }> = [];
  readonly draws: Array<{
    vertexCount: number;
    instanceCount: number;
    firstVertex: number;
    firstInstance: number;
  }> = [];
  ended = false;

  setPipeline(pipeline: GPURenderPipelineLike): void {
    this.pipeline = pipeline;
  }

  setBindGroup(
    index: number,
    bindGroup: GPUBindGroupLike,
    _dynamicOffsets?: Iterable<number>,
  ): void {
    this.bindGroups.push({ index, bindGroup });
  }

  setVertexBuffer(
    slot: number,
    buffer: GPUBufferLike,
    offset?: number,
    size?: number,
  ): void {
    this.vertexBuffers.push({ slot, buffer, offset, size });
  }

  draw(
    vertexCount: number,
    instanceCount?: number,
    firstVertex?: number,
    firstInstance?: number,
  ): void {
    this.draws.push({
      vertexCount,
      instanceCount: instanceCount ?? 1,
      firstVertex: firstVertex ?? 0,
      firstInstance: firstInstance ?? 0,
    });
  }

  end(): void {
    this.ended = true;
  }
}

class MockEncoder implements GPUCommandEncoderLike {
  readonly passes: MockPass[] = [];
  readonly passDescriptors: GPURenderPassDescriptorLike[] = [];

  beginRenderPass(descriptor: GPURenderPassDescriptorLike): GPURenderPassEncoderLike {
    this.passDescriptors.push(descriptor);
    const pass = new MockPass();
    this.passes.push(pass);
    return pass;
  }

  finish(): GPUCommandBufferLike {
    return { label: "mock-command-buffer" };
  }
}

class MockDevice implements GPUDeviceLike {
  readonly queue = new MockQueue();
  lost?: PromiseLike<{ readonly reason?: string; readonly message?: string }>;

  readonly buffers: MockBuffer[] = [];
  readonly textures: MockTexture[] = [];
  readonly samplers: Array<Record<string, unknown> | undefined> = [];
  readonly shaderModules: GPUShaderModuleDescriptorLike[] = [];
  readonly bindGroupLayouts: Array<Record<string, unknown>> = [];
  readonly bindGroups: MockBindGroup[] = [];
  readonly pipelineLayouts: Array<{
    label?: string;
    bindGroupLayouts: readonly GPUBindGroupLayoutLike[];
  }> = [];
  readonly pipelines: Array<Record<string, unknown>> = [];
  readonly encoders: MockEncoder[] = [];
  destroyed = false;

  constructor(lost?: PromiseLike<{ readonly reason?: string; readonly message?: string }>) {
    if (lost !== undefined) {
      this.lost = lost;
    }
  }

  createShaderModule(descriptor: GPUShaderModuleDescriptorLike): GPUShaderModuleLike {
    this.shaderModules.push(descriptor);
    return { label: descriptor.label };
  }

  createBuffer(descriptor: GPUBufferDescriptorLike): GPUBufferLike {
    const buffer = new MockBuffer(descriptor);
    this.buffers.push(buffer);
    return buffer;
  }

  createSampler(descriptor?: Record<string, unknown>): GPUSamplerLike {
    this.samplers.push(descriptor);
    const label =
      descriptor !== undefined && typeof descriptor.label === "string"
        ? descriptor.label
        : undefined;
    return { label };
  }

  createTexture(descriptor: GPUTextureDescriptorLike): GPUTextureLike {
    const texture = new MockTexture(descriptor);
    this.textures.push(texture);
    return texture;
  }

  createBindGroupLayout(descriptor: Record<string, unknown>): GPUBindGroupLayoutLike {
    this.bindGroupLayouts.push(descriptor);
    const label =
      typeof descriptor.label === "string" ? descriptor.label : undefined;
    return { label };
  }

  createPipelineLayout(descriptor: {
    label?: string;
    bindGroupLayouts: readonly GPUBindGroupLayoutLike[];
  }): GPUPipelineLayoutLike {
    this.pipelineLayouts.push(descriptor);
    return { label: descriptor.label };
  }

  createBindGroup(descriptor: GPUBindGroupDescriptorLike): GPUBindGroupLike {
    const bindGroup = new MockBindGroup(descriptor);
    this.bindGroups.push(bindGroup);
    return bindGroup;
  }

  createRenderPipeline(descriptor: Record<string, unknown>): GPURenderPipelineLike {
    this.pipelines.push(descriptor);
    const label =
      typeof descriptor.label === "string" ? descriptor.label : undefined;
    return { label };
  }

  createCommandEncoder(descriptor?: { label?: string }): GPUCommandEncoderLike {
    const encoder = new MockEncoder();
    this.encoders.push(encoder);
    return encoder;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

class MockAdapter implements GPUAdapterLike {
  requestDeviceCalls = 0;

  constructor(
    private readonly deviceOrError: GPUDeviceLike | Error,
    private readonly events: string[] = [],
  ) {}

  async requestDevice(_descriptor?: Record<string, unknown>): Promise<GPUDeviceLike> {
    this.requestDeviceCalls += 1;
    this.events.push("requestDevice");
    if (this.deviceOrError instanceof Error) {
      throw this.deviceOrError;
    }
    return this.deviceOrError;
  }
}

class MockGPU implements GPUProviderLike {
  requestAdapterCalls = 0;

  constructor(
    private readonly adapterOrError: GPUAdapterLike | null | Error,
    private readonly events: string[] = [],
    private readonly format = "bgra8unorm",
  ) {}

  async requestAdapter(_options?: {
    powerPreference?: "low-power" | "high-performance";
    forceFallbackAdapter?: boolean;
  }): Promise<GPUAdapterLike | null> {
    this.requestAdapterCalls += 1;
    this.events.push("requestAdapter");
    if (this.adapterOrError instanceof Error) {
      throw this.adapterOrError;
    }
    return this.adapterOrError;
  }

  getPreferredCanvasFormat(): string {
    return this.format;
  }
}

class MockGPUCanvasContext implements GPUCanvasContextLike {
  readonly configured: Array<{
    device: GPUDeviceLike;
    format: string;
    alphaMode?: "opaque" | "premultiplied";
  }> = [];
  readonly events: string[];
  unconfigured = false;
  getCurrentTextureCalls = 0;
  private readonly currentTexture = new MockTexture({
    label: "swapchain",
    size: [1280, 720],
    format: "bgra8unorm",
    usage: 0,
  });

  constructor(events: string[] = []) {
    this.events = events;
  }

  configure(configuration: {
    device: GPUDeviceLike;
    format: string;
    alphaMode?: "opaque" | "premultiplied";
  }): void {
    this.events.push("configure");
    this.configured.push(configuration);
  }

  unconfigure(): void {
    this.unconfigured = true;
    this.events.push("unconfigure");
  }

  getCurrentTexture(): GPUTextureLike {
    this.getCurrentTextureCalls += 1;
    return this.currentTexture;
  }
}

class MockCanvas {
  width = 0;
  height = 0;
  readonly contextCalls: string[] = [];
  readonly events: string[];

  constructor(
    public webgpuContext: unknown,
    public context2d: unknown,
    events: string[] = [],
  ) {
    this.events = events;
  }

  getContext(contextId: string): unknown {
    this.contextCalls.push(contextId);
    this.events.push(`getContext:${contextId}`);
    if (contextId === "webgpu") {
      return this.webgpuContext;
    }
    if (contextId === "2d") {
      return this.context2d;
    }
    return null;
  }

  asHTMLCanvasElement(): HTMLCanvasElement {
    return this as unknown as HTMLCanvasElement;
  }
}

type DrawImageCall = {
  image: unknown;
  sx?: number;
  sy?: number;
  sw?: number;
  sh?: number;
  dx: number;
  dy: number;
  dw?: number;
  dh?: number;
  alpha: number;
  composite: string;
  translate: [number, number] | null;
  scale: [number, number] | null;
};

class Mock2DContext {
  readonly calls: string[] = [];
  readonly transforms: Array<[number, number, number, number, number, number]> =
    [];
  readonly clearRects: Array<[number, number, number, number]> = [];
  readonly fillRects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    fillStyle: string;
  }> = [];
  readonly fills: Array<{
    fillStyle: string;
    rect: [number, number, number, number];
    composite: string;
    alpha: number;
  }> = [];
  readonly drawImages: DrawImageCall[] = [];
  readonly translateCalls: Array<[number, number]> = [];
  readonly scaleCalls: Array<[number, number]> = [];
  readonly compositeOps: string[] = [];
  saveCount = 0;
  restoreCount = 0;
  globalAlpha = 1;

  private fillStyleValue = "#000000";
  private compositeValue = "source-over";
  private pendingTranslate: [number, number] | null = null;
  private pendingScale: [number, number] | null = null;

  get fillStyle(): string {
    return this.fillStyleValue;
  }

  set fillStyle(value: string) {
    this.fillStyleValue = value;
    this.calls.push(`fillStyle:${value}`);
  }

  get globalCompositeOperation(): string {
    return this.compositeValue;
  }

  set globalCompositeOperation(value: string) {
    this.compositeValue = value;
    this.compositeOps.push(value);
    this.calls.push(`composite:${value}`);
  }

  setTransform(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void {
    this.transforms.push([a, b, c, d, e, f]);
    this.calls.push("setTransform");
  }

  clearRect(x: number, y: number, width: number, height: number): void {
    this.clearRects.push([x, y, width, height]);
    this.calls.push("clearRect");
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    this.fillRects.push({
      x,
      y,
      width,
      height,
      fillStyle: this.fillStyleValue,
    });
    this.fills.push({
      fillStyle: this.fillStyleValue,
      rect: [x, y, width, height],
      composite: this.compositeValue,
      alpha: this.globalAlpha,
    });
    this.calls.push("fillRect");
  }

  save(): void {
    this.saveCount += 1;
    this.pendingTranslate = null;
    this.pendingScale = null;
    this.calls.push("save");
  }

  restore(): void {
    this.restoreCount += 1;
    this.pendingTranslate = null;
    this.pendingScale = null;
    this.calls.push("restore");
  }

  translate(x: number, y: number): void {
    this.translateCalls.push([x, y]);
    this.pendingTranslate = [x, y];
    this.calls.push("translate");
  }

  scale(x: number, y: number): void {
    this.scaleCalls.push([x, y]);
    this.pendingScale = [x, y];
    this.calls.push("scale");
  }

  drawImage(...args: unknown[]): void {
    let call: DrawImageCall;
    if (args.length === 9) {
      const [image, sx, sy, sw, sh, dx, dy, dw, dh] = args as [
        unknown,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      call = {
        image,
        sx,
        sy,
        sw,
        sh,
        dx,
        dy,
        dw,
        dh,
        alpha: this.globalAlpha,
        composite: this.compositeValue,
        translate: this.pendingTranslate,
        scale: this.pendingScale,
      };
    } else if (args.length === 5) {
      const [image, dx, dy, dw, dh] = args as [
        unknown,
        number,
        number,
        number,
        number,
      ];
      call = {
        image,
        dx,
        dy,
        dw,
        dh,
        alpha: this.globalAlpha,
        composite: this.compositeValue,
        translate: this.pendingTranslate,
        scale: this.pendingScale,
      };
    } else if (args.length === 3) {
      const [image, dx, dy] = args as [unknown, number, number];
      call = {
        image,
        dx,
        dy,
        alpha: this.globalAlpha,
        composite: this.compositeValue,
        translate: this.pendingTranslate,
        scale: this.pendingScale,
      };
    } else {
      throw new Error(`Mock2DContext.drawImage: aridad inesperada (${args.length})`);
    }
    this.drawImages.push(call);
    this.calls.push("drawImage");
  }
}

class MockScratchCanvas {
  readonly context = new Mock2DContext();

  constructor(
    public width: number,
    public height: number,
  ) {}

  getContext(contextId: string): unknown {
    return contextId === "2d" ? this.context : null;
  }

  asCanvas(): HTMLCanvasElement {
    return this as unknown as HTMLCanvasElement;
  }
}

function createStandardWebGPU(): {
  events: string[];
  canvas: MockCanvas;
  context: MockGPUCanvasContext;
  context2d: Mock2DContext;
  device: MockDevice;
  adapter: MockAdapter;
  gpu: MockGPU;
} {
  const events: string[] = [];
  const device = new MockDevice();
  const adapter = new MockAdapter(device, events);
  const context = new MockGPUCanvasContext(events);
  const context2d = new Mock2DContext();
  const canvas = new MockCanvas(context, context2d, events);
  const gpu = new MockGPU(adapter, events);
  return { events, canvas, context, context2d, device, adapter, gpu };
}

function createWebGPUBackend(
  harness: ReturnType<typeof createStandardWebGPU>,
  extra: Partial<WebGPUBackendOptions> = {},
): WebGPUBackend {
  return new WebGPUBackend({
    canvas: harness.canvas.asHTMLCanvasElement(),
    gpu: harness.gpu,
    width: 800,
    height: 450,
    dpr: 1,
    ...extra,
  });
}

function createCanvas2DHarness(
  options: {
    width?: number;
    height?: number;
    dpr?: number;
    createImageBitmapFn?: CreateImageBitmapFn;
    createScratchCanvas?: (
      width: number,
      height: number,
    ) => HTMLCanvasElement | OffscreenCanvas | null;
  } = {},
): {
  canvas: MockCanvas;
  ctx: Mock2DContext;
  backend: Canvas2DBackend;
} {
  const ctx = new Mock2DContext();
  const canvas = new MockCanvas(null, ctx);
  const backend = new Canvas2DBackend({
    canvas: canvas.asHTMLCanvasElement(),
    width: options.width ?? 800,
    height: options.height ?? 450,
    dpr: options.dpr ?? 1,
    createImageBitmapFn: options.createImageBitmapFn,
    createScratchCanvas: options.createScratchCanvas ?? (() => null),
  });
  return { canvas, ctx, backend };
}

function buffersByLabel(device: MockDevice, label: string): MockBuffer[] {
  return device.buffers.filter((buffer) => buffer.descriptor.label === label);
}

function callsForBuffer(queue: MockQueue, buffer: MockBuffer): WriteBufferCall[] {
  return queue.writeBufferCalls.filter((call) => call.buffer === buffer);
}

function readInstanceFloats(call: WriteBufferCall): Float32Array {
  const data = call.data;
  if (!(data instanceof ArrayBuffer)) {
    throw new Error("Se esperaba ArrayBuffer en el writeBuffer de instancias");
  }
  const offset = call.dataOffset ?? 0;
  const byteLength = call.size ?? data.byteLength - offset;
  return new Float32Array(data, offset, byteLength / 4);
}

describe("sprites.wgsl", () => {
  it("declara bindings, atributos de instancia y lógica flipX exactos", () => {
    expect(spritesShader).toContain("struct ViewportUniform");
    expect(spritesShader).toContain("size: vec2<f32>");
    expect(spritesShader).toContain("_pad: vec2<f32>");
    expect(spritesShader).toContain(
      "@group(0) @binding(0) var<uniform> viewport: ViewportUniform;",
    );
    expect(spritesShader).toContain(
      "@group(1) @binding(0) var spriteSampler: sampler;",
    );
    expect(spritesShader).toContain(
      "@group(1) @binding(1) var spriteTex: texture_2d<f32>;",
    );
    for (const location of [0, 1, 2, 3]) {
      expect(spritesShader).toContain(`@location(${location})`);
    }
    expect(spritesShader).toContain(
      "let ndcX = (px.x / viewport.size.x) * 2.0 - 1.0;",
    );
    expect(spritesShader).toContain(
      "let ndcY = 1.0 - (px.y / viewport.size.y) * 2.0;",
    );
    expect(spritesShader).toContain("input.params.y > 0.5");
    expect(spritesShader).toContain(
      "return vec4<f32>(tex.rgb * in.tint.rgb, tex.a * in.tint.a * in.opacity);",
    );
  });
});

describe("WebGPUBackend", () => {
  it("init respeta el orden adapter → device → canvas y es idempotente", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h, { width: 800, height: 450, dpr: 2 });
    await backend.init();

    expect(h.events.slice(0, 3)).toEqual([
      "requestAdapter",
      "requestDevice",
      "getContext:webgpu",
    ]);
    expect(h.events.indexOf("configure")).toBeGreaterThan(
      h.events.indexOf("getContext:webgpu"),
    );
    expect(h.context.configured).toHaveLength(1);
    expect(h.context.configured[0]).toMatchObject({
      format: "bgra8unorm",
      alphaMode: "premultiplied",
    });
    expect(h.canvas.width).toBe(1600);
    expect(h.canvas.height).toBe(900);
    expect(h.device.shaderModules).toHaveLength(1);
    expect(h.device.shaderModules[0]?.code).toBe(spritesShader);
    expect(h.device.samplers).toHaveLength(1);
    expect(h.device.samplers[0]).toMatchObject({
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      magFilter: "linear",
      minFilter: "linear",
    });

    const pipeline = h.device.pipelines[0];
    expect(pipeline).toMatchObject({
      vertex: {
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
        entryPoint: "fs_main",
        targets: [
          {
            format: "bgra8unorm",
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

    const viewportBuffer = buffersByLabel(h.device, "kataru-viewport-buffer")[0];
    expect(viewportBuffer?.descriptor.size).toBe(16);
    expect(viewportBuffer?.descriptor.usage).toBe(
      GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    );
    const instanceBuffer = buffersByLabel(h.device, "kataru-instance-buffer")[0];
    expect(instanceBuffer?.descriptor.size).toBe(32 * INSTANCE_STRIDE_BYTES);
    expect(instanceBuffer?.descriptor.usage).toBe(
      GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    );

    await backend.init();
    expect(h.gpu.requestAdapterCalls).toBe(1);
    expect(h.adapter.requestDeviceCalls).toBe(1);
    expect(h.context.configured).toHaveLength(1);
    expect(h.device.pipelines).toHaveLength(1);
  });

  it("init rechaza sin gpu o sin adapter antes de tocar el canvas", async () => {
    const canvas = new MockCanvas(
      new MockGPUCanvasContext(),
      new Mock2DContext(),
    );
    const noGpu = new WebGPUBackend({
      canvas: canvas.asHTMLCanvasElement(),
      gpu: null,
    });
    await expect(noGpu.init()).rejects.toThrow(/WebGPU no está disponible/);

    const gpu = new MockGPU(null);
    const noAdapter = new WebGPUBackend({
      canvas: canvas.asHTMLCanvasElement(),
      gpu,
      width: 800,
      height: 450,
    });
    await expect(noAdapter.init()).rejects.toThrow(/GPUAdapter/);
    expect(canvas.contextCalls).toEqual([]);
  });

  it("render lanza Error antes de init y es no-op después de dispose", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h);
    expect(() => backend.render(makeFrame([]))).toThrow(/antes de init/);

    await backend.init();
    backend.dispose();
    const encodersBefore = h.device.encoders.length;
    expect(() => backend.render(makeFrame([]))).not.toThrow();
    expect(h.device.encoders.length).toBe(encodersBefore);
    await expect(backend.init()).rejects.toThrow(/liberado/);
  });

  it("agrupa quads en rachas consecutivas y sube un único subarray de instancias", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h);
    await backend.init();

    const bgImage = new FakeBitmap(200, 100);
    const spAImage = new FakeBitmap(100, 100);
    const spBImage = new FakeBitmap(120, 80);
    const infoBg = await backend.uploadTexture("bg", bgImage.asImageBitmap());
    await backend.uploadTexture("spA", spAImage.asImageBitmap());
    await backend.uploadTexture("spB", spBImage.asImageBitmap());
    expect(infoBg).toEqual({ id: "bg", width: 200, height: 100 });
    expect(backend.hasTexture("bg")).toBe(true);
    expect(backend.hasTexture("spA")).toBe(true);
    expect(backend.hasTexture("spB")).toBe(true);

    const firstTexture = h.device.textures[0];
    expect(firstTexture?.descriptor.format).toBe("rgba8unorm");
    expect(firstTexture?.descriptor.usage).toBe(
      GPU_TEXTURE_USAGE.TEXTURE_BINDING |
        GPU_TEXTURE_USAGE.COPY_DST |
        GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
    );
    expect(h.device.queue.copyCalls).toHaveLength(3);
    expect(h.device.queue.copyCalls[0]?.copySize).toEqual([200, 100]);
    expect(h.device.queue.copyCalls[0]?.source.source).toBe(bgImage.asImageBitmap());

    backend.render(
      makeFrame(
        [
          makeQuad({ assetId: "bg", kind: "background", x: 1 }),
          makeQuad({ assetId: "spA", x: 2 }),
          makeQuad({ assetId: "spA", x: 3 }),
          makeQuad({ assetId: "spB", x: 4 }),
          makeQuad({ assetId: "spA", x: 5 }),
        ],
        { clearColor: [0.1, 0.2, 0.3, 0.4] },
      ),
    );

    expect(h.device.encoders).toHaveLength(1);
    const encoder = h.device.encoders[0]!;
    const pass = encoder.passes[0]!;
    expect(pass).toBeDefined();
    expect(pass.ended).toBe(true);
    expect(pass.draws).toEqual([
      { vertexCount: 6, instanceCount: 1, firstVertex: 0, firstInstance: 0 },
      { vertexCount: 6, instanceCount: 2, firstVertex: 0, firstInstance: 1 },
      { vertexCount: 6, instanceCount: 1, firstVertex: 0, firstInstance: 3 },
      { vertexCount: 6, instanceCount: 1, firstVertex: 0, firstInstance: 4 },
    ]);

    const textureBindGroups = pass.bindGroups
      .filter((entry) => entry.index === 1)
      .map((entry) => (entry.bindGroup as MockBindGroup).descriptor.label);
    expect(textureBindGroups).toEqual([
      "kataru-texture-bind-group-bg",
      "kataru-texture-bind-group-spA",
      "kataru-texture-bind-group-spB",
      "kataru-texture-bind-group-spA",
    ]);
    expect(pass.bindGroups.filter((entry) => entry.index === 0)).toHaveLength(1);
    expect(pass.vertexBuffers).toHaveLength(1);

    const passDescriptor = encoder.passDescriptors[0];
    const attachment = passDescriptor?.colorAttachments[0];
    expect(attachment?.loadOp).toBe("clear");
    expect(attachment?.storeOp).toBe("store");
    expect(attachment?.clearValue).toEqual({ r: 0.1, g: 0.2, b: 0.3, a: 0.4 });

    const viewportBuffer = buffersByLabel(h.device, "kataru-viewport-buffer")[0]!;
    const instanceBuffer = buffersByLabel(h.device, "kataru-instance-buffer")[0]!;
    const viewportCall = callsForBuffer(h.device.queue, viewportBuffer)[0]!;
    expect(Array.from(viewportCall.data as Float32Array)).toEqual([
      800, 450, 0, 0,
    ]);

    const instanceCalls = callsForBuffer(h.device.queue, instanceBuffer);
    expect(instanceCalls).toHaveLength(1);
    const instanceCall = instanceCalls[0]!;
    expect(instanceCall.bufferOffset).toBe(0);
    expect(instanceCall.data).toBeInstanceOf(ArrayBuffer);
    expect(instanceCall.dataOffset).toBe(0);
    expect(instanceCall.size).toBe(5 * INSTANCE_STRIDE_BYTES);
    const floats = readInstanceFloats(instanceCall);
    expect(floats).toHaveLength(5 * 16);
    for (let index = 0; index < 5; index += 1) {
      expect(floats[index * 16 + INSTANCE_OFFSETS.x]).toBe(index + 1);
    }

    expect(h.device.queue.submitCalls).toHaveLength(1);
    expect(h.device.queue.submitCalls[0]).toHaveLength(1);
  });

  it("crece gpuInstanceBuffer geométricamente y destruye el buffer anterior", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h, { initialInstanceCapacity: 2 });
    await backend.init();
    await backend.uploadTexture("a", new FakeBitmap(50, 50).asImageBitmap());

    const initialBuffers = buffersByLabel(h.device, "kataru-instance-buffer");
    expect(initialBuffers).toHaveLength(1);
    const initialBuffer = initialBuffers[0]!;
    expect(initialBuffer.descriptor.size).toBe(2 * INSTANCE_STRIDE_BYTES);

    backend.render(
      makeFrame([
        makeQuad({ assetId: "a", x: 1 }),
        makeQuad({ assetId: "a", x: 2 }),
        makeQuad({ assetId: "a", x: 3 }),
      ]),
    );

    expect(initialBuffer.destroyed).toBe(true);
    expect(initialBuffer.destroyCount).toBe(1);
    const grownBuffers = buffersByLabel(h.device, "kataru-instance-buffer");
    expect(grownBuffers).toHaveLength(2);
    const grownBuffer = grownBuffers[1]!;
    expect(grownBuffer.descriptor.size).toBe(4 * INSTANCE_STRIDE_BYTES);
    expect(grownBuffer.descriptor.usage).toBe(
      GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    );
    const pass = h.device.encoders[0]?.passes[0];
    expect(pass?.vertexBuffers[0]?.buffer).toBe(grownBuffer);
    const calls = callsForBuffer(h.device.queue, grownBuffer);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.size).toBe(3 * INSTANCE_STRIDE_BYTES);
  });

  it("Blob decodificado cierra el bitmap temporal; ImageBitmap externo no se cierra", async () => {
    const h = createStandardWebGPU();
    const blobBitmap = new FakeBitmap(64, 32);
    const backend = createWebGPUBackend(h, {
      createImageBitmapFn: async () => blobBitmap.asImageBitmap(),
    });
    await backend.init();

    const blobInfo = await backend.uploadTexture("blob", new Blob(["img"]));
    expect(blobInfo).toEqual({ id: "blob", width: 64, height: 32 });
    expect(blobBitmap.closeCount).toBe(1);

    const external = new FakeBitmap(32, 64);
    const externalInfo = await backend.uploadTexture(
      "external",
      external.asImageBitmap(),
    );
    expect(externalInfo).toEqual({ id: "external", width: 32, height: 64 });
    expect(external.closeCount).toBe(0);

    backend.releaseTexture("blob");
    expect(blobBitmap.closeCount).toBe(1);
    backend.releaseTexture("external");
    expect(external.closeCount).toBe(0);
  });

  it("reemplazar assetId libera la textura anterior y release/dispose destruyen recursos", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h);
    await backend.init();
    await backend.uploadTexture("a", new FakeBitmap(10, 10).asImageBitmap());
    const firstTexture = h.device.textures[0]!;
    await backend.uploadTexture("a", new FakeBitmap(20, 20).asImageBitmap());
    expect(firstTexture.destroyed).toBe(true);
    expect(backend.hasTexture("a")).toBe(true);
    const currentTexture = h.device.textures[1]!;
    expect(currentTexture.destroyed).toBe(false);

    await backend.uploadTexture("b", new FakeBitmap(10, 10).asImageBitmap());
    const textureB = h.device.textures[2]!;
    const viewportBuffer = buffersByLabel(h.device, "kataru-viewport-buffer")[0]!;
    const instanceBuffer = buffersByLabel(h.device, "kataru-instance-buffer")[0]!;

    backend.releaseTexture("a");
    expect(currentTexture.destroyed).toBe(true);
    expect(textureB.destroyed).toBe(false);
    expect(backend.hasTexture("a")).toBe(false);
    expect(backend.hasTexture("b")).toBe(true);

    backend.dispose();
    expect(textureB.destroyed).toBe(true);
    expect(viewportBuffer.destroyed).toBe(true);
    expect(instanceBuffer.destroyed).toBe(true);
    expect(h.context.unconfigured).toBe(true);

    const destroyCounts = {
      a: currentTexture.destroyCount,
      b: textureB.destroyCount,
      viewport: viewportBuffer.destroyCount,
      instance: instanceBuffer.destroyCount,
    };
    backend.dispose();
    expect(currentTexture.destroyCount).toBe(destroyCounts.a);
    expect(textureB.destroyCount).toBe(destroyCounts.b);
    expect(viewportBuffer.destroyCount).toBe(destroyCounts.viewport);
    expect(instanceBuffer.destroyCount).toBe(destroyCounts.instance);
    await expect(
      backend.uploadTexture("c", new FakeBitmap(10, 10).asImageBitmap()),
    ).rejects.toThrow(/liberado/);
  });

  it("device.lost deja render() como no-op seguro sin rechazos no capturados", async () => {
    const events1: string[] = [];
    const device1 = new MockDevice(Promise.resolve({ reason: "destroyed" }));
    const adapter1 = new MockAdapter(device1, events1);
    const context1 = new MockGPUCanvasContext(events1);
    const canvas1 = new MockCanvas(context1, new Mock2DContext(), events1);
    const gpu1 = new MockGPU(adapter1, events1);
    const backend1 = new WebGPUBackend({
      canvas: canvas1.asHTMLCanvasElement(),
      gpu: gpu1,
      width: 800,
      height: 450,
    });
    await backend1.init();
    await Promise.resolve();
    await Promise.resolve();
    const encoders1 = device1.encoders.length;
    expect(() => backend1.render(makeFrame([makeQuad()]))).not.toThrow();
    expect(device1.encoders.length).toBe(encoders1);

    let rejectLost: (reason?: unknown) => void = () => {};
    const lostPromise = new Promise<{ reason?: string }>((_resolve, reject) => {
      rejectLost = (reason?: unknown) => reject(reason);
    });
    const events2: string[] = [];
    const device2 = new MockDevice(lostPromise);
    const adapter2 = new MockAdapter(device2, events2);
    const context2 = new MockGPUCanvasContext(events2);
    const canvas2 = new MockCanvas(context2, new Mock2DContext(), events2);
    const gpu2 = new MockGPU(adapter2, events2);
    const backend2 = new WebGPUBackend({
      canvas: canvas2.asHTMLCanvasElement(),
      gpu: gpu2,
      width: 800,
      height: 450,
    });
    await backend2.init();
    rejectLost(new Error("GPU process crashed"));
    await Promise.resolve();
    await Promise.resolve();
    const encoders2 = device2.encoders.length;
    expect(() => backend2.render(makeFrame([makeQuad()]))).not.toThrow();
    expect(device2.encoders.length).toBe(encoders2);
  });

  it("omite quads con assetId sin textura sin romper el frame", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h);
    await backend.init();
    await backend.uploadTexture("present", new FakeBitmap(30, 30).asImageBitmap());

    backend.render(
      makeFrame([
        makeQuad({ assetId: "present", x: 1 }),
        makeQuad({ assetId: "missing", x: 2 }),
        makeQuad({ assetId: "present", x: 3 }),
      ]),
    );
    const pass = h.device.encoders[0]?.passes[0]!;
    expect(pass.draws).toEqual([
      { vertexCount: 6, instanceCount: 2, firstVertex: 0, firstInstance: 0 },
    ]);
    const instanceBuffer = buffersByLabel(h.device, "kataru-instance-buffer")[0]!;
    const call = callsForBuffer(h.device.queue, instanceBuffer)[0]!;
    expect(call.size).toBe(2 * INSTANCE_STRIDE_BYTES);
    const floats = readInstanceFloats(call);
    expect(floats[INSTANCE_OFFSETS.x]).toBe(1);
    expect(floats[16 + INSTANCE_OFFSETS.x]).toBe(3);
  });

  it("resize valida dimensiones y rechaza valores no positivos", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h);
    await backend.init();
    backend.resize(640, 360, 1.5);
    expect(h.canvas.width).toBe(960);
    expect(h.canvas.height).toBe(540);
    expect(() => backend.resize(0, 100)).toThrow(RangeError);
    expect(() => backend.resize(100, Number.NaN)).toThrow(RangeError);
    expect(() => backend.resize(100, 100, 0)).toThrow(RangeError);
  });
});

describe("Canvas2DBackend", () => {
  it("init obtiene contexto 2d y resize aplica dpr; render limpia y aplica UV/flip/alpha", async () => {
    const { canvas, ctx, backend } = createCanvas2DHarness({
      width: 800,
      height: 450,
      dpr: 2,
    });
    await backend.init();
    expect(canvas.contextCalls).toEqual(["2d"]);
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(900);

    const image = new FakeBitmap(200, 100);
    const info = await backend.uploadTexture("a", image.asImageBitmap());
    expect(info).toEqual({ id: "a", width: 200, height: 100 });
    expect(backend.hasTexture("a")).toBe(true);

    backend.render(
      makeFrame(
        [
          makeQuad({
            assetId: "a",
            x: 10,
            y: 20,
            width: 100,
            height: 50,
            u0: 0.25,
            v0: 0.5,
            u1: 0.75,
            v1: 1,
            r: 1,
            g: 1,
            b: 1,
            a: 0.5,
            opacity: 0.5,
            flipX: true,
          }),
        ],
        { width: 800, height: 450, clearColor: [0.1, 0.2, 0.3, 0.5] },
      ),
    );

    expect(ctx.transforms[0]).toEqual([2, 0, 0, 2, 0, 0]);
    expect(ctx.clearRects).toEqual([[0, 0, 800, 450]]);
    expect(ctx.fillRects).toEqual([
      {
        x: 0,
        y: 0,
        width: 800,
        height: 450,
        fillStyle: "rgba(26, 51, 77, 0.5)",
      },
    ]);
    expect(ctx.translateCalls).toEqual([[110, 20]]);
    expect(ctx.scaleCalls).toEqual([[-1, 1]]);
    expect(ctx.drawImages).toHaveLength(1);
    const draw = ctx.drawImages[0]!;
    expect(draw.image).toBe(image.asImageBitmap());
    expect(draw.sx).toBe(50);
    expect(draw.sy).toBe(50);
    expect(draw.sw).toBe(100);
    expect(draw.sh).toBe(50);
    expect(draw.dx).toBe(0);
    expect(draw.dy).toBe(0);
    expect(draw.dw).toBe(100);
    expect(draw.dh).toBe(50);
    expect(draw.alpha).toBeCloseTo(0.25);
    expect(ctx.saveCount).toBe(1);
    expect(ctx.restoreCount).toBe(1);
  });

  it("fast path sin tint dibuja directo y no crea scratch canvas", async () => {
    const scratches: MockScratchCanvas[] = [];
    const { ctx, backend } = createCanvas2DHarness({
      createScratchCanvas: (width, height) => {
        const scratch = new MockScratchCanvas(width, height);
        scratches.push(scratch);
        return scratch.asCanvas();
      },
    });
    await backend.init();
    const image = new FakeBitmap(200, 100);
    await backend.uploadTexture("a", image.asImageBitmap());

    backend.render(
      makeFrame([
        makeQuad({
          assetId: "a",
          x: 10,
          y: 20,
          width: 100,
          height: 50,
          r: 1,
          g: 1,
          b: 1,
          a: 0.4,
          opacity: 0.5,
        }),
      ]),
    );

    expect(scratches).toHaveLength(0);
    expect(ctx.drawImages).toHaveLength(1);
    const draw = ctx.drawImages[0]!;
    expect(draw.image).toBe(image.asImageBitmap());
    expect(draw.sx).toBe(0);
    expect(draw.sy).toBe(0);
    expect(draw.sw).toBe(200);
    expect(draw.sh).toBe(100);
    expect(draw.dx).toBe(10);
    expect(draw.dy).toBe(20);
    expect(draw.dw).toBe(100);
    expect(draw.dh).toBe(50);
    expect(draw.alpha).toBeCloseTo(0.2);
  });

  it("tint no blanco usa scratch canvas con multiply y destination-in", async () => {
    const scratches: MockScratchCanvas[] = [];
    const { ctx, backend } = createCanvas2DHarness({
      createScratchCanvas: (width, height) => {
        const scratch = new MockScratchCanvas(width, height);
        scratches.push(scratch);
        return scratch.asCanvas();
      },
    });
    await backend.init();
    const image = new FakeBitmap(200, 100);
    await backend.uploadTexture("a", image.asImageBitmap());

    backend.render(
      makeFrame([
        makeQuad({
          assetId: "a",
          x: 5,
          y: 6,
          width: 100,
          height: 50,
          r: 0.5,
          g: 0.25,
          b: 1,
          a: 1,
          opacity: 0.8,
        }),
      ]),
    );

    expect(scratches).toHaveLength(1);
    const scratch = scratches[0]!;
    expect(scratch.width).toBe(100);
    expect(scratch.height).toBe(50);
    const sctx = scratch.context;
    expect(sctx.drawImages).toHaveLength(2);
    expect(sctx.drawImages[0]).toMatchObject({
      image: image.asImageBitmap(),
      sx: 0,
      sy: 0,
      sw: 200,
      sh: 100,
      dx: 0,
      dy: 0,
      dw: 100,
      dh: 50,
      alpha: 1,
      composite: "source-over",
    });
    expect(sctx.drawImages[1]).toMatchObject({
      image: image.asImageBitmap(),
      sx: 0,
      sy: 0,
      sw: 200,
      sh: 100,
      dx: 0,
      dy: 0,
      dw: 100,
      dh: 50,
      composite: "destination-in",
    });
    expect(sctx.fills).toEqual([
      {
        fillStyle: "rgb(128, 64, 255)",
        rect: [0, 0, 100, 50],
        composite: "multiply",
        alpha: 1,
      },
    ]);
    expect(sctx.compositeOps).toContain("multiply");
    expect(sctx.compositeOps).toContain("destination-in");

    expect(ctx.drawImages).toHaveLength(1);
    const mainDraw = ctx.drawImages[0]!;
    expect(mainDraw.image).toBe(scratch.asCanvas());
    expect(mainDraw.dx).toBe(5);
    expect(mainDraw.dy).toBe(6);
    expect(mainDraw.dw).toBe(100);
    expect(mainDraw.dh).toBe(50);
    expect(mainDraw.alpha).toBeCloseTo(0.8);
  });

  it("sin scratch canvas degrada a dibujo sin tint sin fallar", async () => {
    const { ctx, backend } = createCanvas2DHarness({
      createScratchCanvas: () => null,
    });
    await backend.init();
    const image = new FakeBitmap(50, 50);
    await backend.uploadTexture("a", image.asImageBitmap());
    expect(() =>
      backend.render(
        makeFrame([makeQuad({ assetId: "a", r: 0.5, g: 0.5, b: 0.5 })]),
      ),
    ).not.toThrow();
    expect(ctx.drawImages).toHaveLength(1);
    expect(ctx.drawImages[0]?.image).toBe(image.asImageBitmap());
  });

  it("render lanza antes de init, omite texturas faltantes y falla si no hay contexto 2d", async () => {
    const { ctx, backend } = createCanvas2DHarness();
    expect(() => backend.render(makeFrame([]))).toThrow(/antes de init/);
    await backend.init();
    const image = new FakeBitmap(30, 30);
    await backend.uploadTexture("present", image.asImageBitmap());
    backend.render(
      makeFrame([
        makeQuad({ assetId: "missing" }),
        makeQuad({ assetId: "present" }),
      ]),
    );
    expect(ctx.drawImages).toHaveLength(1);
    expect(ctx.drawImages[0]?.image).toBe(image.asImageBitmap());

    const noContextCanvas = new MockCanvas(null, null);
    const failing = new Canvas2DBackend({
      canvas: noContextCanvas.asHTMLCanvasElement(),
      width: 800,
      height: 450,
    });
    await expect(failing.init()).rejects.toThrow(/Canvas 2D/);
  });

  it("Blob decodificado cierra el bitmap al liberar/desposeer; ImageBitmap externo no se cierra", async () => {
    const blobBitmap = new FakeBitmap(64, 32);
    const { backend } = createCanvas2DHarness({
      createImageBitmapFn: async () => blobBitmap.asImageBitmap(),
    });
    await backend.init();
    const info = await backend.uploadTexture("blob", new Blob(["x"]));
    expect(info).toEqual({ id: "blob", width: 64, height: 32 });
    expect(blobBitmap.closeCount).toBe(0);
    expect(backend.hasTexture("blob")).toBe(true);
    backend.releaseTexture("blob");
    expect(blobBitmap.closeCount).toBe(1);
    expect(backend.hasTexture("blob")).toBe(false);

    const external = new FakeBitmap(10, 10);
    await backend.uploadTexture("external", external.asImageBitmap());
    backend.releaseTexture("external");
    expect(external.closeCount).toBe(0);

    const disposeBitmap = new FakeBitmap(20, 20);
    const disposeHarness = createCanvas2DHarness({
      createImageBitmapFn: async () => disposeBitmap.asImageBitmap(),
    });
    await disposeHarness.backend.init();
    await disposeHarness.backend.uploadTexture("b", new Blob(["y"]));
    disposeHarness.backend.dispose();
    expect(disposeBitmap.closeCount).toBe(1);
    const drawsBefore = disposeHarness.ctx.drawImages.length;
    expect(() =>
      disposeHarness.backend.render(makeFrame([makeQuad({ assetId: "b" })])),
    ).not.toThrow();
    expect(disposeHarness.ctx.drawImages.length).toBe(drawsBefore);
  });
});

describe("createRenderer()", () => {
  it("'auto' selecciona WebGPU cuando el dispositivo está sano", async () => {
    const h = createStandardWebGPU();
    const reasons: unknown[] = [];
    const backend = await createRenderer({
      canvas: h.canvas.asHTMLCanvasElement(),
      gpu: h.gpu,
      width: 800,
      height: 450,
      dpr: 1,
      onFallback: (reason) => reasons.push(reason),
    });
    expect(backend.kind).toBe("webgpu");
    expect(reasons).toHaveLength(0);
    expect(h.canvas.contextCalls).toEqual(["webgpu"]);
    expect(h.adapter.requestDeviceCalls).toBe(1);
    expect(h.context.configured).toHaveLength(1);
  });

  it("'auto' degrada a canvas2d cuando gpu es null sin llamar getContext('webgpu')", async () => {
    const canvas = new MockCanvas(
      new MockGPUCanvasContext(),
      new Mock2DContext(),
    );
    const reasons: unknown[] = [];
    const backend = await createRenderer({
      canvas: canvas.asHTMLCanvasElement(),
      gpu: null,
      width: 800,
      height: 450,
      dpr: 1,
      onFallback: (reason) => reasons.push(reason),
    });
    expect(backend.kind).toBe("canvas2d");
    expect(canvas.contextCalls).toEqual(["2d"]);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toBeInstanceOf(Error);
    expect((reasons[0] as Error).message).toMatch(/WebGPU no está disponible/);
  });

  it("'auto' degrada cuando requestAdapter devuelve null sin tocar el canvas", async () => {
    const events: string[] = [];
    const gpu = new MockGPU(null, events);
    const canvas = new MockCanvas(
      new MockGPUCanvasContext(events),
      new Mock2DContext(),
      events,
    );
    const reasons: unknown[] = [];
    const backend = await createRenderer({
      canvas: canvas.asHTMLCanvasElement(),
      gpu,
      width: 800,
      height: 450,
      dpr: 1,
      onFallback: (reason) => reasons.push(reason),
    });
    expect(backend.kind).toBe("canvas2d");
    expect(gpu.requestAdapterCalls).toBe(1);
    expect(canvas.contextCalls).toEqual(["2d"]);
    expect(reasons).toHaveLength(1);
    expect((reasons[0] as Error).message).toMatch(/GPUAdapter/);
  });

  it("'auto' degrada cuando requestDevice rechaza sin tocar el canvas", async () => {
    const events: string[] = [];
    const device = new MockDevice();
    const adapter = new MockAdapter(new Error("requestDevice falló"), events);
    const gpu = new MockGPU(adapter, events);
    const canvas = new MockCanvas(
      new MockGPUCanvasContext(events),
      new Mock2DContext(),
      events,
    );
    const reasons: unknown[] = [];
    const backend = await createRenderer({
      canvas: canvas.asHTMLCanvasElement(),
      gpu,
      width: 800,
      height: 450,
      dpr: 1,
      onFallback: (reason) => reasons.push(reason),
    });
    expect(backend.kind).toBe("canvas2d");
    expect(device).toBeDefined();
    expect(canvas.contextCalls).toEqual(["2d"]);
    expect(reasons).toHaveLength(1);
    expect((reasons[0] as Error).message).toBe("requestDevice falló");
  });

  it("'auto' degrada cuando canvas.getContext('webgpu') devuelve null", async () => {
    const events: string[] = [];
    const device = new MockDevice();
    const adapter = new MockAdapter(device, events);
    const gpu = new MockGPU(adapter, events);
    const canvas = new MockCanvas(null, new Mock2DContext(), events);
    const reasons: unknown[] = [];
    const backend = await createRenderer({
      canvas: canvas.asHTMLCanvasElement(),
      gpu,
      width: 800,
      height: 450,
      dpr: 1,
      onFallback: (reason) => reasons.push(reason),
    });
    expect(backend.kind).toBe("canvas2d");
    expect(canvas.contextCalls).toEqual(["webgpu", "2d"]);
    expect(reasons).toHaveLength(1);
    expect((reasons[0] as Error).message).toMatch(/webgpu/i);
  });

  it("'webgpu' lanza error cuando WebGPU no está disponible y no llama onFallback", async () => {
    const h = createStandardWebGPU();
    const reasons: unknown[] = [];
    await expect(
      createRenderer({
        canvas: h.canvas.asHTMLCanvasElement(),
        gpu: null,
        preferredBackend: "webgpu",
        width: 800,
        height: 450,
        dpr: 1,
        onFallback: (reason) => reasons.push(reason),
      }),
    ).rejects.toThrow(/WebGPU no está disponible/);
    expect(reasons).toHaveLength(0);
    expect(h.canvas.contextCalls).toEqual([]);
  });

  it("'canvas2d' ignora gpu aunque esté disponible", async () => {
    const h = createStandardWebGPU();
    const backend = await createRenderer({
      canvas: h.canvas.asHTMLCanvasElement(),
      gpu: h.gpu,
      preferredBackend: "canvas2d",
      width: 800,
      height: 450,
      dpr: 1,
    });
    expect(backend.kind).toBe("canvas2d");
    expect(h.gpu.requestAdapterCalls).toBe(0);
    expect(h.canvas.contextCalls).toEqual(["2d"]);
    expect(h.context.configured).toHaveLength(0);
  });
});

function buildCrossfadeController(): StageController {
  const controller = new StageController({
    width: 800,
    height: 450,
    clearColor: [0.05, 0.05, 0.1, 1],
  });
  controller.setTextureSize("a", 1600, 900);
  controller.setTextureSize("b", 1600, 900);
  controller.setBackground({ assetId: "a" });
  controller.setBackground({
    assetId: "b",
    transition: "crossfade",
    durationMs: 350,
  });
  return controller;
}

describe("integración StageController → backends", () => {
  it("crossfade renderiza los quads esperados con WebGPUBackend", async () => {
    const h = createStandardWebGPU();
    const backend = createWebGPUBackend(h);
    await backend.init();
    await backend.uploadTexture("a", new FakeBitmap(1600, 900).asImageBitmap());
    await backend.uploadTexture("b", new FakeBitmap(1600, 900).asImageBitmap());

    const controller = buildCrossfadeController();
    const expected = [
      { assets: ["a"], opacities: [1] },
      { assets: ["a", "b"], opacities: [0.5, 0.5] },
      { assets: ["b"], opacities: [1] },
    ];
    const steps = [0, 175, 175];

    for (let index = 0; index < steps.length; index += 1) {
      controller.step(steps[index]!);
      const frame = controller.buildFrame();
      const expectedFrame = expected[index]!;
      expect(frame.quads.map((quad) => quad.assetId)).toEqual(
        expectedFrame.assets,
      );

      backend.render(frame);
      const encoder = h.device.encoders[h.device.encoders.length - 1]!;
      const pass = encoder.passes[0]!;
      expect(pass.draws).toHaveLength(expectedFrame.assets.length);
      const labels = pass.bindGroups
        .filter((entry) => entry.index === 1)
        .map((entry) => (entry.bindGroup as MockBindGroup).descriptor.label);
      expect(labels).toEqual(
        expectedFrame.assets.map((asset) => `kataru-texture-bind-group-${asset}`),
      );

      const instanceBuffers = buffersByLabel(h.device, "kataru-instance-buffer");
      const instanceBuffer = instanceBuffers[instanceBuffers.length - 1]!;
      const calls = callsForBuffer(h.device.queue, instanceBuffer);
      const floats = readInstanceFloats(calls[calls.length - 1]!);
      for (let q = 0; q < expectedFrame.assets.length; q += 1) {
        expect(
          floats[q * 16 + INSTANCE_OFFSETS.opacity],
        ).toBeCloseTo(expectedFrame.opacities[q]!);
      }
    }
  });

  it("crossfade renderiza los quads esperados con Canvas2DBackend", async () => {
    const { ctx, backend } = createCanvas2DHarness();
    await backend.init();
    const bitmapA = new FakeBitmap(1600, 900);
    const bitmapB = new FakeBitmap(1600, 900);
    await backend.uploadTexture("a", bitmapA.asImageBitmap());
    await backend.uploadTexture("b", bitmapB.asImageBitmap());

    const controller = buildCrossfadeController();
    const expected = [
      { images: [bitmapA.asImageBitmap()], alphas: [1] },
      {
        images: [bitmapA.asImageBitmap(), bitmapB.asImageBitmap()],
        alphas: [0.5, 0.5],
      },
      { images: [bitmapB.asImageBitmap()], alphas: [1] },
    ];
    const steps = [0, 175, 175];
    let drawCursor = 0;

    for (let index = 0; index < steps.length; index += 1) {
      controller.step(steps[index]!);
      const frame = controller.buildFrame();
      const expectedFrame = expected[index]!;
      backend.render(frame);
      const newDraws = ctx.drawImages.slice(drawCursor);
      drawCursor = ctx.drawImages.length;
      expect(newDraws.map((draw) => draw.image)).toEqual(expectedFrame.images);
      expect(newDraws).toHaveLength(expectedFrame.alphas.length);
      for (let q = 0; q < expectedFrame.alphas.length; q += 1) {
        expect(newDraws[q]?.alpha).toBeCloseTo(expectedFrame.alphas[q]!);
      }
    }
    expect(ctx.clearRects).toHaveLength(3);
  });
});
