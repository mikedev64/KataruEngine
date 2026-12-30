import type { ChoiceFramePayload } from "@kataru/core";

export type ChoiceMenuProps = {
  frame: ChoiceFramePayload;
  onSelect: (index: number) => void;
};

/**
 * Contrato: ChoiceFramePayload de @kataru/core. Cada opción ya viene filtrada
 * por sus condiciones When; `option.index` es el índice original de la opción
 * en el bytecode y se envía a selectChoice(option.index).
 */
export function ChoiceMenu({ frame, onSelect }: ChoiceMenuProps) {
  return (
    <section className="choice-menu glass" aria-label="Opciones de elección">
      <p className="frame-meta">
        {frame.sceneId} · ip {frame.ip} · elige una opción
      </p>
      <div className="choice-list">
        {frame.options.map((option) => (
          <button
            key={option.index}
            type="button"
            className="choice-button"
            onClick={() => onSelect(option.index)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </section>
  );
}
