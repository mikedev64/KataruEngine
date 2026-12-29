import { describe, expect, it, vi } from "vitest";
import introRaw from "../../../../tests/fixtures/basic/intro.katc?raw";
import {
  SlidingAssetCache,
  defaultExtractAssetIds,
  type SlidingAssetCacheOptions,
} from "./asset-cache";
import { SceneManager } from "./scene-manager";
import type { KataruProps } from "./scene-manager";
import type { RollbackSnapshot } from "./storage";
import type { KatcInstruction, KatcScene, StoryManifest } from "./types";
import { VirtualSceneLoader } from "./virtual-memory";

function makeResponse(
  payload: unknown,
  init: { ok?: boolean; status?: number; statusText?: string } = {},
): Response {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: init.statusText ?? "OK",
    text: async () => text,
    json: async () => {
      throw new Error("json() no debería usarse; el loader usa text() + JSON.parse");
    },
  } as unknown as Response;
}

function makeScene(sceneId: string, text = `Texto ${sceneId}`): KatcScene {
  return {
    sceneId,
    strings: ["lucia", text],
    instructions: [[1, 0, 1]],
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
}

const loaderManifest: StoryManifest = {
  entrySceneId: "intro",
  defaultVariables: {},
  characters: {},
  assets: {},
  graph: {
    intro: { url: "./history/intro.katc", nextScenes: ["creditos", "final"] },
    creditos: { url: "./history/creditos.katc", nextScenes: [] },
    final: { url: "./history/final.katc", nextScenes: [] },
    otra: { url: "./history/otra.katc", nextScenes: [] },
  },
};

function sceneIdFromUrl(url: string): string {
  const match = /history\/([^.?]+)\.katc/.exec(url);
  return match?.[1] ?? "intro";
}

describe("VirtualSceneLoader", () => {
  it("carga con fetch + text() + JSON.parse y cachea en O(1)", async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url);
      return makeResponse(makeScene(sceneIdFromUrl(url)));
    }) as unknown as typeof fetch;
    const loader = new VirtualSceneLoader({
      manifest: loaderManifest,
      fetchFn,
    });

    const first = await loader.loadScene("intro");
    expect(first.sceneId).toBe("intro");
    expect(first.strings[1]).toBe("Texto intro");
    expect(calls).toEqual(["./history/intro.katc"]);
    expect(loader.getCachedScene("intro")).toBe(first);
    expect(loader.getLoadedSceneIds()).toEqual(["intro"]);

    const second = await loader.loadScene("intro");
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
    expect(loader.inFlight.size).toBe(0);
  });

  it("baseUrl resuelve rutas relativas sin romper rutas absolutas ni http(s)://", async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      urls.push(url);
      const name = url.split("/").pop()?.replace(".katc", "") ?? "intro";
      return makeResponse(makeScene(name));
    }) as unknown as typeof fetch;
    const manifest: StoryManifest = {
      ...loaderManifest,
      graph: {
        ...loaderManifest.graph,
        cdn: { url: "https://cdn.example/x.katc", nextScenes: [] },
        abs: { url: "/static/x.katc", nextScenes: [] },
      },
    };
    const loader = new VirtualSceneLoader({
      manifest,
      fetchFn,
      baseUrl: "https://example.com/story",
    });

    await loader.loadScene("intro");
    await loader.loadScene("cdn");
    await loader.loadScene("abs");

    expect(urls).toEqual([
      "https://example.com/story/history/intro.katc",
      "https://cdn.example/x.katc",
      "/static/x.katc",
    ]);
  });

  it("deduplica peticiones concurrentes y devuelve la misma promesa", async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    const fetchFn = vi.fn(
      (_url: string) =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    ) as unknown as typeof fetch;
    const loader = new VirtualSceneLoader({
      manifest: loaderManifest,
      fetchFn,
    });

    const p1 = loader.loadScene("intro");
    const p2 = loader.loadScene("intro");
    expect(p1).toBe(p2);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(loader.inFlight.has("intro")).toBe(true);

    resolveFetch?.(makeResponse(makeScene("intro")));
    const [first, second] = await Promise.all([p1, p2]);
    expect(first).toBe(second);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(loader.inFlight.size).toBe(0);
  });

  it("syncWindow precarga nextScenes, mantiene keepSceneIds y evicta escenas lejanas", async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url);
      return makeResponse(makeScene(sceneIdFromUrl(url)));
    }) as unknown as typeof fetch;
    const loader = new VirtualSceneLoader({
      manifest: loaderManifest,
      fetchFn,
    });

    await loader.loadScene("intro");
    await loader.loadScene("otra");

    loader.syncWindow("intro");
    expect(loader.getCachedScene("otra")).toBeUndefined();
    expect(loader.virtualMemory.has("intro")).toBe(true);

    // Esperar la precarga silenciosa de creditos y final.
    await Promise.all(
      Array.from(loader.inFlight.values()).map((entry) => entry.promise),
    );
    expect(loader.getLoadedSceneIds().sort()).toEqual(
      ["creditos", "final", "intro"].sort(),
    );
    expect(calls.filter((u) => u.includes("creditos"))).toHaveLength(1);
    expect(calls.filter((u) => u.includes("final"))).toHaveLength(1);

    // Una segunda llamada no vuelve a descargar lo ya cacheado.
    loader.syncWindow("intro");
    await flushMicrotasks();
    expect(calls.filter((u) => u.includes("creditos"))).toHaveLength(1);

    await loader.loadScene("otra");
    loader.syncWindow("intro", ["otra"]);
    expect(loader.virtualMemory.has("otra")).toBe(true);
    expect(loader.virtualMemory.has("intro")).toBe(true);
  });

  it("invalidate borra caché, añade ?t= y evita que un fetch lento pise la versión nueva", async () => {
    const calls: string[] = [];
    let callNumber = 0;
    let resolveOld: ((response: Response) => void) | undefined;
    const fetchFn = vi.fn((url: string) => {
      calls.push(url);
      callNumber += 1;
      if (callNumber === 1) {
        return new Promise<Response>((resolve) => {
          resolveOld = resolve;
        });
      }
      return Promise.resolve(makeResponse(makeScene("intro", "versión nueva")));
    }) as unknown as typeof fetch;

    const loader = new VirtualSceneLoader({
      manifest: loaderManifest,
      fetchFn,
      cacheBust: () => "12345",
    });

    const oldPromise = loader.loadScene("intro");
    expect(calls[0]).toBe("./history/intro.katc");

    loader.invalidate("intro");
    expect(loader.getCachedScene("intro")).toBeUndefined();
    expect(loader.inFlight.has("intro")).toBe(false);

    const newScene = await loader.loadScene("intro");
    expect(newScene.strings[1]).toBe("versión nueva");
    expect(calls[1]).toBe("./history/intro.katc?t=12345");
    expect(loader.getCachedScene("intro")).toBe(newScene);

    // El fetch lento anterior resuelve ahora con datos viejos.
    resolveOld?.(makeResponse(makeScene("intro", "versión vieja")));
    const oldScene = await oldPromise;
    expect(oldScene.strings[1]).toBe("versión vieja");
    // No debe pisar la caché nueva.
    expect(loader.getCachedScene("intro")).toBe(newScene);
    expect(loader.getCachedScene("intro")?.strings[1]).toBe("versión nueva");

    // Sin cacheBust forzado no se añade ?t=.
    loader.invalidate("intro", false);
    await loader.loadScene("intro");
    expect(calls[2]).toBe("./history/intro.katc");
  });

  it("lanza errores claros ante escena inexistente, HTTP 404, JSON corrupto y forma inválida", async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes("intro")) {
        return makeResponse("esto no es json");
      }
      if (url.includes("creditos")) {
        return makeResponse(null, { ok: false, status: 404, statusText: "Not Found" });
      }
      return makeResponse({ sceneId: "final" });
    }) as unknown as typeof fetch;
    const loader = new VirtualSceneLoader({
      manifest: loaderManifest,
      fetchFn,
    });

    await expect(loader.loadScene("noExiste")).rejects.toThrow(ReferenceError);
    await expect(loader.loadScene("intro")).rejects.toThrow(/JSON/i);
    await expect(loader.loadScene("creditos")).rejects.toThrow(/404/);
    await expect(loader.loadScene("final")).rejects.toThrow(/formato \.katc/i);
  });

  it("clear vacía memoria y peticiones y getCachedScene devuelve undefined", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      makeResponse(makeScene(sceneIdFromUrl(url))),
    ) as unknown as typeof fetch;
    const loader = new VirtualSceneLoader({ manifest: loaderManifest, fetchFn });
    await loader.loadScene("intro");
    expect(loader.getCachedScene("intro")).toBeDefined();
    loader.clear();
    expect(loader.getCachedScene("intro")).toBeUndefined();
    expect(loader.getLoadedSceneIds()).toEqual([]);
    expect(loader.inFlight.size).toBe(0);
  });
});

const assetManifest: StoryManifest = {
  entrySceneId: "main",
  defaultVariables: { intro: { afinidad: 10 } },
  characters: {
    lucia: { name: "Lucía", props: { color: "#38bdf8", avatar: "asset_avatar" } },
  },
  assets: {
    asset_start: { type: "image", path: "assets/start.png" },
    asset_then: { type: "image", path: "assets/then.png" },
    asset_else: { type: "image", path: "assets/else.png" },
    asset_after: { type: "image", path: "assets/after.png" },
    asset_before: { type: "image", path: "assets/before.png" },
    asset_dead: { type: "image", path: "assets/dead.png" },
    asset_opt1: { type: "image", path: "assets/opt1.png" },
    asset_opt2: { type: "image", path: "assets/opt2.png" },
    asset_dest: { type: "image", path: "assets/dest.png" },
    asset_loop: { type: "image", path: "assets/loop.png" },
    asset_end: { type: "image", path: "assets/end.png" },
    asset_at_ip0: { type: "image", path: "assets/ip0.png" },
    asset_at_ip1: { type: "image", path: "assets/ip1.png" },
    asset_current: { type: "image", path: "assets/current.png" },
    asset_next: { type: "image", path: "assets/next.png" },
    asset_past: { type: "image", path: "assets/past.png" },
    asset_img1: { type: "image", path: "assets/img1.png" },
    asset_img2: { type: "image", path: "assets/img2.png" },
    asset_audio: { type: "audio", path: "assets/audio.mp3" },
    asset_slow: { type: "audio", path: "assets/slow.mp3" },
    asset_custom: { type: "image", path: "assets/custom.png" },
    asset_avatar: { type: "image", path: "assets/avatar.webp" },
    asset_other: { type: "image", path: "assets/other.webp" },
    asset_creditos: { type: "image", path: "assets/creditos.webp" },
  },
  graph: {
    main: { url: "./history/main.katc", nextScenes: [] },
    next_scene: { url: "./history/next_scene.katc", nextScenes: [] },
    past: { url: "./history/past.katc", nextScenes: [] },
  },
};

function createAssetFetchMock() {
  const calls: string[] = [];
  const fetchFn = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    return Promise.resolve({
      ok: true,
      status: 200,
      statusText: "OK",
      blob: async () => new Blob([`asset:${url}`]),
    } as unknown as Response);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

function createUrlMocks() {
  let counter = 0;
  const created: string[] = [];
  const revoked: string[] = [];
  const createObjectUrl = vi.fn((_blob: Blob) => {
    counter += 1;
    const url = `blob:mock/${counter}`;
    created.push(url);
    return url;
  });
  const revokeObjectUrl = vi.fn((url: string) => {
    revoked.push(url);
  });
  return { createObjectUrl, revokeObjectUrl, created, revoked };
}

describe("SlidingAssetCache: BFS de ventana sobre OpCodes 1-6", () => {
  it("JUMP_IF_FALSE precarga ambas ramas dentro de +stepsForward y corta por profundidad", () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_start", "asset_then", "asset_else", "asset_after"],
      instructions: [
        [2, 0, [["str", 1]]],
        [4, ["lit", true], 3],
        [2, 0, [["str", 2]]],
        [2, 0, [["str", 3]]],
        [2, 0, [["str", 4]]],
      ],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 2,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
    });

    const ids = cache.updateWindow({
      sceneId: "main",
      scene,
      currentIp: 0,
      rollbackStack: [],
    });

    expect(Array.from(ids).sort()).toEqual([
      "asset_else",
      "asset_start",
      "asset_then",
    ]);
    expect(ids.has("asset_after")).toBe(false);
    cache.dispose();
  });

  it("CHOICE sigue los targetIp de todas las opciones sin escanear código muerto tras el salto", () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_before", "asset_opt1", "asset_opt2", "asset_dead"],
      instructions: [
        [2, 0, [["str", 1]]],
        [5, [[0, null, 3], [0, null, 4]]],
        [2, 0, [["str", 4]]],
        [2, 0, [["str", 2]]],
        [2, 0, [["str", 3]]],
      ],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 2,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
    });

    const ids = cache.updateWindow({
      sceneId: "main",
      scene,
      currentIp: 1,
      rollbackStack: [],
    });

    expect(Array.from(ids).sort()).toEqual(["asset_opt1", "asset_opt2"]);
    expect(ids.has("asset_dead")).toBe(false);
    expect(ids.has("asset_before")).toBe(false);
    cache.dispose();
  });

  it("JUMP detiene el escaneo lineal y cruza a la escena destino si está en scenes", () => {
    const mainScene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_before", "next_scene", "asset_dead"],
      instructions: [
        [2, 0, [["str", 1]]],
        [3, 2],
        [2, 0, [["str", 3]]],
      ],
    };
    const nextScene: KatcScene = {
      sceneId: "next_scene",
      strings: ["noop", "asset_dest"],
      instructions: [[2, 0, [["str", 1]]]],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 2,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
    });

    const ids = cache.updateWindow({
      sceneId: "main",
      scene: mainScene,
      currentIp: 0,
      rollbackStack: [],
      scenes: new Map<string, KatcScene>([
        ["main", mainScene],
        ["next_scene", nextScene],
      ]),
    });

    expect(Array.from(ids).sort()).toEqual(["asset_before", "asset_dest"]);
    expect(ids.has("asset_dead")).toBe(false);
    cache.dispose();
  });

  it("Repeat con JUMP_IP hacia atrás no entra en bucle infinito", () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_loop", "asset_end"],
      instructions: [
        [4, ["lit", true], 3],
        [2, 0, [["str", 1]]],
        [6, 0],
        [2, 0, [["str", 2]]],
      ],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 10,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
    });

    const ids = cache.updateWindow({
      sceneId: "main",
      scene,
      currentIp: 0,
      rollbackStack: [],
    });

    expect(Array.from(ids).sort()).toEqual(["asset_end", "asset_loop"]);
    cache.dispose();
  });

  it("la ventana hacia atrás usa el rollbackStack real e incluye escenas pasadas de scenes", () => {
    const mainScene: KatcScene = {
      sceneId: "main",
      strings: [
        "noop",
        "asset_at_ip0",
        "asset_at_ip1",
        "asset_current",
        "asset_next",
      ],
      instructions: [
        [2, 0, [["str", 1]]],
        [2, 0, [["str", 2]]],
        [2, 0, [["str", 3]]],
        [2, 0, [["str", 4]]],
      ],
    };
    const pastScene: KatcScene = {
      sceneId: "past",
      strings: ["noop", "asset_past"],
      instructions: [[2, 0, [["str", 1]]]],
    };
    const rollbackStack: RollbackSnapshot[] = [
      { sceneId: "main", ip: 0, state: {}, backlogSeq: 0 },
      { sceneId: "past", ip: 0, state: {}, backlogSeq: 0 },
    ];
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsBack: 2,
      stepsForward: 1,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
    });

    const ids = cache.updateWindow({
      sceneId: "main",
      scene: mainScene,
      currentIp: 2,
      rollbackStack,
      scenes: new Map<string, KatcScene>([["past", pastScene]]),
    });

    expect(Array.from(ids).sort()).toEqual([
      "asset_at_ip0",
      "asset_current",
      "asset_next",
      "asset_past",
    ]);
    expect(ids.has("asset_at_ip1")).toBe(false);
    cache.dispose();
  });
});

describe("SlidingAssetCache: ciclo de vida, ObjectURL y bitmaps", () => {
  it("reutiliza Blob/ObjectURL en O(1) y revoca exactamente al salir de la ventana", async () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_img1", "asset_audio", "asset_img2"],
      instructions: [
        [2, 0, [["str", 1]]],
        [2, 0, [["str", 2]]],
        [2, 0, [["str", 3]]],
      ],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 1,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
    });

    const firstWindow = cache.updateWindow({
      sceneId: "main",
      scene,
      currentIp: 0,
      rollbackStack: [],
    });
    expect(Array.from(firstWindow).sort()).toEqual(["asset_audio", "asset_img1"]);

    const entryImg1 = await cache.getAsset("asset_img1");
    const entryAudio = await cache.getAsset("asset_audio");
    expect(fetch.calls).toHaveLength(2);
    expect(urls.createObjectUrl).toHaveBeenCalledTimes(2);
    expect(entryImg1.objectUrl).toBeDefined();
    expect(entryAudio.objectUrl).toBeDefined();

    // Segunda actualización con la misma ventana: reutiliza sin fetch ni ObjectURL nuevos.
    cache.updateWindow({ sceneId: "main", scene, currentIp: 0, rollbackStack: [] });
    const again = await cache.getAsset("asset_img1");
    expect(again).toBe(entryImg1);
    expect(fetch.calls).toHaveLength(2);
    expect(urls.createObjectUrl).toHaveBeenCalledTimes(2);

    // Avanzar a ip 2: sale de ventana img1 y audio.
    const secondWindow = cache.updateWindow({
      sceneId: "main",
      scene,
      currentIp: 2,
      rollbackStack: [],
    });
    expect(Array.from(secondWindow)).toEqual(["asset_img2"]);
    expect(urls.revokeObjectUrl).toHaveBeenCalledTimes(2);
    expect(urls.revokeObjectUrl).toHaveBeenCalledWith(entryImg1.objectUrl);
    expect(urls.revokeObjectUrl).toHaveBeenCalledWith(entryAudio.objectUrl);
    expect(cache.has("asset_img1")).toBe(false);
    expect(cache.has("asset_audio")).toBe(false);

    const entryImg2 = await cache.getAsset("asset_img2");
    expect(fetch.calls).toHaveLength(3);
    expect(cache.getActiveIds()).toEqual(["asset_img2"]);

    // releaseObjectUrl revoca y limpia la referencia sin esperar a la eviction.
    const urlImg2 = entryImg2.objectUrl;
    cache.releaseObjectUrl("asset_img2");
    expect(entryImg2.objectUrl).toBeUndefined();
    expect(urls.revokeObjectUrl).toHaveBeenCalledTimes(3);
    expect(urls.revokeObjectUrl).toHaveBeenLastCalledWith(urlImg2);

    cache.dispose();
    expect(cache.getActiveIds()).toEqual([]);
    expect(cache.getInFlightIds()).toEqual([]);
  });

  it("decodeImageBitmaps decodifica solo imágenes y cierra bitmaps al evictar y en dispose", async () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_img1", "asset_audio", "asset_img2"],
      instructions: [
        [2, 0, [["str", 1]]],
        [2, 0, [["str", 2]]],
        [2, 0, [["str", 3]]],
      ],
    };
    const bitmaps: Array<{ close: ReturnType<typeof vi.fn> }> = [];
    const createImageBitmapFn = vi.fn(async (_blob: Blob) => {
      const bitmap = { close: vi.fn(), width: 1, height: 1 };
      bitmaps.push(bitmap);
      return bitmap as unknown as ImageBitmap;
    });
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 1,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
      createImageBitmapFn,
      decodeImageBitmaps: true,
    });

    cache.updateWindow({ sceneId: "main", scene, currentIp: 0, rollbackStack: [] });
    const entryImg1 = await cache.getAsset("asset_img1");
    const entryAudio = await cache.getAsset("asset_audio");
    expect(createImageBitmapFn).toHaveBeenCalledTimes(1);
    expect(entryImg1.bitmap).toBeDefined();
    expect(entryAudio.bitmap).toBeUndefined();
    expect(bitmaps).toHaveLength(1);
    expect(bitmaps[0]!.close).not.toHaveBeenCalled();

    cache.updateWindow({ sceneId: "main", scene, currentIp: 2, rollbackStack: [] });
    expect(bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    const entryImg2 = await cache.getAsset("asset_img2");
    expect(createImageBitmapFn).toHaveBeenCalledTimes(2);
    expect(bitmaps).toHaveLength(2);
    expect(entryImg2.bitmap).toBeDefined();

    const urlImg2 = entryImg2.objectUrl;
    cache.dispose();
    expect(bitmaps[1]!.close).toHaveBeenCalledTimes(1);
    expect(urls.revokeObjectUrl).toHaveBeenLastCalledWith(urlImg2);
    expect(cache.getActiveIds()).toEqual([]);
  });

  it("createObjectUrlForImages: false no crea ObjectURL para imágenes, solo audio/video", async () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_img1", "asset_audio"],
      instructions: [
        [2, 0, [["str", 1]]],
        [2, 0, [["str", 2]]],
      ],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 1,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
      createObjectUrlForImages: false,
    });

    cache.updateWindow({ sceneId: "main", scene, currentIp: 0, rollbackStack: [] });
    const entryImg = await cache.getAsset("asset_img1");
    const entryAudio = await cache.getAsset("asset_audio");

    expect(entryImg.objectUrl).toBeUndefined();
    expect(entryAudio.objectUrl).toBeDefined();
    expect(urls.createObjectUrl).toHaveBeenCalledTimes(1);
    await expect(cache.getObjectUrl("asset_img1")).rejects.toThrow(Error);
    await expect(cache.getObjectUrl("asset_audio")).resolves.toBe(
      entryAudio.objectUrl,
    );
    cache.dispose();
  });
});

describe("SlidingAssetCache: AbortController y anti-fugas", () => {
  it("al avanzar fuera de ventana aborta el fetch pendiente y silencia el AbortError", async () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_slow", "asset_img1"],
      instructions: [
        [2, 0, [["str", 1]]],
        [2, 0, [["str", 2]]],
      ],
    };
    const signals = new Map<string, AbortSignal | null>();
    const abortedUrls: string[] = [];
    const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      signals.set(url, init?.signal ?? null);
      if (url.includes("slow")) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortedUrls.push(url);
            const error = new Error("abortado");
            error.name = "AbortError";
            reject(error);
          });
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        blob: async () => new Blob([`asset:${url}`]),
      } as unknown as Response);
    }) as unknown as typeof fetch;
    const urls = createUrlMocks();
    const onError = vi.fn();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 0,
      fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
      onError,
    });

    cache.updateWindow({ sceneId: "main", scene, currentIp: 0, rollbackStack: [] });
    expect(cache.getInFlightIds()).toContain("asset_slow");
    const slowSignal = signals.get("assets/slow.mp3");
    expect(slowSignal).toBeDefined();
    expect(slowSignal?.aborted).toBe(false);

    cache.updateWindow({ sceneId: "main", scene, currentIp: 1, rollbackStack: [] });
    expect(slowSignal?.aborted).toBe(true);
    expect(abortedUrls).toEqual(["assets/slow.mp3"]);
    expect(cache.getInFlightIds()).not.toContain("asset_slow");

    await flushMicrotasks();
    const entryImg = await cache.getAsset("asset_img1");
    expect(entryImg.id).toBe("asset_img1");
    expect(cache.has("asset_slow")).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    cache.dispose();
  });

  it("si un fetch resuelve justo tras abortar no entra en caché y libera objectUrl y bitmap", async () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_img1", "asset_audio"],
      instructions: [
        [2, 0, [["str", 1]]],
        [2, 0, [["str", 2]]],
      ],
    };
    const signals = new Map<string, AbortSignal | null>();
    const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      signals.set(url, init?.signal ?? null);
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        blob: async () => new Blob([`asset:${url}`]),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    let resolveBitmap: ((bitmap: ImageBitmap) => void) | undefined;
    const createImageBitmapFn = vi.fn((_blob: Blob) => {
      if (resolveBitmap === undefined) {
        return new Promise<ImageBitmap>((resolve) => {
          resolveBitmap = resolve;
        });
      }
      return Promise.resolve({
        close: vi.fn(),
        width: 1,
        height: 1,
      } as unknown as ImageBitmap);
    });
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 0,
      fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
      createImageBitmapFn,
      decodeImageBitmaps: true,
    });

    const pending = cache.getAsset("asset_img1");
    const outcome = pending.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    for (let i = 0; i < 40 && resolveBitmap === undefined; i += 1) {
      await Promise.resolve();
    }
    expect(resolveBitmap).toBeDefined();
    expect(urls.createObjectUrl).toHaveBeenCalledTimes(1);
    const createdUrl = urls.created[0];

    // Abortar img1 al salir de ventana.
    cache.updateWindow({ sceneId: "main", scene, currentIp: 1, rollbackStack: [] });
    expect(signals.get("assets/img1.png")?.aborted).toBe(true);

    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    resolveBitmap?.(fakeBitmap);
    const result = await outcome;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect((result.error as Error).name).toBe("AbortError");
    }
    expect(cache.has("asset_img1")).toBe(false);
    expect(cache.getActiveIds()).not.toContain("asset_img1");
    expect(urls.revokeObjectUrl).toHaveBeenCalledWith(createdUrl);
    expect(
      (fakeBitmap as unknown as { close: ReturnType<typeof vi.fn> }).close,
    ).toHaveBeenCalledTimes(1);
    cache.dispose();
  });
});

describe("SlidingAssetCache: extractores de assets", () => {
  it("defaultExtractAssetIds extrae de CALL (exprs anidadas) y SAY (props de personaje)", () => {
    const callStrings = ["fn", "asset_start", "asset_then", "asset_missing"];
    const callInstruction: KatcInstruction = [
      2,
      0,
      [
        ["bin", "&&", ["ext", 1], ["un", "!", ["str", 2]]],
        ["ext", 3],
      ],
    ];
    expect(
      defaultExtractAssetIds(callInstruction, callStrings, assetManifest),
    ).toEqual(["asset_start", "asset_then"]);

    const sayInstruction: KatcInstruction = [1, 0, 1];
    expect(
      defaultExtractAssetIds(sayInstruction, ["lucia", "Hola"], assetManifest),
    ).toEqual(["asset_avatar"]);

    const nestedManifest: StoryManifest = {
      ...assetManifest,
      characters: {
        lucia: {
          name: "Lucía",
          props: {
            avatar: "asset_avatar",
            extra: { deep: "asset_start" } as unknown as string,
          },
        },
      },
    };
    expect(
      defaultExtractAssetIds(sayInstruction, ["lucia", "Hola"], nestedManifest).sort(),
    ).toEqual(["asset_avatar", "asset_start"]);
  });

  it("extractAssetIds personalizado sustituye al extractor por defecto", () => {
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["noop", "asset_other"],
      instructions: [[2, 0, [["str", 1]]]],
    };
    const fetch = createAssetFetchMock();
    const urls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: assetManifest,
      stepsForward: 0,
      fetchFn: fetch.fetchFn,
      createObjectUrl: urls.createObjectUrl,
      revokeObjectUrl: urls.revokeObjectUrl,
      extractAssetIds: (instruction) =>
        instruction[0] === 2 ? ["asset_custom"] : [],
    });

    const ids = cache.updateWindow({
      sceneId: "main",
      scene,
      currentIp: 0,
      rollbackStack: [],
    });

    expect(Array.from(ids)).toEqual(["asset_custom"]);
    expect(ids.has("asset_other")).toBe(false);
    cache.dispose();
  });
});

describe("Integración SceneManager + VirtualSceneLoader + SlidingAssetCache", () => {
  it("recorre intro.katc, precarga creditos y actualiza la ventana al hacer rollback", async () => {
    const introScene = JSON.parse(introRaw) as KatcScene;
    const creditosScene: KatcScene = {
      sceneId: "creditos",
      strings: ["lucia", "Fin."],
      instructions: [[1, 0, 1]],
    };
    const integrationManifest: StoryManifest = {
      entrySceneId: "intro",
      defaultVariables: { intro: { afinidad: 10 } },
      characters: { lucia: { name: "Lucía", props: { color: "#38bdf8" } } },
      assets: {
        asset_creditos: { type: "image", path: "assets/creditos.webp" },
      },
      graph: {
        intro: { url: "./history/intro.katc", nextScenes: ["creditos"] },
        creditos: { url: "./history/creditos.katc", nextScenes: [] },
      },
    };

    const fetchCalls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      fetchCalls.push(url);
      if (url.includes("intro")) {
        return makeResponse(introRaw);
      }
      return makeResponse(creditosScene);
    }) as unknown as typeof fetch;
    const loader = new VirtualSceneLoader({
      manifest: integrationManifest,
      fetchFn,
    });

    const assetFetch = createAssetFetchMock();
    const assetUrls = createUrlMocks();
    const cache = new SlidingAssetCache({
      manifest: integrationManifest,
      stepsForward: 0,
      fetchFn: assetFetch.fetchFn,
      createObjectUrl: assetUrls.createObjectUrl,
      revokeObjectUrl: assetUrls.revokeObjectUrl,
      extractAssetIds: (instruction, strings, manifest) =>
        strings.includes("Fin.")
          ? ["asset_creditos"]
          : defaultExtractAssetIds(instruction, strings, manifest),
    });

    const manager = new SceneManager({
      manifest: integrationManifest,
      scenes: loader.asSceneLoader(),
      functions: {
        sumarPuntos: (props: KataruProps, ...args: unknown[]) => {
          const puntos = args[0] as number;
          const actual = props.scene.intro.afinidad.get() as number;
          props.scene.intro.afinidad.set(actual + puntos + 10);
        },
      },
    });
    const store = manager.getStore();

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    expect(fetchCalls).toEqual(["./history/intro.katc"]);

    // Precarga de creditos mediante syncWindow.
    loader.syncWindow("intro");
    await Promise.all(
      Array.from(loader.inFlight.values()).map((entry) => entry.promise),
    );
    expect(loader.getCachedScene("creditos")).toBeDefined();
    expect(fetchCalls.filter((u) => u.includes("creditos"))).toHaveLength(1);

    await manager.advance();
    expect(store.get("intro", "afinidad")).toBe(25);
    expect(manager.getStatus()).toBe("choice");

    await manager.selectChoice(1);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().sceneId).toBe("creditos");
    expect(fetchCalls.filter((u) => u.includes("creditos"))).toHaveLength(1);

    const sceneMap = new Map<string, KatcScene>([
      ["intro", introScene],
      ["creditos", creditosScene],
    ]);
    const creditosIds = cache.updateWindow({
      sceneId: "creditos",
      scene: creditosScene,
      currentIp: 0,
      rollbackStack: manager.getRollbackStack(),
      scenes: sceneMap,
    });
    expect(Array.from(creditosIds)).toEqual(["asset_creditos"]);
    const entryCred = await cache.getAsset("asset_creditos");
    expect(
      assetFetch.calls.filter((u) => u.includes("creditos")),
    ).toHaveLength(1);
    expect(entryCred.objectUrl).toBeDefined();

    // Rollback al Choice de intro: la ventana cambia y se revoca el asset de creditos.
    await expect(manager.rollback()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("choice");
    expect(manager.getState().sceneId).toBe("intro");
    const introIds = cache.updateWindow({
      sceneId: "intro",
      scene: introScene,
      currentIp: manager.getState().ip,
      rollbackStack: manager.getRollbackStack(),
      scenes: sceneMap,
    });
    expect(introIds.size).toBe(0);
    expect(assetUrls.revokeObjectUrl).toHaveBeenCalledWith(entryCred.objectUrl);
    expect(cache.has("asset_creditos")).toBe(false);

    // Completar recorrido hasta el final.
    await manager.selectChoice(1);
    expect(manager.getState().sceneId).toBe("creditos");
    expect(manager.getStatus()).toBe("dialogue");
    await manager.advance();
    expect(manager.getStatus()).toBe("ended");
    cache.dispose();
  });
});
