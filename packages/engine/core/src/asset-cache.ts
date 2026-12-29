import type { RollbackSnapshot } from "./storage";
import type {
  AssetEntry,
  KatcExpr,
  KatcInstruction,
  KatcScene,
  StoryManifest,
} from "./types";

export type CachedAssetEntry = {
  id: string;
  path: string;
  type: AssetEntry["type"];
  blob: Blob;
  objectUrl?: string;
  bitmap?: ImageBitmap;
};

export type AssetExtractor = (
  instruction: KatcInstruction,
  strings: readonly string[],
  manifest: StoryManifest,
) => string[];

export type SlidingAssetCacheOptions = {
  manifest: StoryManifest;
  stepsBack?: number;
  stepsForward?: number;
  fetchFn?: typeof fetch;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  createImageBitmapFn?: (blob: Blob) => Promise<ImageBitmap>;
  createObjectUrlForImages?: boolean;
  decodeImageBitmaps?: boolean;
  extractAssetIds?: AssetExtractor;
  onError?: (assetId: string, err: unknown) => void;
};

export type UpdateWindowParams = {
  sceneId: string;
  scene: KatcScene;
  currentIp: number;
  rollbackStack: readonly RollbackSnapshot[];
  scenes?: ReadonlyMap<string, KatcScene> | ((sceneId: string) => KatcScene | undefined);
};

type InFlightAsset = {
  controller: AbortController;
  promise: Promise<CachedAssetEntry>;
};

function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.name === "AbortError" || candidate.code === 20;
}

export function defaultExtractAssetIds(
  instruction: KatcInstruction,
  strings: readonly string[],
  manifest: StoryManifest,
): string[] {
  const found = new Set<string>();
  const assets = manifest.assets ?? {};

  const addIfAsset = (value: unknown): void => {
    if (
      typeof value === "string" &&
      Object.prototype.hasOwnProperty.call(assets, value)
    ) {
      found.add(value);
    }
  };

  const readStringAt = (idx: number): string | undefined => {
    if (!Number.isInteger(idx) || idx < 0 || idx >= strings.length) {
      return undefined;
    }
    return strings[idx];
  };

  const visitExpr = (expr: KatcExpr): void => {
    const tag = expr[0];
    if (tag === "str" || tag === "ext") {
      addIfAsset(readStringAt(expr[1]));
      return;
    }
    if (tag === "un") {
      visitExpr(expr[2]);
      return;
    }
    if (tag === "bin") {
      visitExpr(expr[2]);
      visitExpr(expr[3]);
    }
  };

  const visitValue = (value: unknown): void => {
    if (typeof value === "string") {
      addIfAsset(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visitValue(item);
      }
      return;
    }
    if (typeof value === "object" && value !== null) {
      for (const item of Object.values(value as Record<string, unknown>)) {
        visitValue(item);
      }
    }
  };

  const opcode = instruction[0];
  if (opcode === 1) {
    const charIdx = instruction[1];
    const charId = readStringAt(charIdx);
    if (charId !== undefined) {
      const character = manifest.characters?.[charId];
      if (character !== undefined) {
        visitValue(character.props);
      }
    }
    return Array.from(found);
  }

  if (opcode === 2) {
    const args = instruction[2];
    if (Array.isArray(args)) {
      for (const expr of args) {
        visitExpr(expr);
      }
    }
    return Array.from(found);
  }

  return [];
}

export class SlidingAssetCache {
  private manifest: StoryManifest;
  private readonly stepsBack: number;
  private readonly stepsForward: number;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly createObjectUrlFn: ((blob: Blob) => string) | undefined;
  private readonly revokeObjectUrlFn: ((url: string) => void) | undefined;
  private readonly createImageBitmapFn:
    | ((blob: Blob) => Promise<ImageBitmap>)
    | undefined;
  private readonly createObjectUrlForImages: boolean;
  private readonly decodeImageBitmaps: boolean;
  private readonly extractAssetIds: AssetExtractor | undefined;
  private readonly onError: ((assetId: string, err: unknown) => void) | undefined;

  private readonly activeCache = new Map<string, CachedAssetEntry>();
  private readonly inFlight = new Map<string, InFlightAsset>();

  constructor(options: SlidingAssetCacheOptions) {
    this.manifest = options.manifest;

    const stepsBack = options.stepsBack ?? 5;
    if (!Number.isInteger(stepsBack) || stepsBack < 0) {
      throw new RangeError(`stepsBack inválido: ${String(stepsBack)}`);
    }
    this.stepsBack = stepsBack;

    const stepsForward = options.stepsForward ?? 10;
    if (!Number.isInteger(stepsForward) || stepsForward < 0) {
      throw new RangeError(`stepsForward inválido: ${String(stepsForward)}`);
    }
    this.stepsForward = stepsForward;

    this.createObjectUrlForImages = options.createObjectUrlForImages ?? true;
    this.decodeImageBitmaps = options.decodeImageBitmaps ?? false;
    this.extractAssetIds = options.extractAssetIds;
    this.onError = options.onError;

    const urlApi = typeof globalThis !== "undefined" ? globalThis.URL : undefined;
    this.createObjectUrlFn =
      options.createObjectUrl ??
      (urlApi !== undefined && typeof urlApi.createObjectURL === "function"
        ? (blob: Blob) => urlApi.createObjectURL(blob)
        : undefined);
    this.revokeObjectUrlFn =
      options.revokeObjectUrl ??
      (urlApi !== undefined && typeof urlApi.revokeObjectURL === "function"
        ? (url: string) => urlApi.revokeObjectURL(url)
        : undefined);

    this.fetchFn =
      options.fetchFn ??
      (typeof globalThis.fetch === "function"
        ? globalThis.fetch.bind(globalThis)
        : undefined);
    this.createImageBitmapFn =
      options.createImageBitmapFn ??
      (typeof globalThis.createImageBitmap === "function"
        ? (blob: Blob) => globalThis.createImageBitmap(blob)
        : undefined);
  }

  updateManifest(manifest: StoryManifest): void {
    this.manifest = manifest;
  }

  updateWindow(params: UpdateWindowParams): Set<string> {
    const requiredIds = this.collectWindowAssetIds(params);

    for (const assetId of Array.from(this.inFlight.keys())) {
      if (!requiredIds.has(assetId)) {
        const flight = this.inFlight.get(assetId);
        if (flight !== undefined) {
          flight.controller.abort();
          this.inFlight.delete(assetId);
        }
      }
    }

    for (const [assetId, entry] of Array.from(this.activeCache.entries())) {
      if (!requiredIds.has(assetId)) {
        this.evictEntry(assetId, entry);
      }
    }

    for (const assetId of requiredIds) {
      if (!this.activeCache.has(assetId) && !this.inFlight.has(assetId)) {
        const promise = this.getAsset(assetId);
        void promise.catch((error: unknown) => {
          if (isAbortError(error)) {
            return;
          }
          this.onError?.(assetId, error);
        });
      }
    }

    return new Set(requiredIds);
  }

  getAsset(assetId: string): Promise<CachedAssetEntry> {
    const asset = this.manifest.assets?.[assetId];
    if (asset === undefined) {
      return Promise.reject(
        new ReferenceError(
          `El asset "${assetId}" no existe en manifest.assets`,
        ),
      );
    }

    const cached = this.activeCache.get(assetId);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }

    const existing = this.inFlight.get(assetId);
    if (existing !== undefined) {
      return existing.promise;
    }

    return this.startFetch(assetId, asset);
  }

  async getObjectUrl(assetId: string): Promise<string> {
    const entry = await this.getAsset(assetId);
    if (entry.objectUrl !== undefined) {
      return entry.objectUrl;
    }
    throw new Error(
      `El asset "${assetId}" no tiene ObjectURL (createObjectUrlForImages está desactivado o no se pudo crear)`,
    );
  }

  has(assetId: string): boolean {
    return this.activeCache.has(assetId);
  }

  getActiveIds(): string[] {
    return Array.from(this.activeCache.keys());
  }

  getInFlightIds(): string[] {
    return Array.from(this.inFlight.keys());
  }

  releaseObjectUrl(assetId: string): void {
    const entry = this.activeCache.get(assetId);
    if (entry === undefined) {
      return;
    }
    if (entry.objectUrl !== undefined) {
      const url = entry.objectUrl;
      entry.objectUrl = undefined;
      this.safeRevoke(url);
    }
  }

  dispose(): void {
    for (const flight of Array.from(this.inFlight.values())) {
      flight.controller.abort();
    }
    this.inFlight.clear();

    for (const [assetId, entry] of Array.from(this.activeCache.entries())) {
      if (entry.objectUrl !== undefined) {
        this.safeRevoke(entry.objectUrl);
      }
      if (entry.bitmap !== undefined) {
        this.safeCloseBitmap(entry.bitmap);
      }
      this.activeCache.delete(assetId);
    }
  }

  private collectWindowAssetIds(params: UpdateWindowParams): Set<string> {
    const required = new Set<string>();

    const addFromInstruction = (instruction: KatcInstruction, strings: readonly string[]): void => {
      const extractor = this.extractAssetIds ?? defaultExtractAssetIds;
      const rawIds = extractor(instruction, strings, this.manifest);
      const assets = this.manifest.assets ?? {};
      for (const assetId of rawIds) {
        if (
          typeof assetId === "string" &&
          Object.prototype.hasOwnProperty.call(assets, assetId)
        ) {
          required.add(assetId);
        }
      }
    };

    const resolveScene = (sceneId: string): KatcScene | undefined => {
      if (sceneId === params.sceneId) {
        return params.scene;
      }
      const scenes = params.scenes;
      if (scenes === undefined) {
        return undefined;
      }
      if (typeof scenes === "function") {
        return scenes(sceneId);
      }
      return scenes.get(sceneId);
    };

    // Ventana hacia atrás: últimas stepsBack entradas reales del rollbackStack.
    if (this.stepsBack > 0 && params.rollbackStack.length > 0) {
      const backCount = Math.min(this.stepsBack, params.rollbackStack.length);
      const backSnapshots = params.rollbackStack.slice(
        params.rollbackStack.length - backCount,
      );
      for (const snapshot of backSnapshots) {
        const scene = resolveScene(snapshot.sceneId);
        if (scene === undefined) {
          continue;
        }
        const instruction = scene.instructions[snapshot.ip];
        if (instruction !== undefined) {
          addFromInstruction(instruction, scene.strings);
        }
      }
    }

    // Ventana hacia adelante: BFS sobre OpCodes 1-6 hasta stepsForward.
    type QueueItem = { sceneId: string; ip: number; depth: number };
    const queue: QueueItem[] = [
      { sceneId: params.sceneId, ip: params.currentIp, depth: 0 },
    ];
    const visited = new Set<string>();
    let head = 0;

    while (head < queue.length) {
      const item = queue[head];
      head += 1;
      if (item === undefined || item.depth > this.stepsForward) {
        continue;
      }
      const key = `${item.sceneId}:${String(item.ip)}`;
      if (visited.has(key)) {
        continue;
      }
      visited.add(key);

      const scene = resolveScene(item.sceneId);
      if (scene === undefined) {
        continue;
      }
      if (item.ip < 0 || item.ip >= scene.instructions.length) {
        continue;
      }
      const instruction = scene.instructions[item.ip];
      if (instruction === undefined) {
        continue;
      }

      addFromInstruction(instruction, scene.strings);

      if (item.depth >= this.stepsForward) {
        continue;
      }
      const nextDepth = item.depth + 1;
      const enqueue = (sceneId: string, ip: number): void => {
        queue.push({ sceneId, ip, depth: nextDepth });
      };

      const opcode = instruction[0];
      if (opcode === 1 || opcode === 2) {
        enqueue(item.sceneId, item.ip + 1);
      } else if (opcode === 3) {
        const targetSceneId = scene.strings[instruction[1]];
        if (targetSceneId !== undefined && resolveScene(targetSceneId) !== undefined) {
          enqueue(targetSceneId, 0);
        }
      } else if (opcode === 4) {
        enqueue(item.sceneId, item.ip + 1);
        enqueue(item.sceneId, instruction[2]);
      } else if (opcode === 5) {
        const options = instruction[1];
        if (Array.isArray(options)) {
          for (const option of options) {
            enqueue(item.sceneId, option[2]);
          }
        }
      } else if (opcode === 6) {
        enqueue(item.sceneId, instruction[1]);
      }
    }

    return required;
  }

  private startFetch(assetId: string, asset: AssetEntry): Promise<CachedAssetEntry> {
    const controller = new AbortController();
    const record: InFlightAsset = {
      controller,
      promise: Promise.resolve() as unknown as Promise<CachedAssetEntry>,
    };
    this.inFlight.set(assetId, record);
    const promise = this.fetchAsset(assetId, asset, controller);
    record.promise = promise;
    return promise;
  }

  private async fetchAsset(
    assetId: string,
    asset: AssetEntry,
    controller: AbortController,
  ): Promise<CachedAssetEntry> {
    const isActive = (): boolean =>
      !controller.signal.aborted &&
      this.inFlight.get(assetId)?.controller === controller;

    const ensureActive = (): void => {
      if (!isActive()) {
        throw this.makeAbortError(assetId);
      }
    };

    let objectUrl: string | undefined;
    let bitmap: ImageBitmap | undefined;
    let stored = false;

    try {
      const fetchFn = this.fetchFn;
      if (fetchFn === undefined) {
        throw new Error(
          "fetch no está disponible en este entorno para SlidingAssetCache",
        );
      }

      const response = await fetchFn(asset.path, { signal: controller.signal });
      ensureActive();
      if (!response.ok) {
        throw new Error(
          `No se pudo cargar el asset "${assetId}" (HTTP ${String(response.status)} ${response.statusText}) desde ${asset.path}`,
        );
      }

      const blob = await response.blob();
      ensureActive();

      const wantsObjectUrl =
        asset.type !== "image" || this.createObjectUrlForImages;
      if (wantsObjectUrl) {
        if (this.createObjectUrlFn === undefined) {
          throw new Error(
            "URL.createObjectURL no está disponible para crear ObjectURL del asset",
          );
        }
        objectUrl = this.createObjectUrlFn(blob);
      }

      if (
        asset.type === "image" &&
        this.decodeImageBitmaps &&
        this.createImageBitmapFn !== undefined
      ) {
        bitmap = await this.createImageBitmapFn(blob);
        ensureActive();
      } else {
        ensureActive();
      }
      ensureActive();

      const entry: CachedAssetEntry = {
        id: assetId,
        path: asset.path,
        type: asset.type,
        blob,
        objectUrl,
        bitmap,
      };
      this.activeCache.set(assetId, entry);
      stored = true;
      return entry;
    } catch (error) {
      if (isActive()) {
        throw error;
      }
      throw this.makeAbortError(assetId);
    } finally {
      if (!stored) {
        if (objectUrl !== undefined) {
          this.safeRevoke(objectUrl);
          objectUrl = undefined;
        }
        if (bitmap !== undefined) {
          this.safeCloseBitmap(bitmap);
          bitmap = undefined;
        }
      }
      const current = this.inFlight.get(assetId);
      if (current !== undefined && current.controller === controller) {
        this.inFlight.delete(assetId);
      }
    }
  }

  private evictEntry(assetId: string, entry: CachedAssetEntry): void {
    if (entry.objectUrl !== undefined) {
      this.safeRevoke(entry.objectUrl);
    }
    if (entry.bitmap !== undefined) {
      this.safeCloseBitmap(entry.bitmap);
    }
    this.activeCache.delete(assetId);
  }

  private safeRevoke(url: string): void {
    if (this.revokeObjectUrlFn === undefined) {
      return;
    }
    try {
      this.revokeObjectUrlFn(url);
    } catch {
      // Ignorar errores de revocación para no romper la eviction.
    }
  }

  private safeCloseBitmap(bitmap: ImageBitmap): void {
    try {
      bitmap.close();
    } catch {
      // Ignorar errores al cerrar el bitmap.
    }
  }

  private makeAbortError(assetId: string): Error {
    const error = new Error(`Carga del asset "${assetId}" cancelada`);
    error.name = "AbortError";
    return error;
  }
}
