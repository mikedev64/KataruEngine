import type { BacklogEntry } from "@kataru/core";

export type BacklogPanelProps = {
  entries: BacklogEntry[];
  onFetchOlder: () => void;
  onClose: () => void;
};

/**
 * Contrato: BacklogEntry[] de @kataru/core, en orden cronológico por `seq`.
 * onFetchOlder está pensado para getOlderBacklog(beforeSeq, limit); el panel no
 * conoce el SceneManager, solo recibe las entradas ya preparadas.
 */
export function BacklogPanel({ entries, onFetchOlder, onClose }: BacklogPanelProps) {
  return (
    <aside className="backlog-panel glass" aria-label="Historial de diálogo">
      <header className="backlog-header">
        <h2>Historial</h2>
        <button type="button" className="control-button" onClick={onClose}>
          Cerrar
        </button>
      </header>
      <button
        type="button"
        className="control-button backlog-older"
        onClick={onFetchOlder}
        disabled={entries.length === 0}
      >
        Cargar anteriores
      </button>
      <ol className="backlog-list">
        {entries.map((entry) => (
          <li key={entry.seq} className="backlog-entry">
            <div className="backlog-meta">
              <span className="speaker-name" style={{ color: entry.speakerColor }}>
                {entry.speakerName}
              </span>
              <span className="frame-meta">
                {entry.sceneId} · ip {entry.ip}
              </span>
            </div>
            <p>{entry.text}</p>
          </li>
        ))}
      </ol>
      {entries.length === 0 && (
        <p className="empty-note">Aún no hay diálogo en el historial.</p>
      )}
    </aside>
  );
}
