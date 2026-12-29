import { describe, expect, it, vi } from "vitest";
import { BacklogBuffer, type BacklogEntry } from "./backlog";
import { SceneManager } from "./scene-manager";
import type { KataruProps, SceneManagerOptions } from "./scene-manager";
import { KataruStore } from "./store";
import {
  MemoryStorageAdapter,
  SAVE_FORMAT_VERSION,
  WebStorageAdapter,
  type SaveGameData,
} from "./storage";
import type { KatcScene, StoryManifest } from "./types";
import { createWidgetUI } from "./ui-bridge";

function entry(ip: number, text = `t${ip}`): Omit<BacklogEntry, "seq"> {
  return {
    sceneId: "intro",
    ip,
    characterId: "lucia",
    speakerName: "Lucía",
    speakerColor: "#38bdf8",
    text,
  };
}

const linearManifest: StoryManifest = {
  entrySceneId: "main",
  defaultVariables: { intro: { valor: 0 } },
  characters: { lucia: { name: "Lucía", props: { color: "#38bdf8" } } },
  assets: {},
  graph: { main: { url: "./history/main.katc", nextScenes: [] } },
};

const linearScene: KatcScene = {
  sceneId: "main",
  strings: ["lucia", "Línea 1", "mutar", "intro.valor", "Línea 2", "Línea 3"],
  instructions: [
    [1, 0, 1],
    [2, 2, [["lit", 1]]],
    [1, 0, 4],
    [1, 0, 5],
  ],
};

function linearManager(
  overrides: Partial<SceneManagerOptions> = {},
): { manager: SceneManager; mutar: ReturnType<typeof vi.fn>; ended: ReturnType<typeof vi.fn> } {
  const mutar = vi.fn((props: KataruProps, ...args: unknown[]) => {
    const delta = args[0] as number;
    const actual = props.scene.intro.valor.get() as number;
    props.scene.intro.valor.set(actual + delta);
  });
  const ended = vi.fn();
  const manager = new SceneManager({
    manifest: linearManifest,
    scenes: { main: linearScene },
    functions: { mutar },
    onEnd: ended,
    ...overrides,
  });
  return { manager, mutar, ended };
}

describe("BacklogBuffer", () => {
  it("valida maxEntries y mantiene un límite circular con seq monotónico", () => {
    expect(() => new BacklogBuffer(0)).toThrow(RangeError);
    expect(() => new BacklogBuffer(-1)).toThrow(RangeError);
    expect(() => new BacklogBuffer(1.5)).toThrow(RangeError);
    expect(() => new BacklogBuffer(Number.NaN)).toThrow(RangeError);

    const buffer = new BacklogBuffer(3);
    expect(buffer.size()).toBe(0);
    expect(buffer.getLastSeq()).toBe(0);
    expect(buffer.getEntries()).toEqual([]);

    expect(buffer.push(entry(0)).seq).toBe(1);
    expect(buffer.push(entry(1)).seq).toBe(2);
    expect(buffer.push(entry(2)).seq).toBe(3);
    expect(buffer.getLastSeq()).toBe(3);
    expect(buffer.push(entry(3)).seq).toBe(4);

    expect(buffer.size()).toBe(3);
    expect(buffer.getEntries().map((e) => e.seq)).toEqual([2, 3, 4]);
    expect(buffer.getEntries().map((e) => e.text)).toEqual(["t1", "t2", "t3"]);
    expect(buffer.getLastSeq()).toBe(4);
  });

  it("devuelve copias sin aliasing", () => {
    const buffer = new BacklogBuffer(5);
    const pushed = buffer.push(entry(0, "Hola"));
    pushed.text = "mutado";
    const entries = buffer.getEntries();
    entries[0]!.text = "mutado2";
    expect(buffer.getEntries()[0]!.text).toBe("Hola");
  });

  it("getOlder devuelve hasta limit entradas estrictamente anteriores en orden antiguo→reciente", () => {
    const buffer = new BacklogBuffer(10);
    for (let i = 0; i < 5; i += 1) {
      buffer.push(entry(i));
    }
    // seq 1..5
    expect(buffer.getOlder(5, 2).map((e) => e.seq)).toEqual([3, 4]);
    expect(buffer.getOlder(5, 10).map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(buffer.getOlder(3, 1).map((e) => e.seq)).toEqual([2]);
    expect(buffer.getOlder(1, 5)).toEqual([]);
    expect(buffer.getOlder(5, 0)).toEqual([]);
  });

  it("truncateAfter elimina entradas posteriores y evita colisiones de seq", () => {
    const buffer = new BacklogBuffer(10);
    for (let i = 0; i < 5; i += 1) {
      buffer.push(entry(i));
    }
    buffer.truncateAfter(3);
    expect(buffer.getEntries().map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(buffer.getLastSeq()).toBe(3);

    const next = buffer.push(entry(9, "nueva"));
    expect(next.seq).toBe(4);
    expect(buffer.getEntries().map((e) => e.seq)).toEqual([1, 2, 3, 4]);

    buffer.truncateAfter(0);
    expect(buffer.size()).toBe(0);
    expect(buffer.getLastSeq()).toBe(0);
    expect(buffer.push(entry(0, "reinicio")).seq).toBe(1);
  });

  it("restore clona, ordena, conserva las más recientes y ajusta nextSeq", () => {
    const buffer = new BacklogBuffer(3);
    const input: BacklogEntry[] = [
      { seq: 9, sceneId: "intro", ip: 9, characterId: "lucia", speakerName: "L", speakerColor: "#fff", text: "9" },
      { seq: 1, sceneId: "intro", ip: 1, characterId: "lucia", speakerName: "L", speakerColor: "#fff", text: "1" },
      { seq: 7, sceneId: "intro", ip: 7, characterId: "lucia", speakerName: "L", speakerColor: "#fff", text: "7" },
      { seq: 3, sceneId: "intro", ip: 3, characterId: "lucia", speakerName: "L", speakerColor: "#fff", text: "3" },
      { seq: 5, sceneId: "intro", ip: 5, characterId: "lucia", speakerName: "L", speakerColor: "#fff", text: "5" },
    ];

    buffer.restore(input);
    expect(buffer.size()).toBe(3);
    expect(buffer.getEntries().map((e) => e.seq)).toEqual([5, 7, 9]);
    expect(buffer.getLastSeq()).toBe(9);
    expect(buffer.push(entry(20, "nueva")).seq).toBe(10);

    // Mutar la entrada original no afecta al buffer.
    input[0]!.text = "mutado";
    expect(buffer.getEntries().find((e) => e.seq === 9)?.text).toBe("9");
  });

  it("clear vacía el buffer y reinicia getLastSeq", () => {
    const buffer = new BacklogBuffer(4);
    buffer.push(entry(0));
    buffer.push(entry(1));
    buffer.clear();
    expect(buffer.size()).toBe(0);
    expect(buffer.getLastSeq()).toBe(0);
    expect(buffer.getEntries()).toEqual([]);
    expect(buffer.push(entry(5, "nueva")).seq).toBe(1);
  });
});

describe("SceneManager: rollback y redo", () => {
  it("avanza 3 líneas mutando variables, retrocede paso a paso y rehace sin duplicar backlog", async () => {
    const { manager } = linearManager();
    const store = manager.getStore();

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(store.get("intro", "valor")).toBe(0);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Línea 1"]);
    expect(manager.canRollback()).toBe(false);
    expect(manager.canRedo()).toBe(false);

    await manager.advance();
    // ip 1 CALL mutar(1) → valor 1, ip 2 SAY Línea 2.
    expect(manager.getState().ip).toBe(2);
    expect(store.get("intro", "valor")).toBe(1);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Línea 1", "Línea 2"]);
    expect(manager.canRollback()).toBe(true);

    await manager.advance();
    expect(manager.getState().ip).toBe(3);
    expect(store.get("intro", "valor")).toBe(1);
    expect(manager.getBacklog().map((e) => e.text)).toEqual([
      "Línea 1",
      "Línea 2",
      "Línea 3",
    ]);
    expect(manager.getRollbackStack()).toHaveLength(2);

    // Retroceder a ip 2 (Línea 2).
    await expect(manager.rollback()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(2);
    expect(store.get("intro", "valor")).toBe(1);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Línea 1", "Línea 2"]);
    expect(manager.getBacklog().map((e) => e.seq)).toEqual([1, 2]);
    expect(manager.canRedo()).toBe(true);

    // Retroceder a ip 0 (Línea 1), deshaciendo la mutación del Call.
    await expect(manager.rollback()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(store.get("intro", "valor")).toBe(0);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Línea 1"]);
    expect(manager.getBacklog().map((e) => e.seq)).toEqual([1]);
    expect(manager.canRollback()).toBe(false);
    expect(manager.canRedo()).toBe(true);

    // Redo a ip 2.
    await expect(manager.redo()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(2);
    expect(store.get("intro", "valor")).toBe(1);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Línea 1", "Línea 2"]);
    expect(manager.getBacklog().map((e) => e.seq)).toEqual([1, 2]);
    expect(manager.canRedo()).toBe(true);

    // Redo a ip 3.
    await expect(manager.redo()).resolves.toBe(true);
    expect(manager.getState().ip).toBe(3);
    expect(manager.getBacklog().map((e) => e.text)).toEqual([
      "Línea 1",
      "Línea 2",
      "Línea 3",
    ]);
    expect(manager.getBacklog().map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(manager.canRedo()).toBe(false);
    await expect(manager.redo()).resolves.toBe(false);
  });

  it("rollback/redo sin pila devuelven false", async () => {
    const { manager } = linearManager();
    await expect(manager.rollback()).resolves.toBe(false);
    await expect(manager.redo()).resolves.toBe(false);
    await manager.start();
    await expect(manager.rollback()).resolves.toBe(false);
    await expect(manager.redo()).resolves.toBe(false);
  });

  it("respeta maxRollback descartando el snapshot más antiguo y admite 0 para desactivar", async () => {
    const { manager } = linearManager({ maxRollback: 2 });
    await manager.start();
    await manager.advance(); // snap ip0
    await manager.advance(); // snap ip2
    await manager.advance(); // snap ip3 → descarta ip0; ip4 → ended
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getRollbackStack().map((s) => s.ip)).toEqual([2, 3]);
    expect(manager.getRollbackStack()).toHaveLength(2);

    const disabled = linearManager({ maxRollback: 0 });
    await disabled.manager.start();
    await disabled.manager.advance();
    expect(disabled.manager.getRollbackStack()).toHaveLength(0);
    expect(disabled.manager.canRollback()).toBe(false);
  });

  it("selectChoice inválido no ensucia rollbackStack y el válido limpia redoStack", async () => {
    const choiceScene: KatcScene = {
      sceneId: "main",
      strings: ["lucia", "Opción A", "Opción B", "Después A", "Después B"],
      instructions: [
        [5, [[1, null, 2], [2, null, 3]]],
        [1, 0, 3],
        [1, 0, 3],
        [1, 0, 4],
      ],
    };
    const manager = new SceneManager({
      manifest: linearManifest,
      scenes: { main: choiceScene },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("choice");
    expect(manager.getRollbackStack()).toHaveLength(0);

    await expect(manager.selectChoice(99)).rejects.toThrow(Error);
    await expect(manager.selectChoice(-1)).rejects.toThrow(Error);
    expect(manager.getStatus()).toBe("choice");
    expect(manager.getRollbackStack()).toHaveLength(0);
    expect(manager.canRollback()).toBe(false);

    await manager.selectChoice(0);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getRollbackStack()).toHaveLength(1);
    expect(manager.canRollback()).toBe(true);

    await manager.rollback();
    expect(manager.getStatus()).toBe("choice");
    expect(manager.canRedo()).toBe(true);

    // Un advance()/selectChoice() posterior limpia redoStack.
    await manager.selectChoice(1);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.canRedo()).toBe(false);

    await manager.rollback();
    expect(manager.getStatus()).toBe("choice");
    expect(manager.canRedo()).toBe(true);
    await manager.advance(); // no-op en choice, no debe limpiar redoStack
    expect(manager.canRedo()).toBe(true);
  });

  it("retroceder desde un Choice y elegir otra rama restaura variables antes de la decisión", async () => {
    const branchScene: KatcScene = {
      sceneId: "main",
      strings: [
        "lucia",
        "preparar",
        "intro.valor",
        "Opción A",
        "Opción B",
        "ramaA",
        "ramaB",
        "A",
        "B",
      ],
      instructions: [
        [2, 1, []],
        [5, [[3, null, 3], [4, null, 5]]],
        [6, 0],
        [2, 5, []],
        [1, 0, 7],
        [2, 6, []],
        [1, 0, 8],
      ],
    };
    const manager = new SceneManager({
      manifest: linearManifest,
      scenes: { main: branchScene },
      functions: {
        preparar: (props: KataruProps) => {
          props.scene.intro.valor.set(1);
        },
        ramaA: (props: KataruProps) => {
          props.scene.intro.valor.set(10);
        },
        ramaB: (props: KataruProps) => {
          props.scene.intro.valor.set(20);
        },
      },
    });
    const store = manager.getStore();

    await manager.start();
    expect(manager.getStatus()).toBe("choice");
    expect(store.get("intro", "valor")).toBe(1);

    await manager.selectChoice(0);
    expect(manager.getStatus()).toBe("dialogue");
    expect(store.get("intro", "valor")).toBe(10);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["A"]);

    await manager.rollback();
    expect(manager.getStatus()).toBe("choice");
    expect(manager.getState().ip).toBe(1);
    expect(store.get("intro", "valor")).toBe(1);
    expect(manager.getBacklog()).toEqual([]);

    await manager.selectChoice(1);
    expect(manager.getStatus()).toBe("dialogue");
    expect(store.get("intro", "valor")).toBe(20);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["B"]);
  });

  it("rollback cancela un widget activo, deshace la mutación y no lo mete en redoStack", async () => {
    const widgetScene: KatcScene = {
      sceneId: "main",
      strings: ["lucia", "Antes", "abrir", "intro.valor"],
      instructions: [
        [1, 0, 1],
        [2, 2, []],
        [1, 0, 1],
      ],
    };
    const cancelled: unknown[] = [];
    const manager = new SceneManager({
      manifest: linearManifest,
      scenes: { main: widgetScene },
      functions: {
        abrir: (props: KataruProps) => {
          props.scene.intro.valor.set(99);
          return createWidgetUI("inventario", { items: 2 });
        },
      },
      onWidgetCancel: (payload) => cancelled.push(payload),
    });
    const store = manager.getStore();

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    await manager.advance();
    expect(manager.getStatus()).toBe("widget");
    expect(store.get("intro", "valor")).toBe(99);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Antes"]);

    await expect(manager.rollback()).resolves.toBe(true);
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ widgetId: "inventario" });
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(store.get("intro", "valor")).toBe(0);
    expect(manager.getBacklog().map((e) => e.text)).toEqual(["Antes"]);
    expect(manager.getBacklog()).toHaveLength(1);
    expect(manager.canRedo()).toBe(false);
    await expect(manager.redo()).resolves.toBe(false);
  });

  it("executionEpoch ignora un Call lento que resuelve tras rollback()", async () => {
    let resolveSlow: ((value: unknown) => void) | undefined;
    const slowPromise = new Promise<unknown>((resolve) => {
      resolveSlow = resolve;
    });
    const widgetScene: KatcScene = {
      sceneId: "main",
      strings: ["lucia", "Antes", "lento", "intro.valor"],
      instructions: [
        [1, 0, 1],
        [2, 2, []],
        [1, 0, 1],
      ],
    };
    const frames: unknown[] = [];
    const manager = new SceneManager({
      manifest: linearManifest,
      scenes: { main: widgetScene },
      functions: {
        lento: async (props: KataruProps) => {
          const actual = props.scene.intro.valor.get() as number;
          props.scene.intro.valor.set(actual + 1);
          await slowPromise;
          return createWidgetUI("tarde");
        },
      },
      onRenderUI: (payload) => frames.push(payload),
    });
    const store = manager.getStore();

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    const framesAfterStart = frames.length;

    const advancing = manager.advance();
    expect(store.get("intro", "valor")).toBe(1);
    await expect(manager.rollback()).resolves.toBe(true);
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(store.get("intro", "valor")).toBe(0);
    const framesAfterRollback = frames.length;

    // El Call lento resuelve después del rollback: no debe tocar el estado.
    resolveSlow?.(createWidgetUI("tarde"));
    await advancing;

    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getState().ip).toBe(0);
    expect(store.get("intro", "valor")).toBe(0);
    expect(manager.getState().currentPayload).toMatchObject({
      kind: "DIALOGUE",
      ip: 0,
    });
    expect(frames.length).toBe(framesAfterRollback);
    expect(framesAfterRollback).toBeGreaterThanOrEqual(framesAfterStart);
  });
});

function makeSave(afinidad: number, timestamp: number): SaveGameData {
  return {
    version: SAVE_FORMAT_VERSION,
    timestamp,
    currentSceneId: "main",
    ip: 0,
    modifiedVars: { intro: { afinidad } },
    rollbackStack: [],
    backlog: [],
  };
}

describe("SceneManager: guardado diferencial y retrocompatibilidad", () => {
  it("exportSave guarda solo modifiedVars y loadSave restaura sin errores tras un parche", async () => {
    const v1Manifest: StoryManifest = {
      entrySceneId: "main",
      defaultVariables: {
        intro: { afinidad: 10, obsoleta: "viejo", cambiada: true, intacta: "x" },
      },
      characters: { lucia: { name: "Lucía", props: { color: "#38bdf8" } } },
      assets: {},
      graph: { main: { url: "./history/main.katc", nextScenes: [] } },
    };
    const scene: KatcScene = {
      sceneId: "main",
      strings: ["lucia", "Línea 1", "mutar", "intro.afinidad", "Línea 2"],
      instructions: [
        [1, 0, 1],
        [2, 2, []],
        [1, 0, 4],
      ],
    };
    const mutarV1 = (props: KataruProps) => {
      props.scene.intro.afinidad.set(25);
      props.scene.intro.obsoleta.set("modificada");
      props.scene.intro.cambiada.set(false);
    };
    const v1 = new SceneManager({
      manifest: v1Manifest,
      scenes: { main: scene },
      functions: { mutar: mutarV1 },
    });

    await v1.start();
    await v1.advance();
    expect(v1.getStatus()).toBe("dialogue");
    expect(v1.getState().ip).toBe(2);
    expect(v1.getStore().get("intro", "afinidad")).toBe(25);

    const save = v1.exportSave();
    expect(save.version).toBe(SAVE_FORMAT_VERSION);
    expect(typeof save.timestamp).toBe("number");
    expect(save.currentSceneId).toBe("main");
    expect(save.ip).toBe(2);
    expect(save.modifiedVars).toEqual({
      intro: { afinidad: 25, obsoleta: "modificada", cambiada: false },
    });
    expect("intacta" in (save.modifiedVars.intro ?? {})).toBe(false);
    expect(save.rollbackStack).toHaveLength(1);
    expect(save.backlog.map((e) => e.text)).toEqual(["Línea 1", "Línea 2"]);

    // v1.1: nueva variable energia, se elimina obsoleta, cambiada cambia de tipo.
    const v11Manifest: StoryManifest = {
      ...v1Manifest,
      defaultVariables: {
        intro: { afinidad: 10, energia: 100, cambiada: 0, intacta: "x" },
      },
    };
    const mutarV11 = (props: KataruProps) => {
      props.scene.intro.afinidad.set(30);
      props.scene.intro.energia.set(50);
      props.scene.intro.cambiada.set(7);
    };
    const v11 = new SceneManager({
      manifest: v11Manifest,
      scenes: { main: scene },
      functions: { mutar: mutarV11 },
    });
    const store11 = v11.getStore();

    await expect(v11.loadSave(save)).resolves.toBeUndefined();
    expect(v11.getStatus()).toBe("dialogue");
    expect(v11.getState().ip).toBe(2);
    expect(v11.getState().sceneId).toBe("main");
    expect(store11.get("intro", "afinidad")).toBe(25);
    expect(store11.get("intro", "energia")).toBe(100);
    expect(store11.get("intro", "cambiada")).toBe(0);
    expect(store11.get("intro", "intacta")).toBe("x");
    expect(store11.has("intro", "obsoleta")).toBe(false);
    expect(v11.getBacklog().map((e) => e.text)).toEqual(["Línea 1", "Línea 2"]);
    expect(v11.getRollbackStack()).toHaveLength(1);

    // Rollback inmediato tras cargar un guardado con variables obsoletas/incompatibles.
    await expect(v11.rollback()).resolves.toBe(true);
    expect(v11.getStatus()).toBe("dialogue");
    expect(v11.getState().ip).toBe(0);
    expect(store11.get("intro", "afinidad")).toBe(10);
    expect(store11.get("intro", "energia")).toBe(100);
    expect(store11.get("intro", "cambiada")).toBe(0);
    expect(v11.getBacklog().map((e) => e.text)).toEqual(["Línea 1"]);
  });

  it("exportSave usa el último punto seguro en widget, inserta en idle y loadSave valida versión/escena", async () => {
    const idleManager = linearManager().manager;
    expect(() => idleManager.exportSave()).toThrow(Error);

    const widgetScene: KatcScene = {
      sceneId: "main",
      strings: ["lucia", "Antes", "abrir", "intro.valor"],
      instructions: [
        [1, 0, 1],
        [2, 2, []],
        [1, 0, 1],
      ],
    };
    const widgetManifest: StoryManifest = {
      ...linearManifest,
      defaultVariables: { intro: { valor: 0 } },
    };
    const { manager } = linearManager({
      manifest: widgetManifest,
      scenes: { main: widgetScene },
      functions: {
        abrir: (props: KataruProps) => {
          props.scene.intro.valor.set(99);
          return createWidgetUI("inventario");
        },
      },
    });

    await manager.start();
    await manager.advance();
    expect(manager.getStatus()).toBe("widget");
    expect(manager.getStore().get("intro", "valor")).toBe(99);

    const safeSave = manager.exportSave();
    expect(safeSave.currentSceneId).toBe("main");
    expect(safeSave.ip).toBe(0);
    expect(safeSave.modifiedVars).toEqual({});
    expect(safeSave.backlog.map((e) => e.text)).toEqual(["Antes"]);

    const target = linearManager().manager;
    const badVersion: SaveGameData = { ...makeSave(10, 1), version: 999 };
    await expect(target.loadSave(badVersion)).rejects.toThrow(/versión/i);
    const badScene: SaveGameData = { ...makeSave(10, 1), currentSceneId: "noExiste" };
    await expect(target.loadSave(badScene)).rejects.toThrow(Error);
    expect(target.getStatus()).toBe("idle");
  });
});

describe("MemoryStorageAdapter", () => {
  it("guarda, carga, elimina y lista slots sin aliasing", async () => {
    const adapter = new MemoryStorageAdapter();
    const saveOld = makeSave(25, 1000);
    const saveNew = makeSave(30, 2000);

    await adapter.save("slot-viejo", saveOld);
    await adapter.save("slot-nuevo", saveNew);

    // Mutar el objeto original no altera lo guardado.
    saveOld.modifiedVars.intro!.afinidad = 999;
    const loadedOld = await adapter.load("slot-viejo");
    expect(loadedOld).not.toBeNull();
    expect(loadedOld!.modifiedVars.intro!.afinidad).toBe(25);

    // Mutar lo cargado no altera lo guardado.
    loadedOld!.modifiedVars.intro!.afinidad = 777;
    expect((await adapter.load("slot-viejo"))!.modifiedVars.intro!.afinidad).toBe(25);

    const slots = await adapter.listSlots();
    expect(slots).toEqual([
      { slotId: "slot-nuevo", timestamp: 2000, currentSceneId: "main", ip: 0 },
      { slotId: "slot-viejo", timestamp: 1000, currentSceneId: "main", ip: 0 },
    ]);

    await adapter.delete("slot-viejo");
    expect(await adapter.load("slot-viejo")).toBeNull();
    expect(await adapter.listSlots()).toHaveLength(1);
  });

  it("valida slotId no vacío", async () => {
    const adapter = new MemoryStorageAdapter();
    const save = makeSave(25, 1);
    await expect(adapter.save("", save)).rejects.toThrow(TypeError);
    await expect(adapter.save("   ", save)).rejects.toThrow(TypeError);
    await expect(adapter.load("")).rejects.toThrow(TypeError);
    await expect(adapter.delete("")).rejects.toThrow(TypeError);
  });
});

interface MockDatabase {
  name: string;
  version: number;
  stores: Map<string, Map<string, { slotId: string; data: SaveGameData }>>;
  closed: boolean;
}

function createMockIndexedDB(options: { failOpen?: boolean } = {}) {
  const databases = new Map<string, MockDatabase>();
  let openCalls = 0;
  let closeCalls = 0;
  const createdStores: Array<{ name: string; keyPath: unknown }> = [];

  const factory = {
    open(name: string, version = 1) {
      openCalls += 1;
      const request: any = {
        result: undefined,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (options.failOpen) {
          request.error = new Error("fallo simulado de apertura");
          request.onerror?.();
          return;
        }
        let database = databases.get(name);
        const isNew = database === undefined;
        if (database === undefined) {
          database = { name, version: 0, stores: new Map(), closed: false };
          databases.set(name, database);
        }
        const db = database;
        const needsUpgrade = isNew || db.version < version;
        db.version = version;
        db.closed = false;
        request.result = {
          name,
          version,
          objectStoreNames: {
            contains: (storeName: string) => db.stores.has(storeName),
          },
          createObjectStore: (storeName: string, storeOptions?: { keyPath?: string }) => {
            const data = new Map<string, { slotId: string; data: SaveGameData }>();
            db.stores.set(storeName, data);
            createdStores.push({ name: storeName, keyPath: storeOptions?.keyPath });
            return { name: storeName, keyPath: storeOptions?.keyPath };
          },
          transaction: (storeName: string) => {
            const data = db.stores.get(storeName);
            if (data === undefined) {
              throw new Error(`objectStore inexistente: ${storeName}`);
            }
            const tx: any = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
            };
            tx.objectStore = () => ({
              put(record: { slotId: string; data: SaveGameData }) {
                const req: any = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  data.set(record.slotId, record);
                  req.result = record.slotId;
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
              get(key: string) {
                const req: any = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  req.result = data.get(key);
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
              delete(key: string) {
                const req: any = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  data.delete(key);
                  req.result = undefined;
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
              getAll() {
                const req: any = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  req.result = Array.from(data.values());
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
            });
            return tx;
          },
          close: () => {
            db.closed = true;
            closeCalls += 1;
          },
        };
        if (needsUpgrade) {
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
  };

  return {
    factory: factory as unknown as IDBFactory,
    createdStores,
    isClosed: (name: string) => databases.get(name)?.closed ?? false,
    getOpenCalls: () => openCalls,
    getCloseCalls: () => closeCalls,
  };
}

describe("WebStorageAdapter", () => {
  it("rechaza operaciones si no hay indexedDBFactory sin fallar en el constructor", async () => {
    let adapter: WebStorageAdapter | undefined;
    expect(() => {
      adapter = new WebStorageAdapter({ indexedDBFactory: undefined });
    }).not.toThrow();
    const save = makeSave(25, 1);
    await expect(adapter!.save("slot", save)).rejects.toThrow(/IndexedDB/i);
    await expect(adapter!.load("slot")).rejects.toThrow(/IndexedDB/i);
    await expect(adapter!.listSlots()).rejects.toThrow(/IndexedDB/i);
  });

  it("abre la BD una vez, crea el objectStore con keyPath slotId y hace CRUD sin aliasing", async () => {
    const mock = createMockIndexedDB();
    const adapter = new WebStorageAdapter({ indexedDBFactory: mock.factory });
    const saveOld = makeSave(25, 1000);
    const saveNew = makeSave(30, 2000);

    await adapter.save("slot-viejo", saveOld);
    await adapter.save("slot-nuevo", saveNew);
    expect(mock.getOpenCalls()).toBe(1);
    expect(mock.createdStores).toEqual([{ name: "slots", keyPath: "slotId" }]);

    saveOld.modifiedVars.intro!.afinidad = 999;
    const loaded = await adapter.load("slot-viejo");
    expect(loaded).not.toBeNull();
    expect(loaded!.modifiedVars.intro!.afinidad).toBe(25);
    loaded!.modifiedVars.intro!.afinidad = 777;
    expect((await adapter.load("slot-viejo"))!.modifiedVars.intro!.afinidad).toBe(25);

    const slots = await adapter.listSlots();
    expect(slots).toEqual([
      { slotId: "slot-nuevo", timestamp: 2000, currentSceneId: "main", ip: 0 },
      { slotId: "slot-viejo", timestamp: 1000, currentSceneId: "main", ip: 0 },
    ]);
    expect(mock.getOpenCalls()).toBe(1);

    await adapter.delete("slot-viejo");
    expect(await adapter.load("slot-viejo")).toBeNull();
    expect(await adapter.listSlots()).toHaveLength(1);

    adapter.close();
    expect(mock.isClosed("kataru-saves")).toBe(true);
    expect(mock.getCloseCalls()).toBe(1);

    // Tras close() la siguiente operación reabre la conexión.
    await adapter.save("slot-tras-close", makeSave(40, 3000));
    expect(mock.getOpenCalls()).toBe(2);
    expect(mock.isClosed("kataru-saves")).toBe(false);
  });

  it("respeta dbName/storeName/version y valida slotId vacío", async () => {
    const mock = createMockIndexedDB();
    const adapter = new WebStorageAdapter({
      indexedDBFactory: mock.factory,
      dbName: "custom-db",
      storeName: "custom-slots",
      version: 2,
    });
    await adapter.save("slot", makeSave(25, 1));
    expect(mock.createdStores).toEqual([{ name: "custom-slots", keyPath: "slotId" }]);

    await expect(adapter.save("", makeSave(25, 1))).rejects.toThrow(TypeError);
    await expect(adapter.load("   ")).rejects.toThrow(TypeError);
    await expect(adapter.delete("")).rejects.toThrow(TypeError);
  });

  it("rechaza la promesa si falla la apertura (onerror) sin colgarse", async () => {
    const mock = createMockIndexedDB({ failOpen: true });
    const adapter = new WebStorageAdapter({ indexedDBFactory: mock.factory });
    await expect(adapter.save("slot", makeSave(25, 1))).rejects.toThrow(/fallo simulado/i);
  });
});

describe("SceneManager: saveTo / loadFrom", () => {
  it("guarda y carga a través de un adaptador de almacenamiento", async () => {
    const adapter = new MemoryStorageAdapter();
    const source = linearManager().manager;
    await source.start();
    await source.advance();
    expect(source.getState().ip).toBe(2);
    expect(source.getStore().get("intro", "valor")).toBe(1);

    const saved = await source.saveTo(adapter, "slot-1");
    expect(saved.currentSceneId).toBe("main");
    expect(saved.ip).toBe(2);
    expect(saved.modifiedVars).toEqual({ intro: { valor: 1 } });

    const target = linearManager().manager;
    await expect(target.loadFrom(adapter, "slot-inexistente")).resolves.toBe(false);
    await expect(target.loadFrom(adapter, "slot-1")).resolves.toBe(true);
    expect(target.getStatus()).toBe("dialogue");
    expect(target.getState().ip).toBe(2);
    expect(target.getStore().get("intro", "valor")).toBe(1);
    expect(target.getBacklog().map((e) => e.text)).toEqual(["Línea 1", "Línea 2"]);
  });
});
