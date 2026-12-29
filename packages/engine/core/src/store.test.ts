import { describe, expect, it, vi } from "vitest";
import { KataruStore } from "./store";
import type { KataruVar, RawStoreState, StoreChangeEvent } from "./types";

function makeStore(): KataruStore {
  const defaults: RawStoreState = {
    intro: {
      afinidad: 10,
      nombre: "Lucía",
      activo: false,
      tieneLlave: true,
    },
    creditos: {
      visto: false,
    },
  };
  return new KataruStore(defaults);
}

describe("KataruStore: lectura y escritura básica", () => {
  it("lee y escribe con get/set y getByQualified/setByQualified", () => {
    const store = makeStore();

    expect(store.get("intro", "afinidad")).toBe(10);
    expect(store.get("intro", "activo")).toBe(false);
    expect(store.getByQualified("intro.nombre")).toBe("Lucía");
    expect(store.has("intro", "afinidad")).toBe(true);
    expect(store.has("intro", "inexistente")).toBe(false);
    expect(store.has("escenaX", "afinidad")).toBe(false);

    store.set("intro", "afinidad", 20);
    expect(store.get("intro", "afinidad")).toBe(20);
    expect(store.getByQualified("intro.afinidad")).toBe(20);

    store.setByQualified("intro.afinidad", 30);
    expect(store.get("intro", "afinidad")).toBe(30);
    expect(store.getByQualified("intro.afinidad")).toBe(30);
  });

  it("clona defaultVariables en el constructor", () => {
    const defaults: RawStoreState = { intro: { afinidad: 10 } };
    const store = new KataruStore(defaults);
    defaults.intro.afinidad = 999;
    expect(store.get("intro", "afinidad")).toBe(10);
  });
});

describe("KataruStore: proxy de 2 niveles", () => {
  it("lee primitivos puros y respeta falsy/=== false", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    const afinidad = proxy.intro.afinidad.get();
    expect(typeof afinidad).toBe("number");
    expect(afinidad).toBe(10);
    expect(afinidad as number).toBe(10);

    const activo = proxy.intro.activo.get();
    expect(typeof activo).toBe("boolean");
    expect(activo === false).toBe(true);
    let entro = false;
    if (activo) {
      entro = true;
    }
    expect(entro).toBe(false);

    const nombre = proxy.intro.nombre.get();
    expect(typeof nombre).toBe("string");
    expect(nombre).toBe("Lucía");
  });

  it("reutiliza la misma instancia de wrapper y de proxy por escena", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    expect(proxy.intro.afinidad).toBe(proxy.intro.afinidad);
    expect(proxy.intro.afinidad).toBe(proxy.intro.afinidad);
    expect(proxy.intro).toBe(proxy.intro);
    expect(Object.isFrozen(proxy.intro.afinidad)).toBe(true);
  });

  it("escribe variables a través del proxy", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    proxy.intro.afinidad.set(25);
    expect(proxy.intro.afinidad.get()).toBe(25);
    expect(store.get("intro", "afinidad")).toBe(25);

    proxy.creditos.visto.set(true);
    expect(store.getByQualified("creditos.visto")).toBe(true);
  });
});

describe("KataruStore: validación de runtime", () => {
  it("rechaza tipos incorrectos y NaN", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    expect(() => store.set("intro", "afinidad", "20")).toThrow(TypeError);
    expect(() => store.set("intro", "afinidad", Number.NaN)).toThrow(TypeError);
    expect(() => store.set("intro", "nombre", 42)).toThrow(TypeError);
    expect(() => store.set("intro", "activo", 0)).toThrow(TypeError);
    expect(() =>
      (proxy.intro.afinidad as KataruVar<number>).set("20" as unknown as number),
    ).toThrow(TypeError);
    expect(() => store.setByQualified("intro.afinidad", Number.NaN)).toThrow(TypeError);

    // El estado no cambió tras los rechazos.
    expect(store.get("intro", "afinidad")).toBe(10);
  });

  it("lanza TypeError en escenas/variables inexistentes y nombres cualificados inválidos", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    expect(() => store.get("escenaX", "afinidad")).toThrow(TypeError);
    expect(() => store.get("intro", "inexistente")).toThrow(TypeError);
    expect(() => store.getByQualified("intro.inexistente")).toThrow(TypeError);
    expect(() => store.getByQualified("intro")).toThrow(TypeError);
    expect(() => store.getByQualified("a.b.c")).toThrow(TypeError);
    expect(() => store.set("escenaX", "afinidad", 1)).toThrow(TypeError);
    expect(() => store.setByQualified("intro.inexistente", 1)).toThrow(TypeError);
    expect(() => proxy.escenaX).toThrow(TypeError);
    expect(() => proxy.intro.inexistente).toThrow(TypeError);
  });

  it("siempre lanza TypeError al asignar o eliminar directamente en el proxy", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    expect(() => {
      (proxy.intro as unknown as Record<string, unknown>).afinidad = 20;
    }).toThrow(TypeError);
    expect(() => {
      (proxy.intro as unknown as Record<string, unknown>)["afinidad"] = 20;
    }).toThrow(TypeError);
    expect(() => {
      (proxy as unknown as Record<string, unknown>)["intro"] = {};
    }).toThrow(TypeError);
    expect(() => {
      delete (proxy.intro as unknown as Record<string, unknown>)["afinidad"];
    }).toThrow(TypeError);
    expect(() => {
      delete (proxy as unknown as Record<string, unknown>)["intro"];
    }).toThrow(TypeError);

    // El estado no cambió.
    expect(store.get("intro", "afinidad")).toBe(10);
  });

  it("todo error de asignación directa menciona .set(valor)", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    try {
      (proxy.intro as unknown as Record<string, unknown>).afinidad = 20;
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).message).toContain(".set(");
    }
  });
});

describe("KataruStore: inspección segura del proxy", () => {
  it("typeof es object y 'then'/'Symbol.toStringTag' devuelven undefined", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    expect(typeof proxy).toBe("object");
    expect((proxy as unknown as Record<PropertyKey, unknown>)["then"]).toBeUndefined();
    expect(
      (proxy.intro as unknown as Record<PropertyKey, unknown>)["then"],
    ).toBeUndefined();
    expect(
      (proxy as unknown as Record<PropertyKey, unknown>)[Symbol.toStringTag],
    ).toBeUndefined();
    expect(
      (proxy.intro as unknown as Record<PropertyKey, unknown>)[Symbol.toStringTag],
    ).toBeUndefined();
  });

  it("Object.keys y console.log no lanzan", () => {
    const store = makeStore();
    const proxy = store.createSceneProxy();

    expect(Object.keys(proxy)).toEqual(["intro", "creditos"]);
    expect(Object.keys(proxy.intro).sort()).toEqual(
      ["activo", "afinidad", "nombre", "tieneLlave"].sort(),
    );
    expect("afinidad" in proxy.intro).toBe(true);
    expect("inexistente" in proxy.intro).toBe(false);
    expect("intro" in proxy).toBe(true);

    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(() => console.log(proxy)).not.toThrow();
      expect(() => console.log(proxy.intro)).not.toThrow();
      expect(() => console.log(proxy.intro.afinidad)).not.toThrow();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("KataruStore: dirtyKeys y getDirtyVariables", () => {
  it("agrega al mutar y elimina al revertir al valor por defecto", () => {
    const store = makeStore();

    expect(store.getDirtyKeys().size).toBe(0);
    expect(store.getDirtyVariables()).toEqual({});

    store.set("intro", "afinidad", 15);
    store.set("creditos", "visto", true);
    expect(Array.from(store.getDirtyKeys()).sort()).toEqual(
      ["creditos.visto", "intro.afinidad"].sort(),
    );
    expect(store.getDirtyVariables()).toEqual({
      intro: { afinidad: 15 },
      creditos: { visto: true },
    });

    store.set("intro", "afinidad", 10);
    expect(store.has("x", "y")).toBe(false);
    expect(store.getDirtyKeys().has("intro.afinidad")).toBe(false);
    expect(store.getDirtyVariables()).toEqual({ creditos: { visto: true } });

    store.set("creditos", "visto", false);
    expect(store.getDirtyKeys().size).toBe(0);
    expect(store.getDirtyVariables()).toEqual({});
  });

  it("getDirtyKeys devuelve una copia y no expone el set interno", () => {
    const store = makeStore();
    store.set("intro", "afinidad", 15);
    const dirty = store.getDirtyKeys() as Set<string>;
    dirty.clear();
    dirty.add("intro.nombre");
    expect(store.getDirtyKeys().has("intro.afinidad")).toBe(true);
    expect(store.getDirtyKeys().has("intro.nombre")).toBe(false);
  });
});

describe("KataruStore: snapshots", () => {
  it("getSnapshot devuelve un clon plano sin aliasing ni Proxies", () => {
    const store = makeStore();
    store.set("intro", "afinidad", 25);

    const snapshot = store.getSnapshot();
    expect(snapshot).toEqual({
      intro: { afinidad: 25, nombre: "Lucía", activo: false, tieneLlave: true },
      creditos: { visto: false },
    });
    // Serializable en JSON puro.
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(Object.getPrototypeOf(snapshot)).toBe(Object.prototype);

    snapshot.intro.afinidad = 999;
    snapshot.intro.nueva = "x";
    delete snapshot.creditos.visto;
    expect(store.get("intro", "afinidad")).toBe(25);
    expect(store.has("intro", "nueva")).toBe(false);
    expect(store.get("creditos", "visto")).toBe(false);

    // Un segundo snapshot también es independiente.
    const snapshot2 = store.getSnapshot();
    snapshot.intro.afinidad = 1000;
    expect(snapshot2.intro.afinidad).toBe(25);
  });

  it("restoreSnapshot restaura valores, recalcula dirtyKeys y notifica reset", () => {
    const store = makeStore();
    const saved = store.getSnapshot();

    const events: StoreChangeEvent[] = [];
    store.subscribe((event) => events.push(event));

    store.set("intro", "afinidad", 40);
    store.set("intro", "nombre", "Otra");
    expect(store.getDirtyKeys().size).toBe(2);
    events.length = 0;

    store.restoreSnapshot(saved);
    expect(store.get("intro", "afinidad")).toBe(10);
    expect(store.get("intro", "nombre")).toBe("Lucía");
    expect(store.getDirtyKeys().size).toBe(0);
    expect(store.getDirtyVariables()).toEqual({});
    expect(events).toEqual([{ kind: "reset" }]);
  });

  it("restoreSnapshot rechaza tipos incompatibles sin mutar el estado", () => {
    const store = makeStore();
    store.set("intro", "afinidad", 25);

    expect(() =>
      store.restoreSnapshot({
        intro: { afinidad: "diez" as unknown as number, nombre: "Otra" },
      }),
    ).toThrow(TypeError);
    // El estado previo permanece intacto.
    expect(store.get("intro", "afinidad")).toBe(25);
    expect(store.get("intro", "nombre")).toBe("Lucía");
    expect(store.getDirtyKeys().has("intro.afinidad")).toBe(true);
  });

  it("restoreSnapshot ignora claves inexistentes en defaultVariables", () => {
    const store = makeStore();
    store.restoreSnapshot({
      intro: { afinidad: 22, varVieja: 1 },
      escenaVieja: { x: 1 },
    } as unknown as RawStoreState);
    expect(store.get("intro", "afinidad")).toBe(22);
    expect(store.getDirtyVariables()).toEqual({ intro: { afinidad: 22 } });
  });
});

describe("KataruStore: applyDifferentialSave", () => {
  it("aplica modificadas, conserva nuevas en default e ignora obsoletas", () => {
    const store = makeStore();
    const events: StoreChangeEvent[] = [];
    store.subscribe((event) => events.push(event));

    const dirtyFromOldVersion: RawStoreState = {
      intro: { afinidad: 25, varEliminada: 5 },
      escenaEliminada: { x: 1 },
    };

    expect(() => store.applyDifferentialSave(dirtyFromOldVersion)).not.toThrow();

    expect(store.get("intro", "afinidad")).toBe(25);
    // Variables nuevas de esta versión permanecen en su valor por defecto.
    expect(store.get("intro", "nombre")).toBe("Lucía");
    expect(store.get("intro", "activo")).toBe(false);
    expect(store.has("intro", "varEliminada")).toBe(false);
    expect(store.get("creditos", "visto")).toBe(false);
    expect(store.getDirtyVariables()).toEqual({ intro: { afinidad: 25 } });
    expect(events).toEqual([{ kind: "reset" }]);
  });

  it("ignora en silencio datos viejos con tipo incompatible", () => {
    const store = makeStore();
    store.applyDifferentialSave({
      intro: {
        afinidad: "texto viejo" as unknown as number,
        nombre: 123 as unknown as string,
        activo: "si" as unknown as boolean,
      },
    });

    // Regla documentada: el dato incompatible se descarta y queda el default.
    expect(store.get("intro", "afinidad")).toBe(10);
    expect(store.get("intro", "nombre")).toBe("Lucía");
    expect(store.get("intro", "activo")).toBe(false);
    expect(store.getDirtyKeys().size).toBe(0);
  });

  it("recalcula dirtyKeys respecto a defaultVariables", () => {
    const store = makeStore();
    store.set("creditos", "visto", true);
    expect(store.getDirtyKeys().size).toBe(1);

    // El guardado no incluye creditos.visto: vuelve al default y deja de estar sucio.
    store.applyDifferentialSave({ intro: { afinidad: 10 } });
    expect(store.get("creditos", "visto")).toBe(false);
    expect(store.getDirtyKeys().size).toBe(0);
  });
});

describe("KataruStore: subscribe", () => {
  it("notifica solo en cambios reales y permite desuscribirse", () => {
    const store = makeStore();
    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((event) => events.push(event));

    store.set("intro", "afinidad", 10); // mismo valor: no notifica
    expect(events).toEqual([]);

    store.set("intro", "afinidad", 20);
    expect(events).toEqual([
      {
        kind: "set",
        sceneId: "intro",
        varName: "afinidad",
        qualifiedName: "intro.afinidad",
        value: 20,
        previousValue: 10,
      },
    ]);

    unsubscribe();
    unsubscribe(); // idempotente
    store.set("intro", "afinidad", 30);
    expect(events).toHaveLength(1);
    expect(store.get("intro", "afinidad")).toBe(30);
  });

  it("notifica reset en restoreSnapshot y applyDifferentialSave", () => {
    const store = makeStore();
    const events: StoreChangeEvent[] = [];
    store.subscribe((event) => events.push(event));

    store.restoreSnapshot(store.getSnapshot());
    store.applyDifferentialSave({});
    expect(events).toEqual([{ kind: "reset" }, { kind: "reset" }]);
  });

  it("varios suscriptores reciben el evento", () => {
    const store = makeStore();
    const first = vi.fn();
    const second = vi.fn();
    const unsubFirst = store.subscribe(first);
    store.subscribe(second);

    store.set("intro", "afinidad", 11);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubFirst();
    store.set("intro", "afinidad", 12);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });
});
