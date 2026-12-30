import type { SceneStatus } from "@kataru/core";

export type TimelineControlsProps = {
  status: SceneStatus;
  sceneId: string | null;
  ip: number;
  afinidad: number;
  sistemaDesbloqueado: boolean;
  canRollback: boolean;
  canRedo: boolean;
  backlogOpen: boolean;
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
  onAdvance,
  onRollback,
  onRedo,
  onToggleBacklog,
  onSave,
  onLoad,
  onRestart,
}: TimelineControlsProps) {
  return (
    <nav className="timeline-controls glass" aria-label="Controles de la novela">
      <div className="status-badge" title="Estado en vivo de SceneManager y KataruStore">
        <span>escena: {sceneId ?? "—"}</span>
        <span>ip: {ip}</span>
        <span>afinidad: {afinidad}</span>
        <span>sistema: {sistemaDesbloqueado ? "desbloqueado" : "bloqueado"}</span>
        <span>estado: {status}</span>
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
