import { useEffect, useRef } from "react";
import type { SlidingAssetCache, StoryManifest } from "@kataru/core";
import {
  StageController,
  createRenderer,
  type IRenderBackend,
  type RendererBackendKind,
  type SpriteCommand,
  type StageSnapshot,
} from "@kataru/renderer";
import {
  decodeTextureSource,
  registerStageTarget,
  unregisterStageTarget,
  type StageCommandTarget,
} from "./stage-bridge";

export type StageBackendInfo = {
  readonly kind: RendererBackendKind;
  readonly fallbackReason: string | null;
};

export type StageApi = {
  resetStage: () => void;
  getSnapshot: () => StageSnapshot;
  restoreSnapshot: (snap: StageSnapshot) => void;
  redraw: () => void;
};

export type StageCanvasProps = {
  manifest: StoryManifest | null;
  assetCache: SlidingAssetCache | null;
  preferredBackend: "auto" | RendererBackendKind;
  onBackendReady?: (info: StageBackendInfo) => void;
  onStageReady?: (api: StageApi) => void;
};

const DEFAULT_STAGE_WIDTH = 1280;
const DEFAULT_STAGE_HEIGHT = 720;
const CLEAR_COLOR: readonly [number, number, number, number] = [
  0.02, 0.04, 0.09, 1,
];

function readViewportMetrics(container: HTMLElement): {
  width: number;
  height: number;
  dpr: number;
} {
  const rect = container.getBoundingClientRect();
  const clientWidth = container.clientWidth > 0 ? container.clientWidth : 0;
  const clientHeight = container.clientHeight > 0 ? container.clientHeight : 0;
  const rawWidth = rect.width > 0 ? rect.width : clientWidth;
  const rawHeight = rect.height > 0 ? rect.height : clientHeight;
  const width = Math.max(
    1,
    Math.round(rawWidth > 0 ? rawWidth : DEFAULT_STAGE_WIDTH),
  );
  const height = Math.max(
    1,
    Math.round(rawHeight > 0 ? rawHeight : DEFAULT_STAGE_HEIGHT),
  );
  const rawDpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
  const dpr =
    typeof rawDpr === "number" && Number.isFinite(rawDpr) && rawDpr > 0
      ? rawDpr
      : 1;
  return { width, height, dpr };
}

async function fetchAssetBlob(path: string): Promise<Blob> {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(
      `No se pudo cargar el asset "${path}" (HTTP ${response.status})`,
    );
  }
  return response.blob();
}

export function StageCanvas({
  manifest,
  assetCache,
  preferredBackend,
  onBackendReady,
  onStageReady,
}: StageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const manifestRef = useRef<StoryManifest | null>(manifest);
  const assetCacheRef = useRef<SlidingAssetCache | null>(assetCache);
  const onBackendReadyRef = useRef(onBackendReady);
  const onStageReadyRef = useRef(onStageReady);

  manifestRef.current = manifest;
  assetCacheRef.current = assetCache;
  onBackendReadyRef.current = onBackendReady;
  onStageReadyRef.current = onStageReady;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (canvas === null || container === null) {
      return;
    }

    let cancelled = false;
    let disposed = false;
    let renderer: IRenderBackend | null = null;
    let fallbackReason: string | null = null;
    let rafId: number | null = null;
    let lastTimestamp: number | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const initialMetrics = readViewportMetrics(container);
    const stage = new StageController({
      width: initialMetrics.width,
      height: initialMetrics.height,
      clearColor: CLEAR_COLOR,
    });

    let resolveReady: (value: IRenderBackend | null) => void = () => {};
    const readyPromise = new Promise<IRenderBackend | null>((resolve) => {
      resolveReady = resolve;
    });
    const pendingUploads = new Map<string, Promise<void>>();
    let commandChain: Promise<void> = Promise.resolve();

    const requestFrame = (): void => {
      if (cancelled || disposed) {
        return;
      }
      if (renderer === null) {
        return;
      }
      if (rafId !== null) {
        return;
      }
      if (typeof requestAnimationFrame !== "function") {
        return;
      }
      rafId = requestAnimationFrame(handleFrame);
    };

    function handleFrame(timestamp: number): void {
      rafId = null;
      if (cancelled || disposed) {
        return;
      }
      const backend = renderer;
      if (backend === null) {
        return;
      }
      const previous = lastTimestamp;
      lastTimestamp = timestamp;
      const rawDelta = previous === null ? 0 : timestamp - previous;
      const deltaMs = Math.min(Math.max(rawDelta, 0), 100);
      stage.step(deltaMs);
      backend.render(stage.buildFrame());
      if (stage.hasActiveTransitions()) {
        requestFrame();
      } else {
        lastTimestamp = null;
      }
    }

    const applyResize = (): void => {
      if (cancelled || disposed) {
        return;
      }
      const metrics = readViewportMetrics(container);
      if (renderer !== null) {
        renderer.resize(metrics.width, metrics.height, metrics.dpr);
      }
      stage.resize(metrics.width, metrics.height);
      requestFrame();
    };

    const ensureTexture = (assetId: string): Promise<void> => {
      if (cancelled || disposed) {
        return Promise.resolve();
      }
      if (renderer !== null && renderer.hasTexture(assetId)) {
        return Promise.resolve();
      }
      const existing = pendingUploads.get(assetId);
      if (existing !== undefined) {
        return existing;
      }

      const task = (async () => {
        const backend = await readyPromise;
        if (backend === null || cancelled || disposed) {
          return;
        }
        if (backend.hasTexture(assetId)) {
          return;
        }

        const manifestAsset = manifestRef.current?.assets[assetId];
        let fallbackPath = manifestAsset?.path ?? assetId;
        let blob: Blob | null = null;

        const cache = assetCacheRef.current;
        if (cache !== null) {
          try {
            const entry = await cache.getAsset(assetId);
            blob = entry.blob;
            if (typeof entry.path === "string" && entry.path.length > 0) {
              fallbackPath = entry.path;
            }
          } catch (error) {
            console.warn(
              `[Kataru] assetCache falló para "${assetId}"; se intenta fetch directo:`,
              error,
            );
          }
        }
        if (blob === null) {
          blob = await fetchAssetBlob(fallbackPath);
        }
        if (cancelled || disposed) {
          return;
        }

        const decoded = await decodeTextureSource(assetId, blob, fallbackPath);
        try {
          if (cancelled || disposed) {
            return;
          }
          if (backend.hasTexture(assetId)) {
            return;
          }
          const info = await backend.uploadTexture(assetId, decoded.source);
          if (cancelled || disposed) {
            backend.releaseTexture(assetId);
            return;
          }
          stage.setTextureSize(assetId, info.width, info.height);
        } finally {
          decoded.cleanup();
        }
      })();

      pendingUploads.set(assetId, task);
      const clearPending = (): void => {
        pendingUploads.delete(assetId);
      };
      task.then(clearPending, clearPending);
      return task;
    };

    const enqueueCommand = (task: () => Promise<void>): void => {
      commandChain = commandChain
        .then(task, task)
        .catch((error: unknown) => {
          console.error("[Kataru] Comando de escenario falló:", error);
        });
    };

    const target: StageCommandTarget = {
      setBackground(assetId, transition, durationMs) {
        enqueueCommand(async () => {
          await readyPromise;
          if (cancelled || disposed) {
            return;
          }
          if (assetId !== null) {
            await ensureTexture(assetId);
          }
          if (cancelled || disposed) {
            return;
          }
          stage.setBackground({ assetId, transition, durationMs });
          requestFrame();
        });
      },
      showSprite(cmd: SpriteCommand) {
        enqueueCommand(async () => {
          await readyPromise;
          if (cancelled || disposed) {
            return;
          }
          await ensureTexture(cmd.assetId);
          if (cancelled || disposed) {
            return;
          }
          stage.showSprite(cmd);
          requestFrame();
        });
      },
      hideSprite(id, transition, durationMs) {
        enqueueCommand(async () => {
          await readyPromise;
          if (cancelled || disposed) {
            return;
          }
          stage.hideSprite(id, transition, durationMs);
          requestFrame();
        });
      },
      clearSprites(transition, durationMs) {
        enqueueCommand(async () => {
          await readyPromise;
          if (cancelled || disposed) {
            return;
          }
          stage.clearSprites(transition, durationMs);
          requestFrame();
        });
      },
    };

    registerStageTarget(target);

    const api: StageApi = {
      resetStage: () => {
        stage.skipTransitions();
        stage.clearSprites();
        stage.setBackground({ assetId: null });
        requestFrame();
      },
      getSnapshot: () => stage.getSnapshot(),
      restoreSnapshot: (snap: StageSnapshot) => {
        stage.restoreSnapshot(snap);
        requestFrame();
      },
      redraw: () => {
        lastTimestamp = null;
        requestFrame();
      },
    };
    onStageReadyRef.current?.(api);

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        applyResize();
      });
      resizeObserver.observe(container);
    }

    const initialize = async (): Promise<void> => {
      try {
        const backend = await createRenderer({
          canvas,
          width: initialMetrics.width,
          height: initialMetrics.height,
          dpr: initialMetrics.dpr,
          preferredBackend,
          onFallback: (reason) => {
            fallbackReason =
              reason instanceof Error ? reason.message : String(reason);
          },
        });
        if (cancelled || disposed) {
          backend.dispose();
          resolveReady(null);
          return;
        }
        renderer = backend;
        resolveReady(backend);
        onBackendReadyRef.current?.({
          kind: backend.kind,
          fallbackReason,
        });
        applyResize();
        requestFrame();
      } catch (error) {
        console.error("[Kataru] No se pudo inicializar el renderer:", error);
        resolveReady(null);
      }
    };

    void initialize();

    return () => {
      cancelled = true;
      disposed = true;
      unregisterStageTarget(target);
      if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        rafId = null;
      }
      if (resizeObserver !== null) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (renderer !== null) {
        renderer.dispose();
        renderer = null;
      }
      resolveReady(null);
      pendingUploads.clear();
    };
  }, [preferredBackend]);

  return (
    <div className="stage-canvas-container" ref={containerRef} aria-hidden="true">
      <canvas ref={canvasRef} className="stage-canvas" aria-hidden="true" />
    </div>
  );
}
