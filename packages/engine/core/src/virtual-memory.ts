import type { SceneLoader } from "./scene-manager";
import type { KatcScene, StoryManifest } from "./types";

export type VirtualSceneLoaderOptions = {
  manifest: StoryManifest;
  fetchFn?: typeof fetch;
  baseUrl?: string;
  cacheBust?: () => string | number;
};

type InFlightScene = {
  promise: Promise<KatcScene>;
  version: number;
};

function isAbsoluteUrl(path: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) || path.startsWith("/");
}

function resolveRelativeUrl(baseUrl: string, path: string): string {
  if (isAbsoluteUrl(path)) {
    return path;
  }
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}${path.replace(/^\.\//, "")}`;
}

function appendCacheBust(url: string, token: string | number): string {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}t=${encodeURIComponent(String(token))}`;
}

function isValidScene(value: unknown): value is KatcScene {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as {
    sceneId?: unknown;
    strings?: unknown;
    instructions?: unknown;
  };
  return (
    typeof candidate.sceneId === "string" &&
    Array.isArray(candidate.strings) &&
    Array.isArray(candidate.instructions)
  );
}

export class VirtualSceneLoader {
  readonly virtualMemory = new Map<string, KatcScene>();
  readonly inFlight = new Map<string, InFlightScene>();

  private manifest: StoryManifest;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly baseUrl: string | undefined;
  private readonly cacheBust: (() => string | number) | undefined;
  private readonly sceneVersions = new Map<string, number>();
  private readonly pendingBust = new Set<string>();

  constructor(options: VirtualSceneLoaderOptions) {
    this.manifest = options.manifest;
    this.baseUrl = options.baseUrl;
    this.cacheBust = options.cacheBust;
    this.fetchFn =
      options.fetchFn ??
      (typeof globalThis.fetch === "function"
        ? globalThis.fetch.bind(globalThis)
        : undefined);
  }

  loadScene(sceneId: string): Promise<KatcScene> {
    const graphEntry = this.manifest.graph?.[sceneId];
    if (graphEntry === undefined) {
      return Promise.reject(
        new ReferenceError(
          `La escena "${sceneId}" no existe en manifest.graph`,
        ),
      );
    }

    const cached = this.virtualMemory.get(sceneId);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }

    const version = this.sceneVersions.get(sceneId) ?? 0;
    const existing = this.inFlight.get(sceneId);
    if (existing !== undefined && existing.version === version) {
      return existing.promise;
    }

    const promise = this.fetchScene(sceneId, graphEntry.url, version);
    this.inFlight.set(sceneId, { promise, version });

    const clearIfSame = (): void => {
      const current = this.inFlight.get(sceneId);
      if (current !== undefined && current.promise === promise) {
        this.inFlight.delete(sceneId);
      }
    };
    promise.then(
      () => clearIfSame(),
      () => clearIfSame(),
    );

    return promise;
  }

  updateManifest(manifest: StoryManifest): void {
    this.manifest = manifest;
  }

  asSceneLoader(): SceneLoader {
    return (sceneId: string) => this.loadScene(sceneId);
  }

  syncWindow(currentSceneId: string, keepSceneIds?: Iterable<string>): void {
    const graphEntry = this.manifest.graph?.[currentSceneId];
    if (graphEntry === undefined) {
      throw new ReferenceError(
        `La escena "${currentSceneId}" no existe en manifest.graph`,
      );
    }

    const nextScenes = graphEntry.nextScenes ?? [];
    const keep = new Set<string>([currentSceneId, ...nextScenes]);
    if (keepSceneIds !== undefined) {
      for (const sceneId of keepSceneIds) {
        keep.add(sceneId);
      }
    }

    for (const sceneId of Array.from(this.virtualMemory.keys())) {
      if (!keep.has(sceneId)) {
        this.virtualMemory.delete(sceneId);
      }
    }

    for (const nextSceneId of nextScenes) {
      if (!this.virtualMemory.has(nextSceneId)) {
        this.loadScene(nextSceneId).catch(() => {
          // La precarga silenciosa no debe producir rechazos no capturados.
        });
      }
    }
  }

  invalidate(sceneId: string, forceCacheBust = true): void {
    const nextVersion = (this.sceneVersions.get(sceneId) ?? 0) + 1;
    this.sceneVersions.set(sceneId, nextVersion);
    this.virtualMemory.delete(sceneId);
    this.inFlight.delete(sceneId);
    if (forceCacheBust) {
      this.pendingBust.add(sceneId);
    } else {
      this.pendingBust.delete(sceneId);
    }
  }

  getCachedScene(sceneId: string): KatcScene | undefined {
    return this.virtualMemory.get(sceneId);
  }

  getLoadedSceneIds(): string[] {
    return Array.from(this.virtualMemory.keys());
  }

  clear(): void {
    for (const sceneId of new Set<string>([
      ...this.virtualMemory.keys(),
      ...this.inFlight.keys(),
    ])) {
      const nextVersion = (this.sceneVersions.get(sceneId) ?? 0) + 1;
      this.sceneVersions.set(sceneId, nextVersion);
    }
    this.virtualMemory.clear();
    this.inFlight.clear();
    this.pendingBust.clear();
  }

  private buildUrl(path: string, bust: boolean): string {
    let url = path;
    if (this.baseUrl !== undefined && this.baseUrl.length > 0) {
      url = resolveRelativeUrl(this.baseUrl, path);
    }
    if (bust) {
      const token = this.cacheBust !== undefined ? this.cacheBust() : Date.now();
      url = appendCacheBust(url, token);
    }
    return url;
  }

  private async fetchScene(
    sceneId: string,
    path: string,
    version: number,
  ): Promise<KatcScene> {
    const fetchFn = this.fetchFn;
    if (fetchFn === undefined) {
      throw new Error(
        "fetch no está disponible en este entorno para VirtualSceneLoader",
      );
    }

    const shouldBust = this.pendingBust.has(sceneId);
    const url = this.buildUrl(path, shouldBust);
    if (shouldBust) {
      this.pendingBust.delete(sceneId);
    }

    const response = await fetchFn(url);
    if (!response.ok) {
      throw new Error(
        `No se pudo cargar la escena "${sceneId}" (HTTP ${String(response.status)} ${response.statusText}) desde ${url}`,
      );
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch (error) {
      throw new Error(
        `JSON corrupto al cargar la escena "${sceneId}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (!isValidScene(parsed)) {
      throw new Error(
        `La escena "${sceneId}" tiene un formato .katc inválido`,
      );
    }

    if ((this.sceneVersions.get(sceneId) ?? 0) === version) {
      this.virtualMemory.set(sceneId, parsed);
    }
    return parsed;
  }
}
