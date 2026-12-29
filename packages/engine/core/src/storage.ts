import type { BacklogEntry } from "./backlog";
import type { RawStoreState } from "./types";

export const SAVE_FORMAT_VERSION = 1;

export type RollbackSnapshot = {
  sceneId: string;
  ip: number;
  state: RawStoreState;
  backlogSeq: number;
};

export type SaveGameData = {
  version: number;
  timestamp: number;
  currentSceneId: string;
  ip: number;
  modifiedVars: RawStoreState;
  rollbackStack: RollbackSnapshot[];
  backlog: BacklogEntry[];
};

export type SaveSlotMeta = {
  slotId: string;
  timestamp: number;
  currentSceneId: string;
  ip: number;
};

export type IStorageAdapter = {
  save(slotId: string, data: SaveGameData): Promise<void>;
  load(slotId: string): Promise<SaveGameData | null>;
  delete(slotId: string): Promise<void>;
  listSlots(): Promise<SaveSlotMeta[]>;
};

function deepClone<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function assertSlotId(slotId: string): void {
  if (typeof slotId !== "string" || slotId.trim().length === 0) {
    throw new TypeError("slotId no puede estar vacío");
  }
}

export class MemoryStorageAdapter implements IStorageAdapter {
  private readonly slots = new Map<string, SaveGameData>();

  async save(slotId: string, data: SaveGameData): Promise<void> {
    assertSlotId(slotId);
    this.slots.set(slotId, deepClone(data));
  }

  async load(slotId: string): Promise<SaveGameData | null> {
    assertSlotId(slotId);
    const data = this.slots.get(slotId);
    return data === undefined ? null : deepClone(data);
  }

  async delete(slotId: string): Promise<void> {
    assertSlotId(slotId);
    this.slots.delete(slotId);
  }

  async listSlots(): Promise<SaveSlotMeta[]> {
    const metas: SaveSlotMeta[] = [];
    for (const [slotId, data] of this.slots) {
      metas.push({
        slotId,
        timestamp: data.timestamp,
        currentSceneId: data.currentSceneId,
        ip: data.ip,
      });
    }
    metas.sort((a, b) => b.timestamp - a.timestamp);
    return metas;
  }
}

export type WebStorageAdapterOptions = {
  dbName?: string;
  storeName?: string;
  version?: number;
  indexedDBFactory?: IDBFactory;
};

type StoredRecord = {
  slotId: string;
  data: SaveGameData;
};

export class WebStorageAdapter implements IStorageAdapter {
  private readonly dbName: string;
  private readonly storeName: string;
  private readonly version: number;
  private readonly indexedDBFactory: IDBFactory | undefined;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private connection: IDBDatabase | null = null;
  private openToken = 0;

  constructor(options: WebStorageAdapterOptions = {}) {
    this.dbName = options.dbName ?? "kataru-saves";
    this.storeName = options.storeName ?? "slots";
    this.version = options.version ?? 1;
    if ("indexedDBFactory" in options) {
      this.indexedDBFactory = options.indexedDBFactory;
    } else {
      this.indexedDBFactory =
        typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;
    }
  }

  async save(slotId: string, data: SaveGameData): Promise<void> {
    assertSlotId(slotId);
    const stored: StoredRecord = { slotId, data: deepClone(data) };
    await this.runRequest("readwrite", (store) => store.put(stored));
  }

  async load(slotId: string): Promise<SaveGameData | null> {
    assertSlotId(slotId);
    const record = await this.runRequest<StoredRecord | undefined>(
      "readonly",
      (store) => store.get(slotId) as IDBRequest<StoredRecord | undefined>,
    );
    if (record === undefined || record === null) {
      return null;
    }
    return deepClone(record.data);
  }

  async delete(slotId: string): Promise<void> {
    assertSlotId(slotId);
    await this.runRequest("readwrite", (store) => store.delete(slotId));
  }

  async listSlots(): Promise<SaveSlotMeta[]> {
    const records = await this.runRequest<StoredRecord[]>("readonly", (store) =>
      store.getAll() as IDBRequest<StoredRecord[]>,
    );
    const metas: SaveSlotMeta[] = records.map((record) => ({
      slotId: record.slotId,
      timestamp: record.data.timestamp,
      currentSceneId: record.data.currentSceneId,
      ip: record.data.ip,
    }));
    metas.sort((a, b) => b.timestamp - a.timestamp);
    return metas;
  }

  close(): void {
    this.openToken += 1;
    const db = this.connection;
    this.connection = null;
    this.dbPromise = null;
    if (db !== null) {
      db.close();
    }
  }

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise !== null) {
      return this.dbPromise;
    }

    const factory = this.indexedDBFactory;
    if (factory === undefined) {
      return Promise.reject(
        new Error(
          "IndexedDB no está disponible en este entorno (indexedDBFactory ausente)",
        ),
      );
    }

    const token = this.openToken;
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        reject(
          error instanceof Error
            ? error
            : new Error(`Error de IndexedDB: ${String(error)}`),
        );
      };
      const succeed = (db: IDBDatabase): void => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(db);
      };

      let request: IDBOpenDBRequest;
      try {
        request = factory.open(this.dbName, this.version);
      } catch (error) {
        fail(error);
        return;
      }

      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: "slotId" });
          }
        } catch (error) {
          fail(error);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        if (token !== this.openToken) {
          try {
            db.close();
          } catch {
            // Ignorar errores al cerrar una conexión obsoleta.
          }
          fail(new Error("La conexión IndexedDB se cerró durante la apertura"));
          return;
        }
        this.connection = db;
        succeed(db);
      };

      request.onerror = () => {
        fail(
          request.error ?? new Error("No se pudo abrir la base de datos IndexedDB"),
        );
      };

      request.onblocked = () => {
        fail(new Error("La apertura de IndexedDB está bloqueada"));
      };
    });

    this.dbPromise = promise;
    promise.catch(() => {
      if (this.dbPromise === promise) {
        this.dbPromise = null;
      }
    });
    return promise;
  }

  private async runRequest<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.openDB();

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        reject(
          error instanceof Error
            ? error
            : new Error(`Error de IndexedDB: ${String(error)}`),
        );
      };

      let transaction: IDBTransaction;
      try {
        transaction = db.transaction(this.storeName, mode);
      } catch (error) {
        fail(error);
        return;
      }

      let request: IDBRequest<T>;
      try {
        request = operation(transaction.objectStore(this.storeName));
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          // La transacción ya pudo terminar.
        }
        fail(error);
        return;
      }

      let result: T;
      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () => {
        fail(request.error ?? new Error("Operación IndexedDB fallida"));
      };
      transaction.onerror = () => {
        fail(transaction.error ?? new Error("Transacción IndexedDB fallida"));
      };
      transaction.onabort = () => {
        fail(transaction.error ?? new Error("Transacción IndexedDB abortada"));
      };
      transaction.oncomplete = () => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(result);
      };
    });
  }
}
