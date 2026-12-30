import type { SceneStatus } from "@kataru/core";
import type { RendererBackendKind } from "@kataru/renderer";

export type StageBackendStatus = {
  kind: RendererBackendKind;
  fallbackReason: string | null;
};

export type TimelineControlsProps = {
  status: SceneStatus;
  sceneId: string | null;
  ip: number;
  afinidad: number;
  sistemaDesbloqueado: boolean;
  canRollback: boolean;
  canRedo: boolean;
  backlogOpen: boolean;
  backendInfo: StageBackendStatus | null;
  onAdvance: () => void;
  onRollback: () => void;
  onRedo: () => void;
  onToggleBacklog: () => void;
  onSave: () => void;
  onLoad: () => void;
  onRestart: () => void;
};

/**
 * Contrato: SceneManager (advance, rollback, redo, canRollback, canRedo,
 * saveTo/loadFrom con WebStorageAdapter sobre IndexedDB). El badge muestra el
 * estado vivo de SceneManager y KataruStore para ver HMR/rollback en directo.
 */
export function TimelineControls({
  status,
  sceneId,
  ip,
  afinidad,
  sistemaDesbloqueado,
  canRollback,
  canRedo,
  backlogOpen,
  backendInfo,
  onAdvance,
  onRollback,
  onRedo,
  onToggleBacklog,
  onSave,
  onLoad,
  onRestart,
}: TimelineControlsProps) {
  const backendTitle =
    backendInfo === null
      ? undefined
      : backendInfo.fallbackReason !== null
        ? `Fallback desde WebGPU: ${backendInfo.fallbackReason}`
        : `Renderer activo: ${backendInfo.kind}`;

  return (
    <nav className="timeline-controls glass" aria-label="Controles de la novela">
      <div className="status-badge" title="Estado en vivo de SceneManager y KataruStore">
        <span>escena: {sceneId ?? "—"}</span>
        <span>ip: {ip}</span>
        <span>afinidad: {afinidad}</span>
        <span>sistema: {sistemaDesbloqueado ? "desbloqueado" : "bloqueado"}</span>
        <span>estado: {status}</span>
        {backendInfo !== null && (
          <span
            className="backend-badge"
            data-backend={backendInfo.kind}
            title={backendTitle}
          >
            renderer: {backendInfo.kind}
          </span>
        )}
      </div>
      <div className="timeline-buttons">
        <button
          type="button"
          className="control-button"
          onClick={onAdvance}
          disabled={status !== "dialogue"}
        >
          Siguiente
        </button>
        <button
          type="button"
          className="control-button"
          onClick={onRollback}
          disabled={!canRollback}
        >
          Retroceder
        </button>
        <button
          type="button"
          className="control-button"
          onClick={onRedo}
          disabled={!canRedo}
        >
          Rehacer
        </button>
        <button
          type="button"
          className="control-button"
          onClick={onToggleBacklog}
          aria-expanded={backlogOpen}
        >
          Historial
        </button>
        <button
          type="button"
          className="control-button"
          onClick={onSave}
          disabled={status === "idle"}
        >
          Guardar
        </button>
        <button type="button" className="control-button" onClick={onLoad}>
          Cargar
        </button>
        <button type="button" className="control-button" onClick={onRestart}>
          Reiniciar
        </button>
      </div>
    </nav>
  );
}
