import { describe, expect, it, vi } from "vitest";
import introRaw from "../../../../tests/fixtures/basic/intro.katc?raw";
import { SlidingAssetCache } from "./asset-cache";
import {
  appendCacheBust,
  createKataruHmrClient,
  type KataruHmrDiagnosticsPayload,
  type KataruHmrLogger,
  type KataruHmrUpdatePayload,
  type ViteHotLike,
} from "./hmr-client";
import { SceneManager } from "./scene-manager";
import { KataruStore } from "./store";
import type { KatcScene, KataruPrimitive, StoryManifest } from "./types";
import { createWidgetUI, isUIFrame, type UIPayload } from "./ui-bridge";
import { VirtualSceneLoader } from "./virtual-memory";

function cloneScene(scene: KatcScene): KatcScene {
  return JSON.parse(JSON.stringify(scene)) as KatcScene;
}

const introScene = JSON.parse(introRaw) as KatcScene;

const creditosScene: KatcScene = {
  sceneId: "creditos",
  strings: ["lucia", "Fin."],
  instructions: [[1, 0, 1]],
};

function makeManifest(overrides: Partial<StoryManifest> = {}): StoryManifest {
  return {
    entrySceneId: "intro",
    defaultVariables: { intro: { afinidad: 10 } },
    characters: { lucia: { name: "Lucía", props: { color: "#38bdf8" } } },
    assets: {},
    graph: {
      intro: { url: "./history/intro.katc", nextScenes: ["creditos"] },
      creditos: { url: "./history/creditos.katc", nextScenes: [] },
    },
    ...overrides,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("Tiempo agotado esperando condición");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function makeResponse(payload: unknown): Response {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    text: async () => text,
    blob: async () => new Blob([text]),
    json: async () => {
      throw new Error("json() no debería usarse; se espera text() + JSON.parse");
    },
  } as unknown as Response;
}

function makeErrorResponse(status = 500, statusText = "Error"): Response {
  return {
    ok: false,
    status,
    statusText,
    text: async () => "",
    blob: async () => new Blob([]),
    json: async () => {
      throw new Error("json() no debería usarse");
    },
  } as unknown as Response;
}

function dialogueText(payload: UIPayload | null): string {
  if (payload === null) {
    return "";
  }
  return isUIFrame(payload) && payload.kind === "DIALOGUE" ? payload.text : "";
}

function dialogueSpeaker(payload: UIPayload | null): string {
  if (payload === null) {
    return "";
  }
  return isUIFrame(payload) && payload.kind === "DIALOGUE" ? payload.speakerName : "";
}

describe("KataruStore.mergeDefaultVariables", () => {
  it("conserva variables vivas, añade nuevas, reinicia cambios de tipo y retira eliminadas", () => {
    const store = new KataruStore({
      intro: { afinidad: 10, nombre: "A", activo: true },
    });
    store.set("intro", "afinidad", 30);
    store.set("intro", "activo", false);
    const proxy = store.createSceneProxy();
    const oldWrapper = proxy.intro.afinidad;
    const events: string[] = [];
    store.subscribe((event) => events.push(event.kind));

    store.mergeDefaultVariables({
      intro: { afinidad: 10, nombre: "B", activo: false, nueva: 7 },
      otra: { x: 1 },
    });

    expect(store.get("intro", "afinidad")).toBe(30);
    expect(store.get("intro", "nombre")).toBe("A");
    expect(store.get("intro", "activo")).toBe(false);
    expect(store.get("intro", "nueva")).toBe(7);
    expect(store.get("otra", "x")).toBe(1);
    expect(proxy.intro.afinidad).toBe(oldWrapper);
    expect(proxy.intro.nueva.get()).toBe(7);
    expect(proxy.otra.x.get()).toBe(1);

    // afinidad (30 vs 10) y nombre ("A" vs "B") quedan sucias; activo y nueva no.
    expect(Array.from(store.getDirtyKeys()).sort()).toEqual([
      "intro.afinidad",
      "intro.nombre",
    ]);
    expect(events).toEqual(["reset"]);

    proxy.intro.nueva.set(9);
    expect(store.get("intro", "nueva")).toBe(9);
    expect(store.getDirtyKeys().has("intro.nueva")).toBe(true);
  });

  it("reinicia solo las variables que cambian de tipo y actualiza expectedTypes", () => {
    const store = new KataruStore({ intro: { afinidad: 10, mezcla: 1 } });
    store.set("intro", "afinidad", 50);
    store.set("intro", "mezcla", 2);
    const events: string[] = [];
    store.subscribe((event) => events.push(event.kind));

    store.mergeDefaultVariables({ intro: { afinidad: "alta", mezcla: 3 } });

    expect(store.get("intro", "afinidad")).toBe("alta");
    expect(store.get("intro", "mezcla")).toBe(2);
    expect(store.getDirtyKeys().has("intro.afinidad")).toBe(false);
    expect(store.getDirtyKeys().has("intro.mezcla")).toBe(true);
    expect(events).toEqual(["reset"]);
    expect(() => store.set("intro", "afinidad", 1)).toThrow(TypeError);
    expect(() => store.set("intro", "mezcla", "x")).toThrow(TypeError);
    store.set("intro", "afinidad", "baja");
    expect(store.get("intro", "afinidad")).toBe("baja");
  });

  it("recalcula dirtyKeys cuando cambia el default de una variable del mismo tipo", () => {
    const store = new KataruStore({ intro: { afinidad: 10 } });
    store.set("intro", "afinidad", 12);
    expect(store.getDirtyKeys().has("intro.afinidad")).toBe(true);
    const events: string[] = [];
    store.subscribe((event) => events.push(event.kind));

    store.mergeDefaultVariables({ intro: { afinidad: 12 } });
    expect(store.get("intro", "afinidad")).toBe(12);
    expect(store.getDirtyKeys().has("intro.afinidad")).toBe(false);
    expect(events).toEqual(["reset"]);

    // Sin cambios reales no se emite evento.
    store.mergeDefaultVariables({ intro: { afinidad: 12 } });
    expect(events).toEqual(["reset"]);
  });

  it("retira variables y escenas eliminadas sin recrear el proxy", () => {
    const store = new KataruStore({ intro: { a: 1, b: 2 }, extra: { z: true } });
    const proxy = store.createSceneProxy();
    expect(proxy.intro.a.get()).toBe(1);

    store.mergeDefaultVariables({ intro: { b: 2 } });

    expect(store.has("intro", "a")).toBe(false);
    expect(() => store.get("intro", "a")).toThrow(TypeError);
    expect(() => proxy.intro.a).toThrow(TypeError);
    expect(store.has("extra", "z")).toBe(false);
    expect(() => proxy.extra).toThrow(TypeError);
    expect(store.get("intro", "b")).toBe(2);
    expect(store.getDirtyKeys().size).toBe(0);
  });

  it("valida NaN y primitivos antes de mutar", () => {
    const store = new KataruStore({ intro: { afinidad: 10 } });
    expect(() =>
      store.mergeDefaultVariables({ intro: { afinidad: Number.NaN } }),
    ).toThrow(TypeError);
    expect(() =>
      store.mergeDefaultVariables({
        intro: { afinidad: { bad: true } as unknown as KataruPrimitive },
      }),
    ).toThrow(TypeError);
    expect(store.get("intro", "afinidad")).toBe(10);
  });
});

describe("SceneManager.reloadCurrentScene", () => {
  it("edita el texto en pleno diálogo sin pisar store ni rollbackStack ni duplicar backlog", async () => {
    const scenes: Record<string, KatcScene> = {
      intro: cloneScene(introScene),
      creditos: cloneScene(creditosScene),
    };
    const renders: UIPayload[] = [];
    const manager = new SceneManager({
      manifest: makeManifest(),
      scenes: (sceneId) => {
        const scene = scenes[sceneId];
        if (scene === undefined) {
          throw new ReferenceError(`Escena inexistente: ${sceneId}`);
        }
        return scene;
      },
      onRenderUI: (payload) => renders.push(payload),
    });
    const store = manager.getStore();

    await expect(manager.reloadCurrentScene()).resolves.toBe(false);
    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(dialogueText(manager.getState().currentPayload)).toBe("Hola, mundo.");
    expect(manager.getBacklog().map((entry) => entry.text)).toEqual(["Hola, mundo."]);

    store.set("intro", "afinidad", 99);
    scenes.intro = cloneScene(introScene);
    scenes.intro.strings[1] = "Hola, editado.";
    const rollbackBefore = manager.getRollbackStack();

    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(dialogueText(manager.getState().currentPayload)).toBe("Hola, editado.");
    expect(dialogueText(renders[renders.length - 1] ?? null)).toBe("Hola, editado.");
    expect(store.get("intro", "afinidad")).toBe(99);
    expect(manager.getRollbackStack()).toEqual(rollbackBefore);
    expect(manager.getRollbackStack()).toHaveLength(0);

    const backlog = manager.getBacklog();
    expect(backlog.some((entry) => entry.text === "Hola, mundo.")).toBe(true);
    const uniqueKeys = backlog.map(
      (entry) => `${entry.sceneId}:${String(entry.ip)}:${entry.text}`,
    );
    expect(new Set(uniqueKeys).size).toBe(uniqueKeys.length);

    // Recargar sin cambios no añade entradas duplicadas al backlog.
    const backlogLength = manager.getBacklog().length;
    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getBacklog()).toHaveLength(backlogLength);
  });

  it("clampa ip fuera de rango, termina en escena vacía y devuelve false en widget", async () => {
    const scenes: Record<string, KatcScene> = {
      intro: {
        sceneId: "intro",
        strings: ["lucia", "Uno.", "Dos.", "Tres."],
        instructions: [
          [1, 0, 1],
          [1, 0, 2],
          [1, 0, 3],
        ],
      },
      creditos: cloneScene(creditosScene),
    };
    const manager = new SceneManager({
      manifest: makeManifest(),
      scenes: (sceneId) => {
        const scene = scenes[sceneId];
        if (scene === undefined) {
          throw new ReferenceError(`Escena inexistente: ${sceneId}`);
        }
        return scene;
      },
    });

    await manager.start();
    await manager.advance();
    expect(manager.getState().ip).toBe(1);
    await manager.advance();
    expect(manager.getState().ip).toBe(2);

    scenes.intro = {
      sceneId: "intro",
      strings: ["lucia", "Uno."],
      instructions: [[1, 0, 1]],
    };
    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(dialogueText(manager.getState().currentPayload)).toBe("Uno.");

    scenes.intro = { sceneId: "intro", strings: [], instructions: [] };
    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getState().currentPayload).toBeNull();

    // Widget activo: no se desmonta ni se cancela.
    const widgetScene: KatcScene = {
      sceneId: "intro",
      strings: ["abrirMapa"],
      instructions: [[2, 0, []]],
    };
    const widgetScenes: Record<string, KatcScene> = {
      intro: widgetScene,
      creditos: cloneScene(creditosScene),
    };
    const onWidgetCancel = vi.fn();
    const widgetManager = new SceneManager({
      manifest: makeManifest(),
      scenes: (sceneId) => widgetScenes[sceneId],
      functions: { abrirMapa: () => createWidgetUI("mapa") },
      onWidgetCancel,
    });
    await widgetManager.start();
    expect(widgetManager.getStatus()).toBe("widget");
    const activeWidget = widgetManager.getState().currentPayload;

    widgetScenes.intro = cloneScene(widgetScene);
    widgetScenes.intro.strings = ["lucia", "Otro."];
    widgetScenes.intro.instructions = [[1, 0, 1]];
    await expect(widgetManager.reloadCurrentScene()).resolves.toBe(false);
    expect(widgetManager.getStatus()).toBe("widget");
    expect(widgetManager.getState().currentPayload).toBe(activeWidget);
    expect(onWidgetCancel).not.toHaveBeenCalled();
  });

  it("reanuda desde el nuevo ip al añadir líneas en estado ended", async () => {
    const scenes: Record<string, KatcScene> = {
      intro: {
        sceneId: "intro",
        strings: ["lucia", "Única."],
        instructions: [[1, 0, 1]],
      },
      creditos: cloneScene(creditosScene),
    };
    const manager = new SceneManager({
      manifest: makeManifest(),
      scenes: (sceneId) => {
        const scene = scenes[sceneId];
        if (scene === undefined) {
          throw new ReferenceError(`Escena inexistente: ${sceneId}`);
        }
        return scene;
      },
    });

    await manager.start();
    await manager.advance();
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getState().ip).toBe(1);
    expect(manager.getBacklog().map((entry) => entry.text)).toEqual(["Única."]);
    const rollbackLength = manager.getRollbackStack().length;

    scenes.intro = {
      sceneId: "intro",
      strings: ["lucia", "Única.", "Nueva."],
      instructions: [
        [1, 0, 1],
        [1, 0, 2],
      ],
    };
    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(1);
    expect(dialogueText(manager.getState().currentPayload)).toBe("Nueva.");
    expect(manager.getBacklog().map((entry) => entry.text)).toEqual([
      "Única.",
      "Nueva.",
    ]);
    expect(manager.getRollbackStack()).toHaveLength(rollbackLength);

    await manager.advance();
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getState().ip).toBe(2);
    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getState().ip).toBe(2);
  });

  it("descarta un Call lento iniciado antes de reloadCurrentScene por executionEpoch", async () => {
    let resolveSlow: (() => void) | undefined;
    let slowCalls = 0;
    const scenes: Record<string, KatcScene> = {
      intro: {
        sceneId: "intro",
        strings: ["lento", "lucia", "Después."],
        instructions: [
          [2, 0, []],
          [1, 1, 2],
        ],
      },
      creditos: cloneScene(creditosScene),
    };
    const renders: UIPayload[] = [];
    const manager = new SceneManager({
      manifest: makeManifest(),
      scenes: (sceneId) => scenes[sceneId] as KatcScene,
      functions: {
        lento: () => {
          slowCalls += 1;
          return new Promise<void>((resolve) => {
            resolveSlow = resolve;
          });
        },
      },
      onRenderUI: (payload) => renders.push(payload),
    });

    const startPromise = manager.start();
    await waitFor(() => slowCalls === 1);
    expect(manager.getStatus()).toBe("running");

    scenes.intro = {
      sceneId: "intro",
      strings: ["lucia", "Fresco."],
      instructions: [[1, 0, 1]],
    };
    await expect(manager.reloadCurrentScene()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(dialogueText(manager.getState().currentPayload)).toBe("Fresco.");

    resolveSlow?.();
    await startPromise;
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(slowCalls).toBe(1);
    expect(dialogueText(renders[renders.length - 1] ?? null)).toBe("Fresco.");
  });
});

type HotHarness = {
  hot: ViteHotLike;
  captured: Map<string, Array<(payload: unknown) => void>>;
  listeners: Map<string, Set<(payload: unknown) => void>>;
  off: ReturnType<typeof vi.fn>;
  emit: (event: string, payload: unknown) => void;
};

function createHot(): HotHarness {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const captured = new Map<string, Array<(payload: unknown) => void>>();
  const off = vi.fn((event: string, callback: (payload: unknown) => void) => {
    listeners.get(event)?.delete(callback);
  });
  const hot: ViteHotLike = {
    on: (event, callback) => {
      const set = listeners.get(event) ?? new Set();
      set.add(callback);
      listeners.set(event, set);
      const list = captured.get(event) ?? [];
      list.push(callback);
      captured.set(event, list);
    },
    off,
  };
  return {
    hot,
    captured,
    listeners,
    off,
    emit: (event, payload) => {
      for (const callback of Array.from(listeners.get(event) ?? [])) {
        callback(payload);
      }
    },
  };
}

function setupHmr(
  initialManifest: StoryManifest,
  scenesOverride: { intro?: KatcScene; creditos?: KatcScene } = {},
) {
  const state: {
    manifest: StoryManifest;
    scenes: Record<string, KatcScene>;
    fetchCalls: string[];
    failManifest: boolean;
  } = {
    manifest: initialManifest,
    scenes: {
      intro: scenesOverride.intro ?? cloneScene(introScene),
      creditos: scenesOverride.creditos ?? cloneScene(creditosScene),
    },
    fetchCalls: [],
    failManifest: false,
  };

  const errorSpy = vi.fn();
  const logger: KataruHmrLogger = { error: errorSpy };

  const fetchFn = vi.fn(async (url: string) => {
    state.fetchCalls.push(url);
    if (url.includes("story-manifest.json")) {
      if (state.failManifest) {
        throw new Error("fallo de red simulado");
      }
      return makeResponse(state.manifest);
    }
    if (url.includes("creditos.katc")) {
      return makeResponse(state.scenes.creditos);
    }
    if (url.includes("intro.katc")) {
      return makeResponse(state.scenes.intro);
    }
    if (url.includes("assets/")) {
      return makeResponse("asset");
    }
    return makeErrorResponse(404, "Not Found");
  }) as unknown as typeof fetch;

  const loader = new VirtualSceneLoader({ manifest: initialManifest, fetchFn });
  const manager = new SceneManager({
    manifest: initialManifest,
    scenes: loader.asSceneLoader(),
  });
  const assetCache = new SlidingAssetCache({
    manifest: initialManifest,
    fetchFn,
    createObjectUrl: () => "blob:fake",
    revokeObjectUrl: () => {
      // no-op
    },
    onError: () => {
      // no-op
    },
  });
  const updates: KataruHmrUpdatePayload[] = [];
  const diagnostics: KataruHmrDiagnosticsPayload[] = [];
  const client = createKataruHmrClient({
    sceneManager: manager,
    sceneLoader: loader,
    fetchFn,
    assetCache,
    logger,
    onUpdate: (payload) => {
      updates.push(payload);
    },
    onDiagnostics: (payload) => {
      diagnostics.push(payload);
    },
  });

  return {
    state,
    errorSpy,
    logger,
    fetchFn,
    loader,
    manager,
    assetCache,
    client,
    updates,
    diagnostics,
  };
}

describe("createKataruHmrClient", () => {
  it("flujo kataru:update sin manifestChanged actualiza el diálogo manteniendo store y backlog", async () => {
    const harness = setupHmr(makeManifest());
    await harness.manager.start();
    harness.manager.getStore().set("intro", "afinidad", 42);

    harness.state.scenes.intro = cloneScene(introScene);
    harness.state.scenes.intro.strings[1] = "Hola HMR.";
    const hot = createHot();
    const detach = harness.client.attach(hot.hot);

    hot.emit("kataru:update", {
      scenes: ["intro"],
      manifestChanged: false,
      timestamp: 111,
    });
    await waitFor(() => harness.updates.length === 1);

    expect(harness.state.fetchCalls.some((url) => url.includes("story-manifest.json"))).toBe(false);
    const introCalls = harness.state.fetchCalls.filter((url) => url.includes("intro.katc"));
    expect(introCalls.length).toBeGreaterThan(1);
    expect(introCalls[introCalls.length - 1]).toMatch(/[?&]t=/);

    expect(harness.manager.getStatus()).toBe("dialogue");
    expect(harness.manager.getState().ip).toBe(0);
    expect(dialogueText(harness.manager.getState().currentPayload)).toBe("Hola HMR.");
    expect(harness.manager.getStore().get("intro", "afinidad")).toBe(42);
    expect(harness.manager.getBacklog().some((entry) => entry.text === "Hola, mundo.")).toBe(true);
    expect(harness.manager.getBacklog().some((entry) => entry.text === "Hola HMR.")).toBe(true);
    expect(harness.updates[0]).toEqual({
      scenes: ["intro"],
      manifestChanged: false,
      timestamp: 111,
    });

    detach();
  });

  it("flujo kataru:update con manifestChanged recarga manifiesto, añade variable y personaje y refresca assetCache", async () => {
    const initialManifest = makeManifest({
      characters: {
        lucia: { name: "Lucía", props: { color: "#38bdf8", fondo: "bg_viejo" } },
      },
      assets: { bg_viejo: { type: "image", path: "assets/viejo.webp" } },
    });
    const harness = setupHmr(initialManifest);
    await harness.manager.start();
    harness.manager.getStore().set("intro", "afinidad", 42);
    const updateSpy = vi.spyOn(harness.assetCache, "updateWindow");

    const nextManifest = makeManifest({
      defaultVariables: { intro: { afinidad: 10, nueva: 7 } },
      characters: {
        lucia: { name: "Lucía", props: { color: "#38bdf8", fondo: "bg_viejo" } },
        carlos: { name: "Carlos", props: { color: "#f97316", fondo: "bg_nuevo" } },
      },
      assets: {
        bg_viejo: { type: "image", path: "assets/viejo.webp" },
        bg_nuevo: { type: "image", path: "assets/nuevo.webp" },
      },
    });
    harness.state.manifest = nextManifest;
    harness.state.scenes.intro = {
      sceneId: "intro",
      strings: ["carlos", "Hola de Carlos."],
      instructions: [[1, 0, 1]],
    };

    const hot = createHot();
    harness.client.attach(hot.hot);
    hot.emit("kataru:update", {
      scenes: ["intro"],
      manifestChanged: true,
      timestamp: 5555,
    });
    await waitFor(() => harness.updates.length === 1);

    expect(harness.state.fetchCalls).toContain("./history/story-manifest.json?t=5555");
    expect(harness.manager.getStore().get("intro", "afinidad")).toBe(42);
    expect(harness.manager.getStore().get("intro", "nueva")).toBe(7);
    expect(dialogueSpeaker(harness.manager.getState().currentPayload)).toBe("Carlos");
    expect(dialogueText(harness.manager.getState().currentPayload)).toBe("Hola de Carlos.");
    expect(updateSpy).toHaveBeenCalled();

    await harness.assetCache.getAsset("bg_nuevo");
    expect(harness.state.fetchCalls.some((url) => url.endsWith("assets/nuevo.webp"))).toBe(true);
  });

  it("actualiza una escena precargada distinta de la actual sin interrumpir el diálogo", async () => {
    const harness = setupHmr(makeManifest());
    await harness.manager.start();
    harness.loader.syncWindow("intro");
    await waitFor(() => harness.loader.getCachedScene("creditos") !== undefined);

    const introPayloadBefore = harness.manager.getState().currentPayload;
    const introBacklogBefore = harness.manager.getBacklog().length;
    const introFetchesBefore = harness.state.fetchCalls.filter((url) =>
      url.includes("intro.katc"),
    ).length;

    harness.state.scenes.creditos = {
      sceneId: "creditos",
      strings: ["lucia", "Fin actualizado."],
      instructions: [[1, 0, 1]],
    };
    const hot = createHot();
    harness.client.attach(hot.hot);
    hot.emit("kataru:update", {
      scenes: ["creditos"],
      manifestChanged: false,
      timestamp: 222,
    });
    await waitFor(() => harness.updates.length === 1);
    await waitFor(
      () => harness.loader.getCachedScene("creditos")?.strings[1] === "Fin actualizado.",
    );

    expect(
      harness.state.fetchCalls.filter((url) => url.includes("intro.katc")).length,
    ).toBe(introFetchesBefore);
    expect(harness.manager.getStatus()).toBe("dialogue");
    expect(harness.manager.getState().currentPayload).toBe(introPayloadBefore);
    expect(harness.manager.getBacklog()).toHaveLength(introBacklogBefore);
    expect(harness.loader.getCachedScene("creditos")?.strings[1]).toBe("Fin actualizado.");
    const creditosCalls = harness.state.fetchCalls.filter((url) =>
      url.includes("creditos.katc"),
    );
    expect(creditosCalls.length).toBeGreaterThanOrEqual(1);
    expect(creditosCalls[creditosCalls.length - 1]).toMatch(/[?&]t=/);
  });

  it("serializa dos actualizaciones HMR concurrentes en orden", async () => {
    const manifest = makeManifest();
    const deferred: Array<{ url: string; resolve: (response: Response) => void }> = [];
    const fetchFn = vi.fn((url: string) => {
      return new Promise<Response>((resolve) => {
        deferred.push({ url, resolve });
      });
    }) as unknown as typeof fetch;

    const loader = new VirtualSceneLoader({ manifest, fetchFn });
    const manager = new SceneManager({ manifest, scenes: loader.asSceneLoader() });
    const startPromise = manager.start();
    await waitFor(() => deferred.length === 1);
    deferred[0]?.resolve(makeResponse(cloneScene(introScene)));
    await startPromise;
    expect(manager.getStatus()).toBe("dialogue");

    const updates: KataruHmrUpdatePayload[] = [];
    const client = createKataruHmrClient({
      sceneManager: manager,
      sceneLoader: loader,
      fetchFn,
      logger: { error: vi.fn() },
      onUpdate: (payload) => {
        updates.push(payload);
      },
    });

    const edited1 = cloneScene(introScene);
    edited1.strings[1] = "Versión 1.";
    const edited2 = cloneScene(introScene);
    edited2.strings[1] = "Versión 2.";

    const promise1 = client.handleUpdate({
      scenes: ["intro"],
      manifestChanged: false,
      timestamp: 1,
    });
    await waitFor(() => deferred.length === 2);
    const promise2 = client.handleUpdate({
      scenes: ["intro"],
      manifestChanged: false,
      timestamp: 2,
    });
    await flush();
    expect(deferred.length).toBe(2);

    deferred[1]?.resolve(makeResponse(edited1));
    await promise1;
    expect(updates).toHaveLength(1);
    await waitFor(() => deferred.length === 3);

    deferred[2]?.resolve(makeResponse(edited2));
    await promise2;
    expect(updates).toHaveLength(2);
    expect(dialogueText(manager.getState().currentPayload)).toBe("Versión 2.");
  });

  it("un fetch fallido del manifiesto se loguea y no bloquea actualizaciones posteriores", async () => {
    const harness = setupHmr(makeManifest());
    await harness.manager.start();
    harness.state.failManifest = true;

    await harness.client.handleUpdate({
      scenes: ["intro"],
      manifestChanged: true,
      timestamp: 333,
    });
    expect(harness.errorSpy.mock.calls.length).toBeGreaterThan(0);
    expect(harness.updates).toHaveLength(1);

    harness.state.failManifest = false;
    harness.state.scenes.intro = cloneScene(introScene);
    harness.state.scenes.intro.strings[1] = "Tras error.";
    await harness.client.handleUpdate({
      scenes: ["intro"],
      manifestChanged: false,
      timestamp: 334,
    });
    expect(harness.updates).toHaveLength(2);
    expect(dialogueText(harness.manager.getState().currentPayload)).toBe("Tras error.");
  });

  it("kataru:diagnostics imprime errores formateados sin alterar SceneManager y ignora payloads malformados", async () => {
    const harness = setupHmr(makeManifest());
    await harness.manager.start();
    const stateBefore = harness.manager.getState();
    const reloadSpy = vi.spyOn(harness.manager, "reloadCurrentScene");
    const hot = createHot();
    harness.client.attach(hot.hot);

    hot.emit("kataru:diagnostics", {
      diagnostics: [
        {
          file: "intro.kat",
          line: 1,
          column: 2,
          code: "E_SYNTAX",
          message: "m1",
          severity: "error",
        },
        {
          file: "intro.kat",
          line: 3,
          column: 4,
          code: "E_LEXICAL",
          message: "m2",
          severity: "error",
        },
      ],
      formatted: ["error 1", "error 2"],
    });
    expect(harness.errorSpy).toHaveBeenCalledWith("error 1");
    expect(harness.errorSpy).toHaveBeenCalledWith("error 2");
    expect(harness.diagnostics).toHaveLength(1);
    expect(harness.manager.getState()).toEqual(stateBefore);
    expect(reloadSpy).not.toHaveBeenCalled();

    harness.errorSpy.mockClear();
    harness.client.handleDiagnostics({
      diagnostics: [
        {
          file: "intro.kat",
          line: 5,
          column: 6,
          code: "E_SYNTAX",
          message: "boom",
          severity: "error",
        },
      ],
      formatted: [],
    });
    expect(harness.errorSpy).toHaveBeenCalledTimes(1);
    expect(String(harness.errorSpy.mock.calls[0]?.[0])).toContain("boom");

    const updatesBefore = harness.updates.length;
    const diagnosticsBefore = harness.diagnostics.length;
    const fetchesBefore = harness.state.fetchCalls.length;
    harness.errorSpy.mockClear();
    hot.emit("kataru:update", { scenes: "intro", manifestChanged: false, timestamp: 1 });
    hot.emit("kataru:update", null);
    hot.emit("kataru:update", { scenes: [1], manifestChanged: false, timestamp: 1 });
    hot.emit("kataru:diagnostics", { diagnostics: "no", formatted: [] });
    hot.emit("kataru:diagnostics", { diagnostics: [], formatted: "no" });
    hot.emit("kataru:diagnostics", { diagnostics: [{ file: 1 }], formatted: [] });
    await flush();
    expect(harness.updates).toHaveLength(updatesBefore);
    expect(harness.diagnostics).toHaveLength(diagnosticsBefore);
    expect(harness.errorSpy).not.toHaveBeenCalled();
    expect(harness.state.fetchCalls).toHaveLength(fetchesBefore);
  });

  it("attach y dispose desvinculan listeners, incluso si hot.off no existe", async () => {
    const harness = setupHmr(makeManifest());
    await harness.manager.start();

    const noop = harness.client.attach(undefined);
    expect(() => noop()).not.toThrow();

    const hot = createHot();
    const detach = harness.client.attach(hot.hot);
    const capturedUpdate = hot.captured.get("kataru:update")?.[0];
    expect(capturedUpdate).toBeDefined();
    expect(hot.off).not.toHaveBeenCalled();

    detach();
    expect(hot.off).toHaveBeenCalledWith("kataru:update", expect.any(Function));
    expect(hot.off).toHaveBeenCalledWith("kataru:diagnostics", expect.any(Function));

    const fetchesBefore = harness.state.fetchCalls.length;
    capturedUpdate?.({ scenes: ["intro"], manifestChanged: false, timestamp: 9 });
    await flush();
    expect(harness.updates).toHaveLength(0);
    expect(harness.state.fetchCalls).toHaveLength(fetchesBefore);

    const callbacks: Array<(payload: unknown) => void> = [];
    const hotWithoutOff: ViteHotLike = {
      on: (event, callback) => {
        if (event === "kataru:update") {
          callbacks.push(callback);
        }
      },
    };
    const detachWithoutOff = harness.client.attach(hotWithoutOff);
    expect(callbacks).toHaveLength(1);
    expect(() => harness.client.dispose()).not.toThrow();
    expect(() => detachWithoutOff()).not.toThrow();
    callbacks[0]?.({ scenes: ["intro"], manifestChanged: false, timestamp: 10 });
    await flush();
    expect(harness.updates).toHaveLength(0);
    expect(harness.state.fetchCalls).toHaveLength(fetchesBefore);
  });
});

describe("appendCacheBust", () => {
  it("añade ?t= o &t= según la URL", () => {
    expect(appendCacheBust("./history/story-manifest.json", 123)).toBe(
      "./history/story-manifest.json?t=123",
    );
    expect(appendCacheBust("./history/story-manifest.json?v=2", 123)).toBe(
      "./history/story-manifest.json?v=2&t=123",
    );
  });
});
