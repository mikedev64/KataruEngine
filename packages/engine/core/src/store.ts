import type {
  KataruPrimitive,
  KataruVar,
  RawStoreState,
  SceneVarsProxy,
  StoreChangeEvent,
} from "./types";

type RuntimeType = "string" | "number" | "boolean";

function qualifiedName(sceneId: string, varName: string): string {
  return `${sceneId}.${varName}`;
}

function parseQualifiedName(qualified: string): { sceneId: string; varName: string } {
  if (typeof qualified !== "string") {
    throw new TypeError("El nombre cualificado debe ser un string");
  }
  const parts = qualified.split(".");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
    throw new TypeError(`Nombre cualificado inválido "${qualified}": se esperaba "escena.variable"`);
  }
  return { sceneId: parts[0], varName: parts[1] };
}

function runtimeTypeOf(value: unknown, label: string): RuntimeType {
  const type = typeof value;
  if (type === "string" || type === "boolean") {
    return type;
  }
  if (type === "number") {
    if (Number.isNaN(value as number)) {
      throw new TypeError(`${label}: el valor numérico no puede ser NaN`);
    }
    return "number";
  }
  throw new TypeError(`${label}: se esperaba string | number | boolean y se recibió ${type}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class KataruStore {
  private readonly defaults = new Map<string, Map<string, KataruPrimitive>>();
  private state = new Map<string, Map<string, KataruPrimitive>>();
  private readonly expectedTypes = new Map<string, RuntimeType>();
  private readonly dirtyKeys = new Set<string>();
  private readonly listeners = new Set<(event: StoreChangeEvent) => void>();
  private readonly varWrappers = new Map<string, KataruVar<KataruPrimitive>>();
  private readonly sceneProxies = new Map<
    string,
    Readonly<Record<string, KataruVar<KataruPrimitive>>>
  >();
  private rootProxy: SceneVarsProxy | undefined;

  constructor(defaultVariables: RawStoreState) {
    if (!isPlainObject(defaultVariables)) {
      throw new TypeError("defaultVariables debe ser un objeto plano con variables por escena");
    }

    for (const [sceneId, vars] of Object.entries(defaultVariables)) {
      if (!isPlainObject(vars)) {
        throw new TypeError(`defaultVariables.${sceneId} debe ser un objeto plano`);
      }
      const defaultScene = new Map<string, KataruPrimitive>();
      const stateScene = new Map<string, KataruPrimitive>();
      for (const [varName, rawValue] of Object.entries(vars)) {
        const key = qualifiedName(sceneId, varName);
        const type = runtimeTypeOf(rawValue, `defaultVariables.${key}`);
        const value = rawValue as KataruPrimitive;
        defaultScene.set(varName, value);
        stateScene.set(varName, value);
        this.expectedTypes.set(key, type);
      }
      this.defaults.set(sceneId, defaultScene);
      this.state.set(sceneId, stateScene);
    }
  }

  mergeDefaultVariables(nextDefaults: RawStoreState): void {
    if (!isPlainObject(nextDefaults)) {
      throw new TypeError("defaultVariables debe ser un objeto plano con variables por escena");
    }

    // Validar todo antes de mutar para que un error no deje el store a medias.
    const validated = new Map<
      string,
      Map<string, { type: RuntimeType; value: KataruPrimitive }>
    >();
    for (const [sceneId, vars] of Object.entries(nextDefaults)) {
      if (!isPlainObject(vars)) {
        throw new TypeError(`defaultVariables.${sceneId} debe ser un objeto plano`);
      }
      const sceneVars = new Map<
        string,
        { type: RuntimeType; value: KataruPrimitive }
      >();
      for (const [varName, rawValue] of Object.entries(vars)) {
        const key = qualifiedName(sceneId, varName);
        const type = runtimeTypeOf(rawValue, `defaultVariables.${key}`);
        sceneVars.set(varName, { type, value: rawValue as KataruPrimitive });
      }
      validated.set(sceneId, sceneVars);
    }

    const previousDirty = new Set(this.dirtyKeys);
    const removedKeys: string[] = [];
    let structuralChange = false;

    for (const [sceneId, prevSceneDefaults] of this.defaults) {
      const nextScene = validated.get(sceneId);
      if (nextScene === undefined) {
        structuralChange = true;
        for (const varName of prevSceneDefaults.keys()) {
          removedKeys.push(qualifiedName(sceneId, varName));
        }
        continue;
      }
      for (const varName of prevSceneDefaults.keys()) {
        if (!nextScene.has(varName)) {
          structuralChange = true;
          removedKeys.push(qualifiedName(sceneId, varName));
        }
      }
    }

    const nextDefaultsMap = new Map<string, Map<string, KataruPrimitive>>();
    const nextState = new Map<string, Map<string, KataruPrimitive>>();
    const nextExpectedTypes = new Map<string, RuntimeType>();

    for (const [sceneId, sceneVars] of validated) {
      const defaultsScene = new Map<string, KataruPrimitive>();
      const stateScene = new Map<string, KataruPrimitive>();
      const prevSceneDefaults = this.defaults.get(sceneId);
      const prevSceneState = this.state.get(sceneId);

      if (prevSceneDefaults === undefined) {
        structuralChange = true;
      }

      for (const [varName, { type, value }] of sceneVars) {
        const key = qualifiedName(sceneId, varName);
        defaultsScene.set(varName, value);
        nextExpectedTypes.set(key, type);

        if (prevSceneDefaults === undefined || !prevSceneDefaults.has(varName)) {
          structuralChange = true;
          stateScene.set(varName, value);
          continue;
        }

        if (this.expectedTypes.get(key) !== type) {
          structuralChange = true;
          stateScene.set(varName, value);
          continue;
        }

        const liveValue = prevSceneState?.get(varName);
        stateScene.set(varName, liveValue !== undefined ? liveValue : value);
      }

      nextDefaultsMap.set(sceneId, defaultsScene);
      nextState.set(sceneId, stateScene);
    }

    this.defaults.clear();
    for (const [sceneId, defaultsScene] of nextDefaultsMap) {
      this.defaults.set(sceneId, defaultsScene);
    }
    this.state = nextState;
    this.expectedTypes.clear();
    for (const [key, type] of nextExpectedTypes) {
      this.expectedTypes.set(key, type);
    }
    this.recalculateDirtyKeys();

    for (const key of removedKeys) {
      this.varWrappers.delete(key);
    }

    let dirtyChanged = previousDirty.size !== this.dirtyKeys.size;
    if (!dirtyChanged) {
      for (const key of previousDirty) {
        if (!this.dirtyKeys.has(key)) {
          dirtyChanged = true;
          break;
        }
      }
    }

    if (structuralChange || dirtyChanged) {
      this.emit({ kind: "reset" });
    }
  }

  get(sceneId: string, varName: string): KataruPrimitive {
    const scene = this.state.get(sceneId);
    if (scene === undefined) {
      throw new TypeError(`La escena "${sceneId}" no existe en el store`);
    }
    if (!scene.has(varName)) {
      throw new TypeError(`La variable "${varName}" no existe en la escena "${sceneId}"`);
    }
    return scene.get(varName) as KataruPrimitive;
  }

  getByQualified(qualified: string): KataruPrimitive {
    const { sceneId, varName } = parseQualifiedName(qualified);
    return this.get(sceneId, varName);
  }

  has(sceneId: string, varName: string): boolean {
    return this.state.get(sceneId)?.has(varName) ?? false;
  }

  set(sceneId: string, varName: string, newValue: KataruPrimitive): void {
    const scene = this.state.get(sceneId);
    if (scene === undefined) {
      throw new TypeError(`La escena "${sceneId}" no existe en el store`);
    }
    if (!scene.has(varName)) {
      throw new TypeError(`La variable "${varName}" no existe en la escena "${sceneId}"`);
    }

    const key = qualifiedName(sceneId, varName);
    const actualType = runtimeTypeOf(newValue, key);
    const expectedType = this.expectedTypes.get(key);
    if (expectedType !== undefined && actualType !== expectedType) {
      throw new TypeError(
        `Tipo inválido para "${key}": se esperaba ${expectedType} y se recibió ${actualType}`,
      );
    }

    const previous = scene.get(varName) as KataruPrimitive;
    if (Object.is(previous, newValue)) {
      return;
    }

    scene.set(varName, newValue);
    this.updateDirtyKey(sceneId, varName, newValue);
    this.emit({
      kind: "set",
      sceneId,
      varName,
      qualifiedName: key,
      value: newValue,
      previousValue: previous,
    });
  }

  setByQualified(qualified: string, newValue: KataruPrimitive): void {
    const { sceneId, varName } = parseQualifiedName(qualified);
    this.set(sceneId, varName, newValue);
  }

  getDirtyKeys(): ReadonlySet<string> {
    return new Set(this.dirtyKeys);
  }

  getSnapshot(): RawStoreState {
    const snapshot: RawStoreState = {};
    for (const [sceneId, scene] of this.state) {
      snapshot[sceneId] = Object.fromEntries(scene.entries()) as Record<string, KataruPrimitive>;
    }
    return snapshot;
  }

  restoreSnapshot(snapshot: RawStoreState): void {
    if (!isPlainObject(snapshot)) {
      throw new TypeError("snapshot debe ser un objeto plano");
    }

    const nextState = this.cloneDefaults();
    for (const [sceneId, vars] of Object.entries(snapshot)) {
      const defaults = this.defaults.get(sceneId);
      if (defaults === undefined) {
        continue;
      }
      if (!isPlainObject(vars)) {
        throw new TypeError(`snapshot.${sceneId} debe ser un objeto plano`);
      }
      const nextScene = nextState.get(sceneId) as Map<string, KataruPrimitive>;
      for (const [varName, rawValue] of Object.entries(vars)) {
        if (!defaults.has(varName)) {
          continue;
        }
        const key = qualifiedName(sceneId, varName);
        const actualType = runtimeTypeOf(rawValue, `snapshot.${key}`);
        const expectedType = this.expectedTypes.get(key);
        if (actualType !== expectedType) {
          throw new TypeError(
            `Tipo inválido en snapshot para "${key}": se esperaba ${expectedType ?? "desconocido"} y se recibió ${actualType}`,
          );
        }
        nextScene.set(varName, rawValue as KataruPrimitive);
      }
    }

    this.state = nextState;
    this.recalculateDirtyKeys();
    this.emit({ kind: "reset" });
  }

  getDirtyVariables(): RawStoreState {
    const result: RawStoreState = {};
    for (const [sceneId, scene] of this.state) {
      const dirtyVars: Record<string, KataruPrimitive> = {};
      let hasDirty = false;
      for (const [varName, value] of scene) {
        if (this.dirtyKeys.has(qualifiedName(sceneId, varName))) {
          dirtyVars[varName] = value;
          hasDirty = true;
        }
      }
      if (hasDirty) {
        result[sceneId] = dirtyVars;
      }
    }
    return result;
  }

  applyDifferentialSave(dirtyVars: RawStoreState): void {
    if (!isPlainObject(dirtyVars)) {
      throw new TypeError("dirtyVars debe ser un objeto plano");
    }

    const nextState = this.cloneDefaults();
    for (const [sceneId, vars] of Object.entries(dirtyVars)) {
      const defaults = this.defaults.get(sceneId);
      if (defaults === undefined || !isPlainObject(vars)) {
        continue;
      }
      const nextScene = nextState.get(sceneId) as Map<string, KataruPrimitive>;
      for (const [varName, rawValue] of Object.entries(vars)) {
        // Regla de retrocompatibilidad: las variables eliminadas en una versión
        // nueva o con tipo incompatible se ignoran en silencio; las nuevas se
        // mantienen en su valor por defecto.
        if (!defaults.has(varName)) {
          continue;
        }
        const key = qualifiedName(sceneId, varName);
        let actualType: RuntimeType;
        try {
          actualType = runtimeTypeOf(rawValue, key);
        } catch {
          continue;
        }
        if (actualType !== this.expectedTypes.get(key)) {
          continue;
        }
        nextScene.set(varName, rawValue as KataruPrimitive);
      }
    }

    this.state = nextState;
    this.recalculateDirtyKeys();
    this.emit({ kind: "reset" });
  }

  subscribe(listener: (event: StoreChangeEvent) => void): () => void {
    if (typeof listener !== "function") {
      throw new TypeError("listener debe ser una función");
    }
    this.listeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.listeners.delete(listener);
    };
  }

  createSceneProxy(): SceneVarsProxy {
    if (this.rootProxy === undefined) {
      this.rootProxy = this.buildRootProxy();
    }
    return this.rootProxy;
  }

  private cloneDefaults(): Map<string, Map<string, KataruPrimitive>> {
    const clone = new Map<string, Map<string, KataruPrimitive>>();
    for (const [sceneId, defaults] of this.defaults) {
      clone.set(sceneId, new Map(defaults));
    }
    return clone;
  }

  private updateDirtyKey(sceneId: string, varName: string, value: KataruPrimitive): void {
    const key = qualifiedName(sceneId, varName);
    const defaultValue = this.defaults.get(sceneId)?.get(varName);
    if (value !== defaultValue) {
      this.dirtyKeys.add(key);
    } else {
      this.dirtyKeys.delete(key);
    }
  }

  private recalculateDirtyKeys(): void {
    this.dirtyKeys.clear();
    for (const [sceneId, defaults] of this.defaults) {
      const scene = this.state.get(sceneId);
      if (scene === undefined) {
        continue;
      }
      for (const [varName, defaultValue] of defaults) {
        if (scene.get(varName) !== defaultValue) {
          this.dirtyKeys.add(qualifiedName(sceneId, varName));
        }
      }
    }
  }

  private emit(event: StoreChangeEvent): void {
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }

  private getVarWrapper(sceneId: string, varName: string): KataruVar<KataruPrimitive> {
    const key = qualifiedName(sceneId, varName);
    let wrapper = this.varWrappers.get(key);
    if (wrapper === undefined) {
      wrapper = Object.freeze({
        get: () => this.get(sceneId, varName),
        set: (newValue: KataruPrimitive) => this.set(sceneId, varName, newValue),
      });
      this.varWrappers.set(key, wrapper);
    }
    return wrapper;
  }

  private getSceneProxy(sceneId: string): Readonly<Record<string, KataruVar<KataruPrimitive>>> {
    let proxy = this.sceneProxies.get(sceneId);
    if (proxy === undefined) {
      proxy = this.buildSceneProxy(sceneId);
      this.sceneProxies.set(sceneId, proxy);
    }
    return proxy;
  }

  private buildRootProxy(): SceneVarsProxy {
    const store = this;
    const target: Record<string, unknown> = {};
    return new Proxy(target, {
      get(_target, prop): unknown {
        if (typeof prop === "symbol" || prop === "then") {
          return undefined;
        }
        if (!store.state.has(prop)) {
          throw new TypeError(`La escena "${prop}" no existe en el store`);
        }
        return store.getSceneProxy(prop);
      },
      set(_target, prop) {
        throw new TypeError(
          `No se puede asignar props.scene.${String(prop)} directamente; usa .set(valor)`,
        );
      },
      deleteProperty(_target, prop) {
        throw new TypeError(
          `No se puede eliminar props.scene.${String(prop)}; usa .set(valor)`,
        );
      },
      has(_target, prop) {
        return typeof prop === "string" && store.state.has(prop);
      },
      ownKeys() {
        return Array.from(store.state.keys());
      },
      getOwnPropertyDescriptor(_target, prop) {
        if (typeof prop === "string" && store.state.has(prop)) {
          return { configurable: true, enumerable: true, value: undefined, writable: false };
        }
        return undefined;
      },
    }) as unknown as SceneVarsProxy;
  }

  private buildSceneProxy(sceneId: string): Readonly<Record<string, KataruVar<KataruPrimitive>>> {
    const store = this;
    const target: Record<string, unknown> = {};
    return new Proxy(target, {
      get(_target, prop): unknown {
        if (typeof prop === "symbol" || prop === "then") {
          return undefined;
        }
        const scene = store.state.get(sceneId);
        if (scene === undefined || !scene.has(prop)) {
          throw new TypeError(`La variable "${prop}" no existe en la escena "${sceneId}"`);
        }
        return store.getVarWrapper(sceneId, prop);
      },
      set(_target, prop) {
        throw new TypeError(
          `No se puede asignar props.scene.${sceneId}.${String(prop)} directamente; usa .set(valor)`,
        );
      },
      deleteProperty(_target, prop) {
        throw new TypeError(
          `No se puede eliminar props.scene.${sceneId}.${String(prop)}; usa .set(valor)`,
        );
      },
      has(_target, prop) {
        return typeof prop === "string" && (store.state.get(sceneId)?.has(prop) ?? false);
      },
      ownKeys() {
        return Array.from(store.state.get(sceneId)?.keys() ?? []);
      },
      getOwnPropertyDescriptor(_target, prop) {
        if (typeof prop === "string" && (store.state.get(sceneId)?.has(prop) ?? false)) {
          return { configurable: true, enumerable: true, value: undefined, writable: false };
        }
        return undefined;
      },
    }) as unknown as Readonly<Record<string, KataruVar<KataruPrimitive>>>;
  }
}
