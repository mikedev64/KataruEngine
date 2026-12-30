import { Canvas2DBackend } from "./canvas2d-backend";
import type { Canvas2DBackendOptions } from "./canvas2d-backend";
import type {
  IRenderBackend,
  RenderBackendOptions,
  RendererBackendKind,
} from "./types";
import { WebGPUBackend } from "./webgpu-backend";
import type { CreateImageBitmapFn, GPUProviderLike } from "./webgpu-types";

export type CreateRendererOptions = RenderBackendOptions & {
  preferredBackend?: "auto" | RendererBackendKind;
  gpu?: GPUProviderLike | null;
  createImageBitmapFn?: CreateImageBitmapFn;
  createScratchCanvas?: Canvas2DBackendOptions["createScratchCanvas"];
  onFallback?: (reason: unknown) => void;
};

export async function createRenderer(
  options: CreateRendererOptions,
): Promise<IRenderBackend> {
  const preferred = options.preferredBackend ?? "auto";

  if (preferred === "canvas2d") {
    const backend = new Canvas2DBackend({
      canvas: options.canvas,
      width: options.width,
      height: options.height,
      dpr: options.dpr,
      clearColor: options.clearColor,
      createImageBitmapFn: options.createImageBitmapFn,
      createScratchCanvas: options.createScratchCanvas,
    });
    await backend.init();
    return backend;
  }

  if (preferred === "webgpu") {
    const backend = new WebGPUBackend({
      canvas: options.canvas,
      width: options.width,
      height: options.height,
      dpr: options.dpr,
      clearColor: options.clearColor,
      gpu: options.gpu,
      createImageBitmapFn: options.createImageBitmapFn,
    });
    try {
      await backend.init();
    } catch (error) {
      backend.dispose();
      throw error;
    }
    return backend;
  }

  const webgpu = new WebGPUBackend({
    canvas: options.canvas,
    width: options.width,
    height: options.height,
    dpr: options.dpr,
    clearColor: options.clearColor,
    gpu: options.gpu,
    createImageBitmapFn: options.createImageBitmapFn,
  });

  try {
    await webgpu.init();
    return webgpu;
  } catch (error) {
    webgpu.dispose();
    options.onFallback?.(error);
  }

  const fallback = new Canvas2DBackend({
    canvas: options.canvas,
    width: options.width,
    height: options.height,
    dpr: options.dpr,
    clearColor: options.clearColor,
    createImageBitmapFn: options.createImageBitmapFn,
    createScratchCanvas: options.createScratchCanvas,
  });
  await fallback.init();
  return fallback;
}
