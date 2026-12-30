import { useEffect, useRef, useState } from "react";
import {
  SceneManager,
  SlidingAssetCache,
  VirtualSceneLoader,
  WebStorageAdapter,
  createKataruHmrClient,
  isUIFrame,
  isUIWidget,
  type BacklogEntry,
  type KataruFunc as CoreKataruFunc,
  type KataruProps as CoreKataruProps,
  type SceneStatus,
  type StoryManifest,
  type UIPayload,
  type UIWidgetPayload,
} from "@kataru/core";
import { BacklogPanel } from "./components/BacklogPanel";
import { ChoiceMenu } from "./components/ChoiceMenu";
import { DialogueBox } from "./components/DialogueBox";
import { TimelineControls } from "./components/TimelineControls";
import { TerminalHackWidget } from "./components/widgets/TerminalHackWidget";

const MANIFEST_URL = "./history/story-manifest.json";
const SAVE_SLOT = "slot-1";
const BACKLOG_PAGE_SIZE = 6;

type BootState = "loading" | "ready" | "error";

type WidgetConfig = {
  widgetId: string;
  claveEsperada: string;
  intentosMaximos: number;
};

function isStoryManifest(value: unknown): value is StoryManifest {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.entrySceneId === "string" &&
    typeof candidate.defaultVariables === "object" &&
    candidate.defaultVariables !== null &&
    typeof candidate.characters === "object" &&
    candidate.characters !== null &&
    typeof candidate.assets === "object" &&
    candidate.assets !== null &&
    typeof candidate.graph === "object" &&
    candidate.graph !== null
  );
}

function readWidgetConfig(payload: UIWidgetPayload): WidgetConfig {
  const rawClave = payload.props["claveEsperada"];
  const rawIntentos = payload.props["intentosMaximos"];
  return {
    widgetId: payload.widgetId,
    claveEsperada: typeof rawClave === "string" ? rawClave : "0451",
    intentosMaximos:
      typeof rawIntentos === "number" && Number.isFinite(rawIntentos)
        ? rawIntentos
        : 3,
  };
}

/**
 * Descubre automáticamente las funciones exportadas por los módulos .ts de
 * src/logic/ (el patrón solo mira .ts, nunca .js) y las adapta a la firma
 * KataruFunc de @kataru/core. Las acciones usan los tipos globales KataruProps
 * generados por kataru-compiler en types/kataru.types.d.ts.
 */
function collectCallFunctions(): Record<string, CoreKataruFunc> {
  const modules = import.meta.glob<Record<string, unknown>>(
    "/src/logic/**/*.ts",
    { eager: true },
  );
  const result: Record<string, CoreKataruFunc> = {};
  for (const loaded of Object.values(modules)) {
    for (const [name, exported] of Object.entries(loaded)) {
      if (typeof exported !== "function") {
        continue;
      }
      const action = exported as (
        props: KataruProps,
        ...args: unknown[]
      ) => unknown | Promise<unknown>;
      result[name] = (props: CoreKataruProps, ...args: unknown[]) =>
        action(props as unknown as KataruProps, ...args);
    }
  }
  return result;
}

export function VisualNovel() {
  const [bootState, setBootState] = useState<BootState>("loading");
  const [bootError, setBootError] = useState<string | null>(null);
  const [status, setStatus] = useState<SceneStatus>("idle");
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [ip, setIp] = useState(0);
  const [payload, setPayload] = useState<UIPayload | null>(null);
  const [afinidad, setAfinidad] = useState(10);
  const [sistemaDesbloqueado, setSistemaDesbloqueado] = useState(false);
  const [canRollback, setCanRollback] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [backlogEntries, setBacklogEntries] = useState<BacklogEntry[]>([]);
  const [backlogOpen, setBacklogOpen] = useState(false);
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const managerRef = useRef<SceneManager | null>(null);
  const loaderRef = useRef<VirtualSceneLoader | null>(null);
  const assetCacheRef = useRef<SlidingAssetCache | null>(null);
  const storageRef = useRef<WebStorageAdapter | null>(null);
  const manifestRef = useRef<StoryManifest | null>(null);
  const aliveRef = useRef(true);

  const refreshBackground = (): void => {
    const cache = assetCacheRef.current;
    const fallback =
      manifestRef.current?.assets["bg_estudio"]?.path ?? "assets/bg/estudio.svg";
    if (cache === null) {
      if (aliveRef.current) {
        setBackgroundUrl(fallback);
      }
      return;
    }
    void cache
      .getObjectUrl("bg_estudio")
      .then((url) => {
        if (aliveRef.current) {
          setBackgroundUrl(url);
        }
      })
      .catch(() => {
        if (aliveRef.current) {
          setBackgroundUrl(fallback);
        }
      });
  };

  const refreshRuntime = (): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    const state = manager.getState();
    setStatus(state.status);
    setSceneId(state.sceneId);
    setIp(state.ip);
    setCanRollback(manager.canRollback());
    setCanRedo(manager.canRedo());

    if (state.currentPayload === null) {
      setPayload(null);
    } else if (isUIFrame(state.currentPayload)) {
      setPayload(state.currentPayload);
    } else if (isUIWidget(state.currentPayload)) {
      setPayload(state.currentPayload);
    }

    const store = manager.getStore();
    if (store.has("intro", "afinidad")) {
      const value = store.get("intro", "afinidad");
      setAfinidad(typeof value === "number" ? value : 0);
    }
    if (store.has("intro", "sistemaDesbloqueado")) {
      const value = store.get("intro", "sistemaDesbloqueado");
      setSistemaDesbloqueado(value === true);
    }

    const loader = loaderRef.current;
    const cache = assetCacheRef.current;
    if (loader !== null && state.sceneId !== null) {
      try {
        loader.syncWindow(
          state.sceneId,
          manager.getRollbackStack().map((snapshot) => snapshot.sceneId),
        );
      } catch (error) {
        console.error("[Kataru] No se pudo sincronizar la ventana de escenas:", error);
      }
      if (cache !== null) {
        const scene = loader.getCachedScene(state.sceneId);
        if (scene !== undefined) {
          cache.updateWindow({
            sceneId: state.sceneId,
            scene,
            currentIp: state.ip,
            rollbackStack: manager.getRollbackStack(),
            scenes: (id: string) => loader.getCachedScene(id),
          });
        }
      }
    }
    refreshBackground();
  };

  useEffect(() => {
    aliveRef.current = true;
    let cancelled = false;
    let sceneLoader: VirtualSceneLoader | null = null;
    let assetCache: SlidingAssetCache | null = null;
    let storage: WebStorageAdapter | null = null;
    let hmrCleanup: (() => void) | null = null;

    const boot = async (): Promise<void> => {
      try {
        // Carga inicial del manifiesto con fetch + text() + JSON.parse;
        // los .katc se piden siempre al VirtualSceneLoader (sin import()).
        const response = await fetch(MANIFEST_URL);
        if (!response.ok) {
          throw new Error(
            `No se pudo cargar ${MANIFEST_URL} (HTTP ${response.status} ${response.statusText})`,
          );
        }
        const text = await response.text();
        const parsed: unknown = JSON.parse(text);
        if (!isStoryManifest(parsed)) {
          throw new Error("story-manifest.json tiene un formato inválido");
        }
        if (cancelled) {
          return;
        }
        const manifest = parsed;
        manifestRef.current = manifest;

        storage = new WebStorageAdapter({ dbName: "kataru-starter" });
        storageRef.current = storage;

        sceneLoader = new VirtualSceneLoader({ manifest });
        loaderRef.current = sceneLoader;

        assetCache = new SlidingAssetCache({
          manifest,
          onError: (assetId, error) => {
            console.error(`[Kataru] Error al cargar el asset "${assetId}":`, error);
          },
        });
        assetCacheRef.current = assetCache;

        const manager = new SceneManager({
          manifest,
          scenes: sceneLoader.asSceneLoader(),
          functions: collectCallFunctions(),
          onRenderUI: (uiPayload) => {
            if (!aliveRef.current) {
              return;
            }
            if (isUIFrame(uiPayload)) {
              setPayload(uiPayload);
            } else if (isUIWidget(uiPayload)) {
              setPayload(uiPayload);
            } else {
              console.error("[Kataru] Payload UI desconocido:", uiPayload);
            }
            refreshRuntime();
          },
          onWidgetCancel: () => {
            // rollback() con widget activo dispara onWidgetCancel: se desmonta
            // la terminal y el SceneManager restaura el frame anterior.
            if (!aliveRef.current) {
              return;
            }
            setPayload(null);
          },
          onBacklogChange: (entries) => {
            if (!aliveRef.current) {
              return;
            }
            setBacklogEntries(entries.slice(-BACKLOG_PAGE_SIZE));
          },
        });
        managerRef.current = manager;

        if (import.meta.hot) {
          const hot = import.meta.hot;
          const hmrClient = createKataruHmrClient({
            sceneManager: manager,
            sceneLoader,
            assetCache,
            manifestUrl: MANIFEST_URL,
            logger: {
              error: (...args: unknown[]) => {
                console.error("[Kataru HMR]", ...args);
              },
            },
            onUpdate: () => {
              if (aliveRef.current) {
                refreshRuntime();
              }
            },
          });
          const detach = hmrClient.attach(hot);
          hmrCleanup = () => {
            detach();
            hmrClient.dispose();
          };
          hot.dispose(() => {
            hmrCleanup?.();
          });
        }

        if (cancelled) {
          assetCache.dispose();
          storage.close();
          return;
        }

        setBootState("ready");
        await manager.start();
        if (cancelled) {
          return;
        }
        refreshRuntime();
      } catch (error) {
        console.error("[Kataru] Error al arrancar la novela:", error);
        if (!cancelled) {
          setBootState("error");
          setBootError(error instanceof Error ? error.message : String(error));
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      aliveRef.current = false;
      hmrCleanup?.();
      assetCache?.dispose();
      storage?.close();
      managerRef.current = null;
      loaderRef.current = null;
      assetCacheRef.current = null;
      storageRef.current = null;
      manifestRef.current = null;
    };
  }, []);

  const handleAdvance = (): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    void manager
      .advance()
      .catch((error: unknown) => console.error("[Kataru] advance falló:", error))
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleRollback = (): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    void manager
      .rollback()
      .catch((error: unknown) => console.error("[Kataru] rollback falló:", error))
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleRedo = (): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    void manager
      .redo()
      .catch((error: unknown) => console.error("[Kataru] redo falló:", error))
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleSelectChoice = (index: number): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    void manager
      .selectChoice(index)
      .catch((error: unknown) =>
        console.error("[Kataru] selectChoice falló:", error),
      )
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleToggleBacklog = (): void => {
    setBacklogOpen((current) => !current);
  };

  const handleFetchOlder = (): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    setBacklogEntries((current) => {
      const first = current[0];
      if (first === undefined) {
        return current;
      }
      const older = manager.getOlderBacklog(first.seq, BACKLOG_PAGE_SIZE);
      const known = new Set(current.map((entry) => entry.seq));
      const fresh = older.filter((entry) => !known.has(entry.seq));
      return fresh.length === 0 ? current : [...fresh, ...current];
    });
  };

  const handleSave = (): void => {
    const manager = managerRef.current;
    const storage = storageRef.current;
    if (manager === null || storage === null) {
      return;
    }
    void manager
      .saveTo(storage, SAVE_SLOT)
      .then(() => {
        if (aliveRef.current) {
          setNotice(`Partida guardada en ${SAVE_SLOT}.`);
        }
      })
      .catch((error: unknown) => {
        console.error("[Kataru] Error al guardar:", error);
        if (aliveRef.current) {
          setNotice("No se pudo guardar la partida.");
        }
      })
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleLoad = (): void => {
    const manager = managerRef.current;
    const storage = storageRef.current;
    if (manager === null || storage === null) {
      return;
    }
    void manager
      .loadFrom(storage, SAVE_SLOT)
      .then((loaded) => {
        if (!aliveRef.current) {
          return;
        }
        setNotice(
          loaded
            ? `Partida cargada desde ${SAVE_SLOT}.`
            : `No hay partida guardada en ${SAVE_SLOT}.`,
        );
      })
      .catch((error: unknown) => {
        console.error("[Kataru] Error al cargar:", error);
        if (aliveRef.current) {
          setNotice("No se pudo cargar la partida.");
        }
      })
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleRestart = (): void => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    void manager
      .start()
      .then(() => {
        if (aliveRef.current) {
          setNotice("Historia reiniciada.");
        }
      })
      .catch((error: unknown) =>
        console.error("[Kataru] Error al reiniciar:", error),
      )
      .finally(() => {
        if (aliveRef.current) {
          refreshRuntime();
        }
      });
  };

  const handleWidgetComplete = async (desbloqueado: boolean): Promise<void> => {
    const manager = managerRef.current;
    if (manager === null) {
      return;
    }
    // closeWidget() es el punto de reanudación: sale de status "widget",
    // avanza el ip del Call y vuelve a ejecutar el guion. Actualizamos el
    // store real antes para que el siguiente Call/diálogo lea el resultado.
    try {
      manager.getStore().set("intro", "sistemaDesbloqueado", desbloqueado);
    } catch (error) {
      console.error("[Kataru] No se pudo actualizar sistemaDesbloqueado:", error);
    }
    setPayload(null);
    try {
      await manager.closeWidget();
    } catch (error) {
      console.error("[Kataru] closeWidget falló:", error);
    }
    if (aliveRef.current) {
      refreshRuntime();
    }
  };

  const frame = payload !== null && isUIFrame(payload) ? payload : null;
  const widget = payload !== null && isUIWidget(payload) ? payload : null;
  const widgetConfig = widget !== null ? readWidgetConfig(widget) : null;

  return (
    <main className="app-shell">
      <div
        className="viewport"
        style={
          backgroundUrl !== null
            ? { backgroundImage: `url("${backgroundUrl}")` }
            : undefined
        }
      >
        <header className="app-header">
          <div>
            <p className="eyebrow">KataruEngine · Demo jugable</p>
            <h1>El Estudio de Lucía</h1>
          </div>
          {notice !== null && <p className="notice">{notice}</p>}
        </header>

        <div className="stage">
          {bootState === "loading" && (
            <section className="panel glass">
              <p>Cargando historia…</p>
            </section>
          )}
          {bootState === "error" && (
            <section className="panel glass">
              <h2>No se pudo iniciar la novela</h2>
              <p>{bootError ?? "Error desconocido"}</p>
            </section>
          )}

          {bootState === "ready" && (
            <>
              {frame !== null && frame.kind === "DIALOGUE" && (
                <DialogueBox frame={frame} onAdvance={handleAdvance} />
              )}
              {frame !== null && frame.kind === "CHOICE" && (
                <ChoiceMenu frame={frame} onSelect={handleSelectChoice} />
              )}
              {widget !== null && widgetConfig !== null && (
                widgetConfig.widgetId === "terminal-hack" ? (
                  <TerminalHackWidget
                    widgetId={widgetConfig.widgetId}
                    claveEsperada={widgetConfig.claveEsperada}
                    intentosMaximos={widgetConfig.intentosMaximos}
                    onComplete={(desbloqueado) => {
                      void handleWidgetComplete(desbloqueado);
                    }}
                  />
                ) : (
                  <section className="panel glass">
                    <h2>Widget activo: {widgetConfig.widgetId}</h2>
                    <p>Este widget no tiene vista registrada en la plantilla.</p>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => {
                        void handleWidgetComplete(false);
                      }}
                    >
                      Cerrar
                    </button>
                  </section>
                )
              )}
              {payload === null && status === "ended" && (
                <section className="panel glass ending-panel">
                  <h2>Fin de la demo</h2>
                  <p>
                    La escena terminó. Reinicia o carga la partida para explorar
                    otras opciones.
                  </p>
                </section>
              )}
            </>
          )}
        </div>

        {bootState === "ready" && (
          <>
            {backlogOpen && (
              <BacklogPanel
                entries={backlogEntries}
                onFetchOlder={handleFetchOlder}
                onClose={() => setBacklogOpen(false)}
              />
            )}
            <TimelineControls
              status={status}
              sceneId={sceneId}
              ip={ip}
              afinidad={afinidad}
              sistemaDesbloqueado={sistemaDesbloqueado}
              canRollback={canRollback}
              canRedo={canRedo}
              backlogOpen={backlogOpen}
              onAdvance={handleAdvance}
              onRollback={handleRollback}
              onRedo={handleRedo}
              onToggleBacklog={handleToggleBacklog}
              onSave={handleSave}
              onLoad={handleLoad}
              onRestart={handleRestart}
            />
          </>
        )}
      </div>
    </main>
  );
}
