import { BacklogBuffer, type BacklogEntry } from "./backlog";
import { evaluateExpr, interpolateText } from "./evaluator";
import { KataruStore } from "./store";
import {
  SAVE_FORMAT_VERSION,
  type IStorageAdapter,
  type RollbackSnapshot,
  type SaveGameData,
} from "./storage";
import type {
  CharacterEntry,
  KatcChoiceOption,
  KatcScene,
  KataruPrimitive,
  RawStoreState,
  SceneVarsProxy,
  StoryManifest,
} from "./types";
import {
  KATARU_UI_FRAME,
  isUIWidget,
  type ChoiceFrameOption,
  type ChoiceFramePayload,
  type DialogueFramePayload,
  type UIPayload,
  type UIWidgetPayload,
} from "./ui-bridge";

export type KataruNovelAPI = {
  readonly currentScene: string;
  readonly jump: (sceneId: string) => void;
};

export type KataruProps = {
  readonly scene: SceneVarsProxy;
  readonly characters: Readonly<Record<string, CharacterEntry>>;
  readonly novel: KataruNovelAPI;
};

export type KataruFunc = (props: KataruProps, ...args: unknown[]) => unknown | Promise<unknown>;

export type SceneLoader = (sceneId: string) => KatcScene | Promise<KatcScene>;

export type SceneStatus = "idle" | "running" | "dialogue" | "choice" | "widget" | "ended";

export type SceneState = {
  status: SceneStatus;
  sceneId: string | null;
  ip: number;
  currentPayload: UIPayload | null;
};

export type SceneManagerOptions = {
  manifest: StoryManifest;
  scenes: ReadonlyMap<string, KatcScene> | Record<string, KatcScene> | SceneLoader;
  store?: KataruStore;
  functions?: Record<string, KataruFunc>;
  extContext?: Record<string, unknown>;
  maxStepsPerTick?: number;
  onRenderUI?: (payload: UIPayload) => void;
  onEnd?: () => void;
  maxRollback?: number;
  maxBacklog?: number;
  onWidgetCancel?: (payload: UIWidgetPayload) => void;
  onBacklogChange?: (entries: BacklogEntry[]) => void;
};

type BacklogRecordingMode = "normal" | "suppress" | "redo";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCompatiblePrimitive(
  rawValue: unknown,
  defaultValue: KataruPrimitive,
): rawValue is KataruPrimitive {
  if (typeof rawValue !== typeof defaultValue) {
    return false;
  }
  if (typeof rawValue === "number" && Number.isNaN(rawValue)) {
    return false;
  }
  return true;
}

function cloneStoreState(state: RawStoreState): RawStoreState {
  const clone: RawStoreState = {};
  for (const [sceneId, vars] of Object.entries(state)) {
    clone[sceneId] = { ...vars };
  }
  return clone;
}

function cloneSnapshot(snapshot: RollbackSnapshot): RollbackSnapshot {
  return {
    sceneId: snapshot.sceneId,
    ip: snapshot.ip,
    state: cloneStoreState(snapshot.state),
    backlogSeq: snapshot.backlogSeq,
  };
}

export class SceneManager {
  private manifest: StoryManifest;
  private readonly store: KataruStore;
  private readonly sceneProxy: SceneVarsProxy;
  private characters: Readonly<Record<string, CharacterEntry>>;
  private readonly functions = new Map<string, KataruFunc>();
  private readonly sceneMap: ReadonlyMap<string, KatcScene> | null;
  private readonly sceneRecord: Record<string, KatcScene> | null;
  private readonly sceneLoader: SceneLoader | null;
  private readonly maxStepsPerTick: number;
  private readonly onRenderUI: ((payload: UIPayload) => void) | undefined;
  private readonly onEnd: (() => void) | undefined;
  private readonly maxRollback: number;
  private readonly backlog: BacklogBuffer;
  private readonly onWidgetCancel: ((payload: UIWidgetPayload) => void) | undefined;
  private readonly onBacklogChange: ((entries: BacklogEntry[]) => void) | undefined;
  private readonly rollbackStack: RollbackSnapshot[] = [];
  private readonly redoStack: RollbackSnapshot[] = [];

  private extContext: Record<string, unknown> | undefined;
  private status: SceneStatus = "idle";
  private sceneId: string | null = null;
  private ip = 0;
  private currentPayload: UIPayload | null = null;
  private currentScene: KatcScene | null = null;
  private pendingJump: string | undefined;
  private executionEpoch = 0;

  constructor(options: SceneManagerOptions) {
    this.manifest = options.manifest;
    this.store = options.store ?? new KataruStore(options.manifest.defaultVariables);
    this.sceneProxy = this.store.createSceneProxy();
    this.extContext = options.extContext;
    this.onRenderUI = options.onRenderUI;
    this.onEnd = options.onEnd;
    this.onWidgetCancel = options.onWidgetCancel;
    this.onBacklogChange = options.onBacklogChange;

    const frozenCharacters: Record<string, CharacterEntry> = {};
    for (const [id, entry] of Object.entries(options.manifest.characters ?? {})) {
      frozenCharacters[id] = Object.freeze({
        name: entry.name,
        props: Object.freeze({ ...(entry.props ?? {}) }),
      });
    }
    this.characters = Object.freeze(frozenCharacters);

    for (const [name, fn] of Object.entries(options.functions ?? {})) {
      this.functions.set(name, fn);
    }

    const maxSteps = options.maxStepsPerTick ?? 10_000;
    if (!Number.isInteger(maxSteps) || maxSteps <= 0) {
      throw new RangeError(`maxStepsPerTick inválido: ${String(maxSteps)}`);
    }
    this.maxStepsPerTick = maxSteps;

    const maxRollback = options.maxRollback ?? 50;
    if (!Number.isInteger(maxRollback) || maxRollback < 0) {
      throw new RangeError(`maxRollback inválido: ${String(maxRollback)}`);
    }
    this.maxRollback = maxRollback;

    this.backlog = new BacklogBuffer(options.maxBacklog ?? 200);

    const scenes = options.scenes;
    if (typeof scenes === "function") {
      this.sceneLoader = scenes;
      this.sceneMap = null;
      this.sceneRecord = null;
    } else if (scenes instanceof Map) {
      this.sceneMap = scenes as ReadonlyMap<string, KatcScene>;
      this.sceneRecord = null;
      this.sceneLoader = null;
    } else {
      this.sceneRecord = scenes as unknown as Record<string, KatcScene>;
      this.sceneMap = null;
      this.sceneLoader = null;
    }
  }

  getStore(): KataruStore {
    return this.store;
  }

  getStatus(): SceneStatus {
    return this.status;
  }

  getState(): SceneState {
    return {
      status: this.status,
      sceneId: this.sceneId,
      ip: this.ip,
      currentPayload: this.currentPayload,
    };
  }

  updateManifest(nextManifest: StoryManifest): void {
    this.manifest = nextManifest;
    const frozenCharacters: Record<string, CharacterEntry> = {};
    for (const [id, entry] of Object.entries(nextManifest.characters ?? {})) {
      frozenCharacters[id] = Object.freeze({
        name: entry.name,
        props: Object.freeze({ ...(entry.props ?? {}) }),
      });
    }
    this.characters = Object.freeze(frozenCharacters);
    this.store.mergeDefaultVariables(nextManifest.defaultVariables);
  }

  async reloadCurrentScene(): Promise<boolean> {
    if (this.status === "idle" || this.sceneId === null) {
      return false;
    }
    const sceneId = this.sceneId;
    const graph = this.manifest.graph ?? {};
    if (!Object.prototype.hasOwnProperty.call(graph, sceneId)) {
      return false;
    }
    if (this.status === "widget") {
      return false;
    }

    const previousStatus = this.status;
    const epoch = ++this.executionEpoch;
    this.pendingJump = undefined;

    const scene = await this.resolveScene(sceneId);
    if (epoch !== this.executionEpoch) {
      return false;
    }

    this.currentScene = scene;
    this.sceneId = sceneId;

    if (scene.instructions.length === 0) {
      this.ip = 0;
      this.status = "ended";
      this.currentPayload = null;
      return true;
    }

    if (previousStatus === "ended") {
      if (this.ip < scene.instructions.length) {
        this.status = "running";
        this.currentPayload = null;
        await this.runLoop(scene, epoch, "redo");
      } else {
        this.status = "ended";
        this.currentPayload = null;
      }
      return true;
    }

    const targetIp = Math.max(0, Math.min(this.ip, scene.instructions.length - 1));
    this.ip = targetIp;
    this.status = "running";
    this.currentPayload = null;
    await this.runLoop(scene, epoch, "redo");
    return true;
  }

  registerFunction(name: string, fn: KataruFunc): void {
    if (typeof name !== "string" || name.length === 0) {
      throw new TypeError("El nombre de la función debe ser un string no vacío");
    }
    if (typeof fn !== "function") {
      throw new TypeError(`La función "${name}" debe ser una función`);
    }
    this.functions.set(name, fn);
  }

  setExtContext(ctx: Record<string, unknown> | undefined): void {
    this.extContext = ctx;
  }

  canRollback(): boolean {
    return this.rollbackStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  getRollbackStack(): ReadonlyArray<RollbackSnapshot> {
    return this.rollbackStack.map((snapshot) => cloneSnapshot(snapshot));
  }

  getBacklog(): BacklogEntry[] {
    return this.backlog.getEntries();
  }

  getOlderBacklog(beforeSeq: number, limit: number): BacklogEntry[] {
    return this.backlog.getOlder(beforeSeq, limit);
  }

  async start(sceneId: string = this.manifest.entrySceneId, ip = 0): Promise<void> {
    this.assertSceneInGraph(sceneId);
    if (!Number.isInteger(ip) || ip < 0) {
      throw new RangeError(`ip inválido al iniciar: ${String(ip)}`);
    }

    const epoch = ++this.executionEpoch;
    this.cancelActiveWidget();
    this.rollbackStack.length = 0;
    this.redoStack.length = 0;
    this.pendingJump = undefined;
    this.backlog.clear();
    this.emitBacklogChange();
    this.currentPayload = null;
    this.status = "running";
    this.currentScene = null;

    const scene = await this.resolveScene(sceneId);
    if (epoch !== this.executionEpoch) {
      return;
    }
    this.currentScene = scene;
    this.sceneId = sceneId;
    this.ip = ip;

    await this.runLoop(scene, epoch, "normal");
  }

  async advance(): Promise<void> {
    if (this.status !== "dialogue") {
      return;
    }
    const scene = this.currentScene;
    if (scene === null) {
      return;
    }
    const epoch = this.executionEpoch;
    this.pushRollbackSnapshot(this.captureCurrentSnapshot());
    this.redoStack.length = 0;
    this.ip += 1;
    this.status = "running";
    this.currentPayload = null;
    await this.runLoop(scene, epoch, "normal");
  }

  async selectChoice(optionIndex: number): Promise<void> {
    if (this.status !== "choice") {
      throw new Error(`selectChoice requiere status "choice" (actual: "${this.status}")`);
    }
    const payload = this.currentPayload;
    if (payload === null || payload.$$typeof !== KATARU_UI_FRAME || payload.kind !== "CHOICE") {
      throw new Error("No hay un frame de Choice activo");
    }
    const option = payload.options.find((candidate) => candidate.index === optionIndex);
    if (option === undefined) {
      throw new Error(`Opción de Choice inválida o no visible: ${String(optionIndex)}`);
    }
    const scene = this.currentScene;
    if (scene === null) {
      throw new Error("No hay escena cargada para seleccionar la opción");
    }
    const epoch = this.executionEpoch;
    this.pushRollbackSnapshot(this.captureCurrentSnapshot());
    this.redoStack.length = 0;
    this.status = "running";
    this.currentPayload = null;
    this.ip = option.targetIp;
    await this.runLoop(scene, epoch, "normal");
  }

  async closeWidget(): Promise<void> {
    if (this.status !== "widget") {
      return;
    }
    const scene = this.currentScene;
    if (scene === null) {
      return;
    }
    const epoch = this.executionEpoch;
    this.redoStack.length = 0;
    const jump = this.pendingJump;
    this.pendingJump = undefined;
    this.status = "running";
    this.currentPayload = null;

    if (jump !== undefined) {
      const nextScene = await this.switchScene(jump, epoch);
      if (nextScene === null) {
        return;
      }
      await this.runLoop(nextScene, epoch, "normal");
      return;
    }

    this.ip += 1;
    await this.runLoop(scene, epoch, "normal");
  }

  async rollback(): Promise<boolean> {
    if (this.rollbackStack.length === 0) {
      return false;
    }
    const epoch = ++this.executionEpoch;
    this.pendingJump = undefined;

    if (this.status === "widget") {
      this.cancelActiveWidget();
      this.redoStack.length = 0;
    } else if (this.status === "dialogue" || this.status === "choice") {
      this.redoStack.push(this.captureCurrentSnapshot());
    }

    const snapshot = this.rollbackStack.pop();
    if (snapshot === undefined) {
      return false;
    }

    this.store.restoreSnapshot(snapshot.state);
    this.backlog.truncateAfter(snapshot.backlogSeq);
    this.emitBacklogChange();
    this.currentPayload = null;
    this.status = "running";

    const scene = await this.loadSceneForRender(snapshot.sceneId, snapshot.ip, epoch);
    if (scene === null) {
      return true;
    }
    await this.runLoop(scene, epoch, "suppress");
    return true;
  }

  async redo(): Promise<boolean> {
    if (this.redoStack.length === 0) {
      return false;
    }
    const epoch = ++this.executionEpoch;
    this.pendingJump = undefined;
    this.pushRollbackSnapshot(this.captureCurrentSnapshot());
    const snapshot = this.redoStack.pop();
    if (snapshot === undefined) {
      return false;
    }

    this.store.restoreSnapshot(snapshot.state);
    this.currentPayload = null;
    this.status = "running";

    const scene = await this.loadSceneForRender(snapshot.sceneId, snapshot.ip, epoch);
    if (scene === null) {
      return true;
    }
    await this.runLoop(scene, epoch, "redo");
    return true;
  }

  exportSave(): SaveGameData {
    if (this.status === "idle") {
      throw new Error("No se puede exportar el guardado en estado idle");
    }

    let currentSceneId: string;
    let ip: number;
    let modifiedVars: RawStoreState;

    if (this.status === "widget") {
      const last = this.rollbackStack[this.rollbackStack.length - 1];
      if (last === undefined) {
        throw new Error(
          "No hay punto seguro para guardar mientras hay un widget activo",
        );
      }
      currentSceneId = last.sceneId;
      ip = last.ip;
      modifiedVars = this.computeModifiedVars(last.state);
    } else {
      if (this.sceneId === null) {
        throw new Error("No hay escena activa para exportar el guardado");
      }
      currentSceneId = this.sceneId;
      ip = this.ip;
      modifiedVars = this.store.getDirtyVariables();
    }

    return {
      version: SAVE_FORMAT_VERSION,
      timestamp: Date.now(),
      currentSceneId,
      ip,
      modifiedVars,
      rollbackStack: this.getRollbackStack().map((snapshot) => cloneSnapshot(snapshot)),
      backlog: this.backlog.getEntries(),
    };
  }

  async loadSave(save: SaveGameData): Promise<void> {
    if (save === null || typeof save !== "object") {
      throw new Error("Guardado inválido");
    }
    if (save.version !== SAVE_FORMAT_VERSION) {
      throw new Error(
        `Versión de guardado no soportada: ${String(save.version)} (se esperaba ${SAVE_FORMAT_VERSION})`,
      );
    }
    if (typeof save.currentSceneId !== "string") {
      throw new Error("Guardado inválido: currentSceneId ausente");
    }
    this.assertSceneInGraph(save.currentSceneId);
    if (!Number.isInteger(save.ip) || save.ip < 0) {
      throw new RangeError(`ip inválido en guardado: ${String(save.ip)}`);
    }

    const epoch = ++this.executionEpoch;
    this.cancelActiveWidget();
    this.pendingJump = undefined;
    this.redoStack.length = 0;
    this.rollbackStack.length = 0;
    this.currentPayload = null;
    this.status = "running";

    this.store.applyDifferentialSave(save.modifiedVars ?? {});

    const savedSnapshots = Array.isArray(save.rollbackStack) ? save.rollbackStack : [];
    for (const rawSnapshot of savedSnapshots) {
      const normalized = this.normalizeRollbackSnapshot(rawSnapshot);
      if (normalized !== null) {
        this.pushRollbackSnapshot(normalized);
      }
    }

    this.backlog.restore(Array.isArray(save.backlog) ? save.backlog : []);
    this.emitBacklogChange();

    const scene = await this.loadSceneForRender(save.currentSceneId, save.ip, epoch);
    if (scene === null) {
      return;
    }
    await this.runLoop(scene, epoch, "suppress");
  }

  async saveTo(adapter: IStorageAdapter, slotId: string): Promise<SaveGameData> {
    const save = this.exportSave();
    await adapter.save(slotId, save);
    return save;
  }

  async loadFrom(adapter: IStorageAdapter, slotId: string): Promise<boolean> {
    const save = await adapter.load(slotId);
    if (save === null) {
      return false;
    }
    await this.loadSave(save);
    return true;
  }

  private assertSceneInGraph(sceneId: string): void {
    const graph = this.manifest.graph ?? {};
    if (!Object.prototype.hasOwnProperty.call(graph, sceneId)) {
      throw new ReferenceError(`La escena "${sceneId}" no existe en manifest.graph`);
    }
  }

  private async resolveScene(sceneId: string): Promise<KatcScene> {
    let candidate: KatcScene | undefined | Promise<KatcScene>;
    if (this.sceneMap !== null) {
      candidate = this.sceneMap.get(sceneId);
    } else if (this.sceneRecord !== null) {
      candidate = Object.prototype.hasOwnProperty.call(this.sceneRecord, sceneId)
        ? this.sceneRecord[sceneId]
        : undefined;
    } else {
      candidate = (this.sceneLoader as SceneLoader)(sceneId);
    }

    const scene = await candidate;
    if (scene === undefined || scene === null || typeof scene !== "object") {
      throw new Error(`No se encontró la escena "${sceneId}" en scenes`);
    }
    if (!Array.isArray(scene.strings) || !Array.isArray(scene.instructions)) {
      throw new Error(`La escena "${sceneId}" tiene un formato .katc inválido`);
    }
    return scene;
  }

  private async switchScene(sceneId: string, epoch: number): Promise<KatcScene | null> {
    this.assertSceneInGraph(sceneId);
    const scene = await this.resolveScene(sceneId);
    if (epoch !== this.executionEpoch) {
      return null;
    }
    this.currentScene = scene;
    this.sceneId = sceneId;
    this.ip = 0;
    return scene;
  }

  private async loadSceneForRender(
    sceneId: string,
    ip: number,
    epoch: number,
  ): Promise<KatcScene | null> {
    this.assertSceneInGraph(sceneId);
    if (!Number.isInteger(ip) || ip < 0) {
      throw new RangeError(`ip inválido: ${String(ip)}`);
    }
    const scene = await this.resolveScene(sceneId);
    if (epoch !== this.executionEpoch) {
      return null;
    }
    this.currentScene = scene;
    this.sceneId = sceneId;
    this.ip = ip;
    return scene;
  }

  private captureCurrentSnapshot(): RollbackSnapshot {
    return {
      sceneId: this.sceneId ?? this.manifest.entrySceneId,
      ip: this.ip,
      state: this.store.getSnapshot(),
      backlogSeq: this.backlog.getLastSeq(),
    };
  }

  private pushRollbackSnapshot(snapshot: RollbackSnapshot): void {
    if (this.maxRollback === 0) {
      return;
    }
    this.rollbackStack.push(cloneSnapshot(snapshot));
    while (this.rollbackStack.length > this.maxRollback) {
      this.rollbackStack.shift();
    }
  }

  private cancelActiveWidget(): void {
    if (this.status !== "widget") {
      return;
    }
    const payload = this.currentPayload;
    if (payload !== null && isUIWidget(payload)) {
      this.onWidgetCancel?.(payload);
    }
  }

  private computeModifiedVars(state: RawStoreState): RawStoreState {
    const modified: RawStoreState = {};
    const defaults = this.manifest.defaultVariables ?? {};
    for (const [sceneId, defaultVars] of Object.entries(defaults)) {
      const stateScene = state[sceneId];
      if (stateScene === undefined) {
        continue;
      }
      for (const [varName, defaultValue] of Object.entries(defaultVars)) {
        if (!Object.prototype.hasOwnProperty.call(stateScene, varName)) {
          continue;
        }
        const value = stateScene[varName];
        if (value !== undefined && value !== defaultValue) {
          const bucket = modified[sceneId] ?? (modified[sceneId] = {});
          bucket[varName] = value;
        }
      }
    }
    return modified;
  }

  private normalizeState(rawState: unknown): RawStoreState {
    const normalized: RawStoreState = {};
    const defaults = this.manifest.defaultVariables ?? {};
    const rawScenes = isRecord(rawState) ? rawState : undefined;

    for (const [sceneId, defaultVars] of Object.entries(defaults)) {
      const outVars: Record<string, KataruPrimitive> = {};
      const rawScene = rawScenes?.[sceneId];
      for (const [varName, defaultValue] of Object.entries(defaultVars)) {
        let value = defaultValue;
        if (isRecord(rawScene)) {
          const rawValue = rawScene[varName];
          if (isCompatiblePrimitive(rawValue, defaultValue)) {
            value = rawValue;
          }
        }
        outVars[varName] = value;
      }
      normalized[sceneId] = outVars;
    }
    return normalized;
  }

  private normalizeRollbackSnapshot(raw: RollbackSnapshot): RollbackSnapshot | null {
    if (!isRecord(raw)) {
      return null;
    }
    const sceneId = raw.sceneId;
    const ip = raw.ip;
    if (typeof sceneId !== "string") {
      return null;
    }
    const graph = this.manifest.graph ?? {};
    if (!Object.prototype.hasOwnProperty.call(graph, sceneId)) {
      return null;
    }
    if (typeof ip !== "number" || !Number.isInteger(ip) || ip < 0) {
      return null;
    }
    const rawBacklogSeq = raw.backlogSeq;
    const backlogSeq =
      typeof rawBacklogSeq === "number" &&
      Number.isInteger(rawBacklogSeq) &&
      rawBacklogSeq >= 0
        ? rawBacklogSeq
        : 0;
    return {
      sceneId,
      ip,
      state: this.normalizeState(raw.state),
      backlogSeq,
    };
  }

  private emitBacklogChange(): void {
    this.onBacklogChange?.(this.backlog.getEntries());
  }

  private recordBacklogEntry(
    entry: Omit<BacklogEntry, "seq">,
    mode: BacklogRecordingMode,
  ): void {
    if (mode === "suppress") {
      return;
    }
    if (mode === "redo") {
      const entries = this.backlog.getEntries();
      const last = entries[entries.length - 1];
      if (
        last !== undefined &&
        last.sceneId === entry.sceneId &&
        last.ip === entry.ip &&
        last.characterId === entry.characterId &&
        last.speakerName === entry.speakerName &&
        last.speakerColor === entry.speakerColor &&
        last.text === entry.text
      ) {
        return;
      }
    }
    this.backlog.push(entry);
    this.emitBacklogChange();
  }

  private getString(scene: KatcScene, idx: number, label: string): string {
    if (!Number.isInteger(idx) || idx < 0 || idx >= scene.strings.length) {
      throw new Error(
        `Bytecode malformado en ${label} de la escena "${scene.sceneId}": índice de string fuera de rango (${String(idx)})`,
      );
    }
    const value = scene.strings[idx];
    if (typeof value !== "string") {
      throw new Error(
        `Bytecode malformado en ${label} de la escena "${scene.sceneId}": strings[${String(idx)}] no es un string`,
      );
    }
    return value;
  }

  private assertTargetIp(targetIp: number, scene: KatcScene, opcode: string): void {
    if (!Number.isInteger(targetIp) || targetIp < 0) {
      throw new Error(
        `Bytecode malformado en ${opcode} de la escena "${scene.sceneId}": targetIp inválido (${String(targetIp)})`,
      );
    }
  }

  private async runLoop(
    scene: KatcScene,
    epoch: number,
    mode: BacklogRecordingMode,
  ): Promise<void> {
    let steps = 0;

    while (true) {
      if (epoch !== this.executionEpoch) {
        return;
      }
      if (steps >= this.maxStepsPerTick) {
        throw new Error(
          `Límite de ${this.maxStepsPerTick} pasos alcanzado en la escena "${this.sceneId ?? scene.sceneId}"; posible bucle infinito`,
        );
      }
      steps += 1;

      if (this.ip >= scene.instructions.length) {
        this.status = "ended";
        this.currentPayload = null;
        this.onEnd?.();
        return;
      }
      if (this.ip < 0) {
        throw new Error(`ip inválido (${String(this.ip)}) en la escena "${scene.sceneId}"`);
      }
      const instruction = scene.instructions[this.ip];
      if (instruction === undefined) {
        throw new Error(
          `Bytecode malformado en la escena "${scene.sceneId}": instrucción inexistente en ip ${String(this.ip)}`,
        );
      }

      const opcode = instruction[0];
      switch (opcode) {
        case 1: {
          const characterId = this.getString(scene, instruction[1], "SAY characterId");
          const rawText = this.getString(scene, instruction[2], "SAY text");
          const meta = this.characters[characterId];
          const speakerName = meta?.name ?? characterId;
          const speakerColor =
            meta !== undefined && typeof meta.props?.color === "string"
              ? meta.props.color
              : "#ffffff";
          const activeSceneId = this.sceneId ?? scene.sceneId;
          const text = interpolateText(rawText, {
            sceneId: activeSceneId,
            store: this.store,
            extContext: this.extContext,
          });
          const frame: DialogueFramePayload = {
            $$typeof: KATARU_UI_FRAME,
            kind: "DIALOGUE",
            sceneId: activeSceneId,
            ip: this.ip,
            characterId,
            speakerName,
            speakerColor,
            text,
            rawText,
          };
          this.recordBacklogEntry(
            {
              sceneId: activeSceneId,
              ip: this.ip,
              characterId,
              speakerName,
              speakerColor,
              text,
            },
            mode,
          );
          this.status = "dialogue";
          this.currentPayload = frame;
          this.onRenderUI?.(frame);
          return;
        }

        case 2: {
          const fnName = this.getString(scene, instruction[1], "CALL function name");
          const fn = this.functions.get(fnName);
          if (fn === undefined) {
            throw new Error(`Función no registrada en Call: "${fnName}"`);
          }
          const argExprs = instruction[2];
          if (!Array.isArray(argExprs)) {
            throw new Error(
              `Bytecode malformado en CALL de la escena "${scene.sceneId}": argumentos inválidos`,
            );
          }
          const args = argExprs.map((argExpr) =>
            evaluateExpr(argExpr, {
              strings: scene.strings,
              store: this.store,
              extContext: this.extContext,
            }),
          );

          let jumpedDuringCall: string | undefined;
          let callFinished = false;
          const manager = this;
          const novel: KataruNovelAPI = {
            get currentScene(): string {
              return manager.sceneId ?? "";
            },
            jump: (targetSceneId: string): void => {
              if (callFinished || epoch !== manager.executionEpoch) {
                throw new Error(
                  `novel.jump("${targetSceneId}") se llamó fuera del contexto de Call`,
                );
              }
              manager.assertSceneInGraph(targetSceneId);
              jumpedDuringCall = targetSceneId;
              manager.pendingJump = targetSceneId;
            },
          };

          const props: KataruProps = {
            scene: this.sceneProxy,
            characters: this.characters,
            novel,
          };

          let result: unknown;
          try {
            result = await fn(props, ...args);
          } catch (error) {
            if (epoch !== this.executionEpoch) {
              return;
            }
            throw error;
          } finally {
            callFinished = true;
          }

          if (epoch !== this.executionEpoch) {
            return;
          }

          if (isUIWidget(result)) {
            this.status = "widget";
            this.currentPayload = result;
            this.onRenderUI?.(result);
            return;
          }

          if (jumpedDuringCall !== undefined) {
            this.pendingJump = undefined;
            const nextScene = await this.switchScene(jumpedDuringCall, epoch);
            if (nextScene === null) {
              return;
            }
            scene = nextScene;
            continue;
          }

          this.ip += 1;
          continue;
        }

        case 3: {
          const targetSceneId = this.getString(scene, instruction[1], "JUMP target scene");
          const nextScene = await this.switchScene(targetSceneId, epoch);
          if (nextScene === null) {
            return;
          }
          scene = nextScene;
          continue;
        }

        case 4: {
          const condExpr = instruction[1];
          const targetIp = instruction[2];
          this.assertTargetIp(targetIp, scene, "JUMP_IF_FALSE");
          const cond = evaluateExpr(condExpr, {
            strings: scene.strings,
            store: this.store,
            extContext: this.extContext,
          });
          if (!cond) {
            this.ip = targetIp;
          } else {
            this.ip += 1;
          }
          continue;
        }

        case 5: {
          const rawOptions = instruction[1];
          if (!Array.isArray(rawOptions)) {
            throw new Error(
              `Bytecode malformado en CHOICE de la escena "${scene.sceneId}": opciones inválidas`,
            );
          }
          const options: ChoiceFrameOption[] = [];
          for (let index = 0; index < rawOptions.length; index += 1) {
            const rawOption = rawOptions[index] as KatcChoiceOption;
            if (!Array.isArray(rawOption) || rawOption.length < 3) {
              throw new Error(
                `Bytecode malformado en CHOICE de la escena "${scene.sceneId}": opción ${index} inválida`,
              );
            }
            const [textIdx, condExpr, targetIp] = rawOption;
            this.assertTargetIp(targetIp, scene, "CHOICE");
            const label = this.getString(scene, textIdx, "CHOICE text");
            if (condExpr !== null) {
              const cond = evaluateExpr(condExpr, {
                strings: scene.strings,
                store: this.store,
                extContext: this.extContext,
              });
              if (!cond) {
                continue;
              }
            }
            options.push({ index, label, targetIp });
          }
          if (options.length === 0) {
            throw new Error(
              `CHOICE sin opciones visibles en la escena "${this.sceneId ?? scene.sceneId}" (ip ${String(this.ip)})`,
            );
          }
          const frame: ChoiceFramePayload = {
            $$typeof: KATARU_UI_FRAME,
            kind: "CHOICE",
            sceneId: this.sceneId ?? scene.sceneId,
            ip: this.ip,
            options,
          };
          this.status = "choice";
          this.currentPayload = frame;
          this.onRenderUI?.(frame);
          return;
        }

        case 6: {
          const targetIp = instruction[1];
          this.assertTargetIp(targetIp, scene, "JUMP_IP");
          this.ip = targetIp;
          continue;
        }

        default: {
          throw new Error(
            `OpCode desconocido (${String(opcode)}) en la escena "${scene.sceneId}" en ip ${String(this.ip)}`,
          );
        }
      }
    }
  }
}
