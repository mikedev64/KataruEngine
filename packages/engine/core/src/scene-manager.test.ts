import { describe, expect, it, vi } from "vitest";
import introRaw from "../../../../tests/fixtures/basic/intro.katc?raw";
import { evaluateExpr, interpolateText, resolveExtPath } from "./evaluator";
import type { EvalContext } from "./evaluator";
import { SceneManager } from "./scene-manager";
import type { KataruProps, SceneManagerOptions } from "./scene-manager";
import { KataruStore } from "./store";
import type { KatcExpr, KatcScene, StoryManifest } from "./types";
import {
  KATARU_UI_FRAME,
  KATARU_UI_WIDGET,
  createWidgetUI,
  isUIFrame,
  isUIWidget,
  type ChoiceFramePayload,
  type DialogueFramePayload,
  type UIPayload,
} from "./ui-bridge";

const introScene = JSON.parse(introRaw) as KatcScene;

const creditosScene: KatcScene = {
  sceneId: "creditos",
  strings: ["lucia", "Fin."],
  instructions: [[1, 0, 1]],
};

const manifest: StoryManifest = {
  entrySceneId: "intro",
  defaultVariables: { intro: { afinidad: 10 } },
  characters: {
    lucia: { name: "Lucía", props: { color: "#38bdf8" } },
  },
  assets: {
    bg_estudio: { type: "image", path: "assets/bg/estudio.webp" },
  },
  graph: {
    intro: { url: "./history/intro.katc", nextScenes: ["creditos"] },
    creditos: { url: "./history/creditos.katc", nextScenes: [] },
  },
};

function makeManager(
  overrides: Partial<SceneManagerOptions> = {},
): { manager: SceneManager; frames: UIPayload[]; ended: ReturnType<typeof vi.fn> } {
  const frames: UIPayload[] = [];
  const ended = vi.fn();
  const manager = new SceneManager({
    manifest,
    scenes: { intro: introScene, creditos: creditosScene },
    onRenderUI: (payload) => frames.push(payload),
    onEnd: ended,
    ...overrides,
  });
  return { manager, frames, ended };
}

function makeScene(overrides: Partial<KatcScene> = {}): KatcScene {
  return {
    sceneId: "intro",
    strings: [],
    instructions: [],
    ...overrides,
  };
}

describe("SceneManager: fixture dorado intro.katc", () => {
  it("recorrido con afinidad por defecto (10): solo una opción visible y finaliza", async () => {
    const { manager, frames, ended } = makeManager();
    const store = manager.getStore();
    const sumarPuntos = vi.fn(async (_props: KataruProps, ...args: unknown[]) => {
      const puntos = args[0] as number;
      expect(puntos).toBe(5);
    });
    manager.registerFunction("sumarPuntos", sumarPuntos);

    expect(manager.getStatus()).toBe("idle");
    expect(manager.getStore()).toBe(store);

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    const dialogue = frames[0] as DialogueFramePayload;
    expect(dialogue.$$typeof).toBe(KATARU_UI_FRAME);
    expect(dialogue.kind).toBe("DIALOGUE");
    expect(dialogue.sceneId).toBe("intro");
    expect(dialogue.ip).toBe(0);
    expect(dialogue.characterId).toBe("lucia");
    expect(dialogue.speakerName).toBe("Lucía");
    expect(dialogue.speakerColor).toBe("#38bdf8");
    expect(dialogue.rawText).toBe("Hola, mundo.");
    expect(dialogue.text).toBe("Hola, mundo.");

    // ip 1: When afinidad >= 10 se cumple (10 >= 10) → ip 2 Call sumarPuntos(5).
    await manager.advance();
    expect(sumarPuntos).toHaveBeenCalledTimes(1);
    // ip 3: Choice. "Salir" exige afinidad >= 20 (falso con 10): solo queda "Seguir".
    expect(manager.getStatus()).toBe("choice");
    const choice = manager.getState().currentPayload as ChoiceFramePayload;
    expect(choice.$$typeof).toBe(KATARU_UI_FRAME);
    expect(choice.kind).toBe("CHOICE");
    expect(choice.options).toEqual([{ index: 0, label: "Seguir", targetIp: 4 }]);

    await manager.selectChoice(0);
    expect(manager.getStatus()).toBe("dialogue");
    const frame2 = frames[2] as DialogueFramePayload;
    expect(frame2.kind).toBe("DIALOGUE");
    expect(frame2.text).toBe("Vamos.");
    expect(frame2.ip).toBe(4);

    await manager.advance();
    // ip 5: JUMP_IP 7 → fin de instrucciones.
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getState().currentPayload).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("recorrido con afinidad 25: Call async muta el store, Choice con índices originales y salto a creditos", async () => {
    const { manager, frames, ended } = makeManager();
    const store = manager.getStore();
    store.set("intro", "afinidad", 25);

    const sumarPuntos = vi.fn(async (props: KataruProps, ...args: unknown[]) => {
      const puntos = args[0] as number;
      await Promise.resolve();
      const actual = props.scene.intro.afinidad.get() as number;
      props.scene.intro.afinidad.set(actual + puntos);
    });
    manager.registerFunction("sumarPuntos", sumarPuntos);

    await manager.start();
    await manager.advance();
    expect(sumarPuntos).toHaveBeenCalledTimes(1);
    expect(store.get("intro", "afinidad")).toBe(30);

    expect(manager.getStatus()).toBe("choice");
    const choice = manager.getState().currentPayload as ChoiceFramePayload;
    expect(choice.options).toEqual([
      { index: 0, label: "Seguir", targetIp: 4 },
      { index: 1, label: "Salir", targetIp: 6 },
    ]);

    // advance() en choice es no-op seguro.
    const before = manager.getState();
    await manager.advance();
    const after = manager.getState();
    expect(after.status).toBe("choice");
    expect(after.ip).toBe(before.ip);
    expect(after.currentPayload).toBe(before.currentPayload);

    // Elegir la opción original índice 1 ("Salir") → JUMP creditos.
    await manager.selectChoice(1);
    expect(manager.getStatus()).toBe("dialogue");
    const frame = frames[frames.length - 1] as DialogueFramePayload;
    expect(frame.kind).toBe("DIALOGUE");
    expect(frame.sceneId).toBe("creditos");
    expect(frame.text).toBe("Fin.");

    await manager.advance();
    expect(manager.getStatus()).toBe("ended");
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("Call asíncrono que muta el store e interpola ${afinidad}", async () => {
    const scene = makeScene({
      strings: ["sumar", "lucia", "intro.afinidad", "Afinidad: ${afinidad}"],
      instructions: [
        [2, 0, [["lit", 5]]],
        [1, 1, 3],
      ],
    });
    const localManifest: StoryManifest = {
      ...manifest,
      defaultVariables: { intro: { afinidad: 10 } },
      graph: { intro: { url: "./history/intro.katc", nextScenes: [] } },
    };
    const frames: UIPayload[] = [];
    const manager = new SceneManager({
      manifest: localManifest,
      scenes: { intro: scene },
      functions: {
        sumar: async (props: KataruProps, ...args: unknown[]) => {
          await Promise.resolve();
          const puntos = args[0] as number;
          const actual = props.scene.intro.afinidad.get() as number;
          props.scene.intro.afinidad.set(actual + puntos);
        },
      },
      onRenderUI: (payload) => frames.push(payload),
    });

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    expect(manager.getStore().get("intro", "afinidad")).toBe(15);
    const frame = frames[0] as DialogueFramePayload;
    expect(frame.rawText).toBe("Afinidad: ${afinidad}");
    expect(frame.text).toBe("Afinidad: 15");
  });
});

describe("SceneManager: bucles Repeat While / Repeat Until", () => {
  it("Repeat While ejecuta el cuerpo hasta que la condición es falsa", async () => {
    const scene = makeScene({
      strings: ["incrementar", "intro.contador"],
      instructions: [
        [4, ["bin", "<", ["var", 1], ["lit", 3]], 3],
        [2, 0, []],
        [6, 0],
      ],
    });
    const localManifest: StoryManifest = {
      ...manifest,
      defaultVariables: { intro: { contador: 0 } },
      characters: {},
      graph: { intro: { url: "./intro.katc", nextScenes: [] } },
    };
    const manager = new SceneManager({
      manifest: localManifest,
      scenes: { intro: scene },
      functions: {
        incrementar: (props: KataruProps) => {
          const actual = props.scene.intro.contador.get() as number;
          props.scene.intro.contador.set(actual + 1);
        },
      },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getStore().get("intro", "contador")).toBe(3);
  });

  it("Repeat Until usa [4, ['un','!',cond], after] + JUMP_IP", async () => {
    const scene = makeScene({
      strings: ["incrementar", "intro.contador"],
      instructions: [
        [4, ["un", "!", ["bin", ">=", ["var", 1], ["lit", 3]]], 3],
        [2, 0, []],
        [6, 0],
      ],
    });
    const localManifest: StoryManifest = {
      ...manifest,
      defaultVariables: { intro: { contador: 0 } },
      characters: {},
      graph: { intro: { url: "./intro.katc", nextScenes: [] } },
    };
    const manager = new SceneManager({
      manifest: localManifest,
      scenes: { intro: scene },
      functions: {
        incrementar: (props: KataruProps) => {
          const actual = props.scene.intro.contador.get() as number;
          props.scene.intro.contador.set(actual + 1);
        },
      },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("ended");
    expect(manager.getStore().get("intro", "contador")).toBe(3);
  });
});

describe("Evaluador", () => {
  const store = new KataruStore({
    intro: { afinidad: 10, nombre: "Lucía", activo: false, bandera: true },
  });
  const strings = ["intro.afinidad", "intro.nombre", "ext.valor", "texto", "ho", "la", "dos"];
  const baseCtx: EvalContext = { strings, store, extContext: { ext: { valor: 7 } } };

  function ev(expr: KatcExpr, ctx: EvalContext = baseCtx): unknown {
    return evaluateExpr(expr, ctx);
  }

  it("evalúa literales, strings, variables y externas", () => {
    expect(ev(["lit", 10])).toBe(10);
    expect(ev(["lit", true])).toBe(true);
    expect(ev(["str", 3])).toBe("texto");
    expect(ev(["var", 0])).toBe(10);
    expect(ev(["ext", 2])).toBe(7);
    expect(ev(["ext", 2], { ...baseCtx, extContext: undefined })).toBeUndefined();
  });

  it("evalúa todos los operadores", () => {
    expect(ev(["un", "!", ["lit", false]])).toBe(true);
    expect(ev(["un", "-", ["lit", 5]])).toBe(-5);
    expect(ev(["bin", "||", ["lit", false], ["lit", true]])).toBe(true);
    expect(ev(["bin", "&&", ["lit", true], ["lit", false]])).toBe(false);
    expect(ev(["bin", "==", ["lit", 2], ["lit", 2]])).toBe(true);
    expect(ev(["bin", "!=", ["lit", 2], ["lit", 3]])).toBe(true);
    expect(ev(["bin", "<", ["lit", 2], ["lit", 3]])).toBe(true);
    expect(ev(["bin", "<=", ["lit", 2], ["lit", 2]])).toBe(true);
    expect(ev(["bin", ">", ["lit", 3], ["lit", 2]])).toBe(true);
    expect(ev(["bin", ">=", ["lit", 3], ["lit", 3]])).toBe(true);
    expect(ev(["bin", "+", ["lit", 2], ["lit", 3]])).toBe(5);
  });

  it("evalúa + para strings solo en (string, string) y operadores numéricos", () => {
    expect(ev(["bin", "+", ["str", 4], ["str", 5]])).toBe("hola");
    expect(ev(["bin", "-", ["lit", 5], ["lit", 2]])).toBe(3);
    expect(ev(["bin", "*", ["lit", 3], ["lit", 4]])).toBe(12);
    expect(ev(["bin", "/", ["lit", 8], ["lit", 2]])).toBe(4);
    expect(ev(["bin", "%", ["lit", 7], ["lit", 4]])).toBe(3);
  });

  it("hace cortocircuito en || y &&", () => {
    // Lado derecho inválido: si se evaluara, lanzaría TypeError.
    const invalido: KatcExpr = ["bin", "+", ["str", 3], ["lit", 1]];
    expect(ev(["bin", "||", ["lit", true], invalido])).toBe(true);
    expect(ev(["bin", "&&", ["lit", false], invalido])).toBe(false);

    // Cuando el derecho decide, sí se evalúa.
    expect(ev(["bin", "||", ["lit", false], ["lit", true]])).toBe(true);
    expect(ev(["bin", "&&", ["lit", true], ["lit", true]])).toBe(true);

    // Verificación con getter externo que explota.
    let accedido = false;
    const extContext = {
      boom: undefined as unknown,
    };
    Object.defineProperty(extContext, "boom", {
      enumerable: true,
      get() {
        accedido = true;
        throw new Error("no debe evaluarse");
      },
    });
    const ctx: EvalContext = {
      strings: ["boom", "dos"],
      store,
      extContext: extContext as Record<string, unknown>,
    };
    expect(ev(["bin", "||", ["lit", true], ["ext", 0]], ctx)).toBe(true);
    expect(ev(["bin", "&&", ["lit", false], ["ext", 0]], ctx)).toBe(false);
    expect(accedido).toBe(false);
  });

  it("lanza TypeError en operandos inválidos", () => {
    expect(() => ev(["bin", "+", ["str", 3], ["lit", 1]])).toThrow(TypeError);
    expect(() => ev(["un", "-", ["str", 3]])).toThrow(TypeError);
    expect(() => ev(["bin", "<", ["lit", 1], ["str", 6]])).toThrow(TypeError);
    expect(() => ev(["bin", "-", ["lit", true], ["lit", 1]])).toThrow(TypeError);
    expect(() => ev(["bin", ">=", ["lit", 1], ["lit", "2" as unknown as number]])).toThrow(
      TypeError,
    );
  });

  it("lanza RangeError si el índice de string está fuera de rango", () => {
    expect(() => ev(["str", 99])).toThrow(RangeError);
    expect(() => ev(["var", -1])).toThrow(RangeError);
    expect(() => ev(["ext", 99])).toThrow(RangeError);
  });

  it("resolveExtPath bloquea claves peligrosas y segmentos no-objeto", () => {
    const ctx = JSON.parse(
      '{"jugador":{"tieneLlave":true},"__proto__":{"x":1},"constructor":{"prototype":{"y":2}}}',
    ) as Record<string, unknown>;
    expect(resolveExtPath(ctx, "jugador.tieneLlave")).toBe(true);
    expect(resolveExtPath(ctx, "__proto__.x")).toBeUndefined();
    expect(resolveExtPath(ctx, "constructor.prototype.y")).toBeUndefined();
    expect(resolveExtPath(ctx, "jugador.prototype")).toBeUndefined();
    expect(resolveExtPath({ jugador: null }, "jugador.tieneLlave")).toBeUndefined();
    expect(resolveExtPath({ jugador: 5 }, "jugador.tieneLlave")).toBeUndefined();
    expect(resolveExtPath(undefined, "jugador.tieneLlave")).toBeUndefined();
  });
});

describe("Interpolación de texto", () => {
  const store = new KataruStore({
    intro: { afinidad: 10, nombre: "Lucía", activo: false },
  });

  function interp(template: string): string {
    return interpolateText(template, {
      sceneId: "intro",
      store,
      extContext: { jugador: { nombre: "Ana" } },
    });
  }

  it("resuelve variable local, cualificada y externa", () => {
    expect(interp("Hola ${nombre}")).toBe("Hola Lucía");
    expect(interp("Afinidad ${intro.afinidad}")).toBe("Afinidad 10");
    expect(interp("Jugador ${jugador.nombre}")).toBe("Jugador Ana");
    expect(interp("${nombre} y ${intro.afinidad}")).toBe("Lucía y 10");
    expect(interp("${ activo }")).toBe("false");
    expect(interp("${nombre }")).toBe("Lucía");
  });

  it("soporta escapes \\${...} y \\\\${...}", () => {
    expect(interp("Literal \\${nombre}")).toBe("Literal ${nombre}");
    expect(interp("Barra \\\\${nombre}")).toBe("Barra \\Lucía");
    expect(interp("\\${a} y ${nombre}")).toBe("${a} y Lucía");
  });

  it("deja intacto el placeholder no resuelto", () => {
    expect(interp("Hola ${noExiste}")).toBe("Hola ${noExiste}");
    expect(interp("Hola ${otra.inexistente}")).toBe("Hola ${otra.inexistente}");
    expect(interp("Hola ${ext.no.existe}")).toBe("Hola ${ext.no.existe}");
    expect(interp("Sin cerrar ${nombre")).toBe("Sin cerrar ${nombre");
  });
});

describe("Sellos Symbol de UI", () => {
  it("createWidgetUI lleva KATARU_UI_WIDGET y los type guards fallan tras JSON", () => {
    const widget = createWidgetUI("inventario", { abierto: true });
    expect(widget.$$typeof).toBe(KATARU_UI_WIDGET);
    expect(isUIWidget(widget)).toBe(true);
    expect(isUIFrame(widget)).toBe(false);

    const widgetClonado = JSON.parse(JSON.stringify(widget)) as unknown;
    expect(isUIWidget(widgetClonado)).toBe(false);
    expect(isUIFrame(widgetClonado)).toBe(false);

    const frame: DialogueFramePayload = {
      $$typeof: KATARU_UI_FRAME,
      kind: "DIALOGUE",
      sceneId: "intro",
      ip: 0,
      characterId: "lucia",
      speakerName: "Lucía",
      speakerColor: "#38bdf8",
      text: "Hola",
      rawText: "Hola",
    };
    expect(isUIFrame(frame)).toBe(true);
    expect(isUIWidget(frame)).toBe(false);

    const frameClonado = JSON.parse(JSON.stringify(frame)) as unknown;
    expect(isUIFrame(frameClonado)).toBe(false);
    expect(isUIWidget(frameClonado)).toBe(false);
    expect(KATARU_UI_FRAME).not.toBe(KATARU_UI_WIDGET);
  });
});

describe("SceneManager: widgets, Call, jump y errores", () => {
  function widgetManifest(): StoryManifest {
    return {
      ...manifest,
      defaultVariables: { intro: { afinidad: 10 } },
      graph: {
        intro: { url: "./history/intro.katc", nextScenes: ["creditos"] },
        creditos: { url: "./history/creditos.katc", nextScenes: [] },
      },
    };
  }

  it("Call que devuelve widget pausa en 'widget' y closeWidget reanuda en ip + 1", async () => {
    const scene = makeScene({
      strings: ["abrir", "lucia", "Después del widget"],
      instructions: [
        [2, 0, []],
        [1, 1, 2],
      ],
    });
    const frames: UIPayload[] = [];
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene, creditos: creditosScene },
      functions: {
        abrir: () => createWidgetUI("inventario", { items: 3 }),
      },
      onRenderUI: (payload) => frames.push(payload),
    });

    await manager.start();
    expect(manager.getStatus()).toBe("widget");
    const widget = manager.getState().currentPayload;
    expect(isUIWidget(widget)).toBe(true);
    expect(widget).toMatchObject({ widgetId: "inventario", props: { items: 3 } });
    expect(frames).toHaveLength(1);

    // advance() en widget es no-op.
    await manager.advance();
    expect(manager.getStatus()).toBe("widget");
    expect(frames).toHaveLength(1);

    await manager.closeWidget();
    expect(manager.getStatus()).toBe("dialogue");
    const frame = frames[1] as DialogueFramePayload;
    expect(frame.kind).toBe("DIALOGUE");
    expect(frame.text).toBe("Después del widget");
    expect(frame.ip).toBe(1);

    await manager.closeWidget(); // no-op fuera de widget
    await manager.advance();
    expect(manager.getStatus()).toBe("ended");
  });

  it("widget con props.novel.jump() salta al cerrar el widget", async () => {
    const scene = makeScene({
      strings: ["abrir", "lucia", "No se muestra"],
      instructions: [
        [2, 0, []],
        [1, 1, 2],
      ],
    });
    const frames: UIPayload[] = [];
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene, creditos: creditosScene },
      functions: {
        abrir: (props: KataruProps) => {
          props.novel.jump("creditos");
          return createWidgetUI("inventario");
        },
      },
      onRenderUI: (payload) => frames.push(payload),
    });

    await manager.start();
    expect(manager.getStatus()).toBe("widget");
    expect(isUIWidget(manager.getState().currentPayload)).toBe(true);

    await manager.closeWidget();
    expect(manager.getStatus()).toBe("dialogue");
    const frame = frames[frames.length - 1] as DialogueFramePayload;
    expect(frame.sceneId).toBe("creditos");
    expect(frame.text).toBe("Fin.");

    await manager.advance();
    expect(manager.getStatus()).toBe("ended");
  });

  it("props.novel.jump() directo dentro de Call salta sin pausa", async () => {
    const scene = makeScene({
      strings: ["saltar", "lucia", "No se muestra"],
      instructions: [
        [2, 0, []],
        [1, 1, 2],
      ],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene, creditos: creditosScene },
      functions: {
        saltar: (props: KataruProps) => {
          expect(props.novel.currentScene).toBe("intro");
          props.novel.jump("creditos");
        },
      },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    const payload = manager.getState().currentPayload as DialogueFramePayload;
    expect(payload.sceneId).toBe("creditos");
    expect(payload.text).toBe("Fin.");
  });

  it("novel.jump() fuera del Call lanza Error y props.characters está congelado", async () => {
    let escapedNovel: KataruProps["novel"] | undefined;
    let charactersFrozen = false;
    let propsFrozen = false;
    const scene = makeScene({
      strings: ["guardar"],
      instructions: [[2, 0, []]],
    });
    const localManifest = widgetManifest();
    const manager = new SceneManager({
      manifest: localManifest,
      scenes: { intro: scene },
      functions: {
        guardar: (props: KataruProps) => {
          escapedNovel = props.novel;
          charactersFrozen = Object.isFrozen(props.characters);
          propsFrozen = Object.isFrozen(props.characters.lucia?.props ?? {});
          expect(() => {
            (props.characters.lucia as { name: string }).name = "Otro";
          }).toThrow(TypeError);
        },
      },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("ended");
    expect(escapedNovel).toBeDefined();
    expect(charactersFrozen).toBe(true);
    expect(propsFrozen).toBe(true);
    expect(() => escapedNovel?.jump("creditos")).toThrow(Error);
    // La copia original del manifest no se congeló.
    localManifest.characters.lucia!.name = "Lucía";
  });

  it("Choice sin opciones visibles lanza Error", async () => {
    const scene = makeScene({
      strings: ["Siempre falsa"],
      instructions: [[5, [[0, ["lit", false], 1]]]],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene },
    });

    await expect(manager.start()).rejects.toThrow(/sin opciones visibles/i);
  });

  it("selectChoice inválido lanza Error", async () => {
    const scene = makeScene({
      strings: ["Opción"],
      instructions: [[5, [[0, null, 1]]]],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("choice");
    await expect(manager.selectChoice(99)).rejects.toThrow(Error);
    await expect(manager.selectChoice(-1)).rejects.toThrow(Error);
    expect(manager.getStatus()).toBe("choice");
  });

  it("selectChoice usa el índice original de la opción aunque haya anteriores ocultas", async () => {
    const scene = makeScene({
      strings: ["Oculta", "Visible"],
      instructions: [[5, [[0, ["lit", false], 1], [1, null, 1]]]],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene },
    });

    await manager.start();
    const payload = manager.getState().currentPayload as ChoiceFramePayload;
    expect(payload.options).toEqual([{ index: 1, label: "Visible", targetIp: 1 }]);
    await expect(manager.selectChoice(0)).rejects.toThrow(Error);
    await manager.selectChoice(1);
    expect(manager.getStatus()).toBe("ended");
  });

  it("función faltante en Call lanza Error", async () => {
    const scene = makeScene({
      strings: ["noExiste"],
      instructions: [[2, 0, []]],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene },
    });

    await expect(manager.start()).rejects.toThrow(/no registrada/i);
  });

  it("maxStepsPerTick corta un bucle infinito con Error descriptivo", async () => {
    const scene = makeScene({
      strings: [],
      instructions: [
        [4, ["lit", true], 2],
        [6, 0],
      ],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene },
      maxStepsPerTick: 100,
    });

    await expect(manager.start()).rejects.toThrow(/límite de 100 pasos|bucle infinito/i);
  });

  it("SceneLoader asíncrono carga escenas y permite saltar entre ellas", async () => {
    const loader = vi.fn(async (sceneId: string): Promise<KatcScene> => {
      await Promise.resolve();
      if (sceneId === "intro") {
        return introScene;
      }
      if (sceneId === "creditos") {
        return creditosScene;
      }
      throw new Error(`escena desconocida: ${sceneId}`);
    });
    const store = new KataruStore(manifest.defaultVariables);
    store.set("intro", "afinidad", 25);
    const frames: UIPayload[] = [];
    const manager = new SceneManager({
      manifest,
      scenes: loader,
      store,
      functions: { sumarPuntos: async () => {} },
      onRenderUI: (payload) => frames.push(payload),
    });

    await manager.start("intro");
    await manager.advance();
    expect(loader).toHaveBeenCalledWith("intro");
    await manager.selectChoice(1);
    expect(loader).toHaveBeenCalledWith("creditos");
    expect(manager.getStatus()).toBe("dialogue");
    const frame = frames[frames.length - 1] as DialogueFramePayload;
    expect(frame.sceneId).toBe("creditos");
    expect(frame.text).toBe("Fin.");
  });

  it("valida escena inexistente en graph, ip negativo y bytecode malformado", async () => {
    const scene = makeScene({
      strings: ["lucia"],
      instructions: [[1, 0, 5]],
    });
    const manager = new SceneManager({
      manifest: widgetManifest(),
      scenes: { intro: scene },
    });

    await expect(manager.start("escenaX")).rejects.toThrow(ReferenceError);
    await expect(manager.start("intro", -1)).rejects.toThrow(RangeError);
    await expect(manager.start("intro", 0)).rejects.toThrow(/fuera de rango/i);
  });

  it("acepta scenes como Map", async () => {
    const map = new Map<string, KatcScene>([
      ["intro", introScene],
      ["creditos", creditosScene],
    ]);
    const store = new KataruStore(manifest.defaultVariables);
    store.set("intro", "afinidad", 10);
    const manager = new SceneManager({
      manifest,
      scenes: map,
      store,
      functions: { sumarPuntos: () => {} },
    });

    await manager.start();
    expect(manager.getStatus()).toBe("dialogue");
    await manager.advance();
    expect(manager.getStatus()).toBe("choice");
  });
});
