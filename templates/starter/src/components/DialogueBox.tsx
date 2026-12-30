import type { DialogueFramePayload } from "@kataru/core";

export type DialogueBoxProps = {
  frame: DialogueFramePayload;
  onAdvance: () => void;
};

/**
 * Contrato: DialogueFramePayload de @kataru/core (sello KATARU_UI_FRAME,
 * kind "DIALOGUE"). `text` ya viene interpolado por SceneManager; `sceneId`
 * e `ip` identifican el frame actual. El clic/botón delega en advance().
 */
export function DialogueBox({ frame, onAdvance }: DialogueBoxProps) {
  return (
    <section
      className="dialogue-box glass"
      role="button"
      tabIndex={0}
      aria-label={`Diálogo de ${frame.speakerName}`}
      onClick={onAdvance}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) {
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onAdvance();
        }
      }}
    >
      <header className="dialogue-header">
        <span className="speaker-name" style={{ color: frame.speakerColor }}>
          {frame.speakerName}
        </span>
        <span className="frame-meta">
          {frame.sceneId} · ip {frame.ip}
        </span>
      </header>
      <p className="dialogue-text">{frame.text}</p>
      <footer className="dialogue-footer">
        <span className="dialogue-hint">Clic o Enter para continuar</span>
        <button
          type="button"
          className="primary-button"
          onClick={(event) => {
            event.stopPropagation();
            onAdvance();
          }}
        >
          Siguiente ▸
        </button>
      </footer>
    </section>
  );
}
