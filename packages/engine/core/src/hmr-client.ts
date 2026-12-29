import type { SlidingAssetCache } from "./asset-cache";
import type { SceneManager } from "./scene-manager";
import type { StoryManifest } from "./types";
import type { VirtualSceneLoader } from "./virtual-memory";

// Tipos alineados 1:1 con packages/tools/vite-plugin-kataru/src/types.ts
// (KatDiagnostic, KataruUpdatePayload, KataruDiagnosticsPayload).
export type KataruHmrDiagnostic = {
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
  severity: string;
  snippet?: string;
  hint?: string;
};

export type KataruHmrUpdatePayload = {
  scenes: string[];
  manifestChanged: boolean;
  timestamp: number;
};

export type KataruHmrDiagnosticsPayload = {
  diagnostics: KataruHmrDiagnostic[];
  formatted: string[];
};

export type ViteHotLike = {
  on?: (event: string, callback: (payload: unknown) => void) => void;
  off?: (event: string, callback: (payload: unknown) => void) => void;
};

export type KataruHmrLogger = {
  error: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
};

export type KataruHmrClientOptions = {
  sceneManager: SceneManager;
  sceneLoader: VirtualSceneLoader;
  manifestUrl?: string;
  fetchFn?: typeof fetch;
  assetCache?: SlidingAssetCache;
  logger?: KataruHmrLogger;
  onUpdate?: (payload: KataruHmrUpdatePayload) => void;
  onDiagnostics?: (payload: KataruHmrDiagnosticsPayload) => void;
};

export type KataruHmrClient = {
  handleUpdate: (payload: KataruHmrUpdatePayload) => Promise<void>;
  handleDiagnostics: (payload: KataruHmrDiagnosticsPayload) => void;
  attach: (hot: ViteHotLike | undefined) => () => void;
  dispose: () => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function appendCacheBust(url: string, timestamp: number): string {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}t=${encodeURIComponent(String(timestamp))}`;
}

function isUpdatePayload(value: unknown): value is KataruHmrUpdatePayload {
  if (!isRecord(value)) {
    return false;
  }
  if (!Array.isArray(value.scenes) || !value.scenes.every((id) => typeof id === "string")) {
    return false;
  }
  if (typeof value.manifestChanged !== "boolean") {
    return false;
  }
  if (typeof value.timestamp !== "number" || !Number.isFinite(value.timestamp)) {
    return false;
  }
  return true;
}

function isDiagnostic(value: unknown): value is KataruHmrDiagnostic {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.file === "string" &&
    typeof value.line === "number" &&
    typeof value.column === "number" &&
    typeof value.code === "string" &&
    typeof value.message === "string" &&
    typeof value.severity === "string"
  );
}

function isDiagnosticsPayload(value: unknown): value is KataruHmrDiagnosticsPayload {
  if (!isRecord(value)) {
    return false;
  }
  return (
    Array.isArray(value.diagnostics) &&
    value.diagnostics.every(isDiagnostic) &&
    Array.isArray(value.formatted) &&
    value.formatted.every((line) => typeof line === "string")
  );
}

function isStoryManifest(value: unknown): value is StoryManifest {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.entrySceneId === "string" &&
    isRecord(value.defaultVariables) &&
    isRecord(value.characters) &&
    isRecord(value.assets) &&
    isRecord(value.graph)
  );
}

function formatDiagnosticFallback(diagnostic: KataruHmrDiagnostic): string {
  return `[${diagnostic.severity}] ${diagnostic.code} ${diagnostic.file}:${String(diagnostic.line)}:${String(diagnostic.column)} ${diagnostic.message}`;
}

function createDefaultLogger(): KataruHmrLogger {
  return {
    error: (...args: unknown[]) => {
      if (typeof console !== "undefined" && typeof console.error === "function") {
        console.error(...args);
      }
    },
  };
}

export function createKataruHmrClient(options: KataruHmrClientOptions): KataruHmrClient {
  const {
    sceneManager,
    sceneLoader,
    assetCache,
    onUpdate,
    onDiagnostics,
  } = options;
  const manifestUrl = options.manifestUrl ?? "./history/story-manifest.json";
  const fetchFn =
    options.fetchFn ??
    (typeof globalThis.fetch === "function"
      ? globalThis.fetch.bind(globalThis)
      : undefined);
  const logger = options.logger ?? createDefaultLogger();

  let queue: Promise<void> = Promise.resolve();
  const detachers = new Set<() => void>();

  async function processUpdate(payload: KataruHmrUpdatePayload): Promise<void> {
    if (payload.manifestChanged) {
      const url = appendCacheBust(manifestUrl, payload.timestamp);
      try {
        if (fetchFn === undefined) {
          throw new Error(
            "fetch no está disponible en este entorno para KataruHmrClient",
          );
        }
        const response = await fetchFn(url);
        if (!response.ok) {
          throw new Error(
            `No se pudo cargar el manifiesto (HTTP ${String(response.status)} ${response.statusText}) desde ${url}`,
          );
        }
        const text = await response.text();
        const parsed: unknown = JSON.parse(text);
        if (!isStoryManifest(parsed)) {
          throw new Error(`Manifiesto inválido en ${url}`);
        }
        sceneLoader.updateManifest(parsed);
        sceneManager.updateManifest(parsed);
        assetCache?.updateManifest(parsed);
      } catch (error) {
        logger.error(
          `[kataru] Error al recargar el manifiesto desde ${url}:`,
          error,
        );
      }
    }

    for (const sceneId of payload.scenes) {
      sceneLoader.invalidate(sceneId, true);
    }

    const current = sceneManager.getState();
    const currentSceneId = current.sceneId;
    if (currentSceneId !== null) {
      let reloaded = false;
      if (
        payload.scenes.includes(currentSceneId) ||
        payload.manifestChanged
      ) {
        reloaded = await sceneManager.reloadCurrentScene();
      }
      if (!reloaded) {
        try {
          sceneLoader.syncWindow(
            currentSceneId,
            sceneManager.getRollbackStack().map((snapshot) => snapshot.sceneId),
          );
        } catch (error) {
          logger.error(
            `[kataru] Error al sincronizar la ventana de escenas desde "${currentSceneId}":`,
            error,
          );
        }
      }
    }

    if (assetCache !== undefined) {
      const after = sceneManager.getState();
      const sceneId = after.sceneId;
      if (sceneId !== null) {
        const scene = sceneLoader.getCachedScene(sceneId);
        if (scene !== undefined) {
          assetCache.updateWindow({
            sceneId,
            scene,
            currentIp: after.ip,
            rollbackStack: sceneManager.getRollbackStack(),
            scenes: (id: string) => sceneLoader.getCachedScene(id),
          });
        }
      }
    }

    onUpdate?.(payload);
  }

  function handleUpdate(payload: KataruHmrUpdatePayload): Promise<void> {
    const task = queue.then(() => processUpdate(payload));
    queue = task.catch(() => {
      // Mantener la cola viva aunque una actualización falle.
    });
    return task.catch((error: unknown) => {
      logger.error("[kataru] Error al procesar la actualización HMR:", error);
    });
  }

  function handleDiagnostics(payload: KataruHmrDiagnosticsPayload): void {
    if (payload.diagnostics.length > 0) {
      if (payload.formatted.length > 0) {
        for (const line of payload.formatted) {
          logger.error(line);
        }
      } else {
        for (const diagnostic of payload.diagnostics) {
          logger.error(formatDiagnosticFallback(diagnostic));
        }
      }
    }
    onDiagnostics?.(payload);
  }

  function attach(hot: ViteHotLike | undefined): () => void {
    if (!hot) {
      return () => {
        // no-op
      };
    }

    let detached = false;

    const onUpdateEvent = (payload: unknown): void => {
      if (detached) {
        return;
      }
      if (!isUpdatePayload(payload)) {
        return;
      }
      void handleUpdate(payload);
    };

    const onDiagnosticsEvent = (payload: unknown): void => {
      if (detached) {
        return;
      }
      if (!isDiagnosticsPayload(payload)) {
        return;
      }
      handleDiagnostics(payload);
    };

    hot.on?.("kataru:update", onUpdateEvent);
    hot.on?.("kataru:diagnostics", onDiagnosticsEvent);

    const detach = (): void => {
      if (detached) {
        return;
      }
      detached = true;
      detachers.delete(detach);
      hot.off?.("kataru:update", onUpdateEvent);
      hot.off?.("kataru:diagnostics", onDiagnosticsEvent);
    };

    detachers.add(detach);
    return detach;
  }

  function dispose(): void {
    for (const detach of Array.from(detachers)) {
      detach();
    }
    detachers.clear();
  }

  return {
    handleUpdate,
    handleDiagnostics,
    attach,
    dispose,
  };
}
