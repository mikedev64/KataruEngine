import { useRef, useState, type FormEvent } from "react";

export type TerminalHackWidgetProps = {
  widgetId: string;
  claveEsperada: string;
  intentosMaximos: number;
  onComplete: (desbloqueado: boolean) => void;
};

/**
 * Contrato: UIWidgetPayload de createWidgetUI("terminal-hack", ...). Mientras
 * el widget está activo, SceneManager permanece en status "widget"; al acertar
 * o cancelar llama a onComplete y el padre actualiza el store real antes de
 * closeWidget(), que reanuda el bytecode después de la instrucción Call.
 */
export function TerminalHackWidget({
  widgetId,
  claveEsperada,
  intentosMaximos,
  onComplete,
}: TerminalHackWidgetProps) {
  const maximo = Math.max(1, intentosMaximos);
  const [entrada, setEntrada] = useState("");
  const [intentosRestantes, setIntentosRestantes] = useState(maximo);
  const [mensaje, setMensaje] = useState(
    `Pista: el código tiene ${claveEsperada.length} cifras y empieza por ${claveEsperada.slice(0, 1)}.`,
  );
  const [bloqueado, setBloqueado] = useState(false);
  const finalizadoRef = useRef(false);

  const finalizar = (desbloqueado: boolean): void => {
    if (finalizadoRef.current) {
      return;
    }
    finalizadoRef.current = true;
    onComplete(desbloqueado);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (bloqueado) {
      return;
    }
    const intento = entrada.trim();
    if (intento.length === 0) {
      setMensaje("Escribe un código antes de enviar.");
      return;
    }
    if (intento === claveEsperada) {
      setMensaje("Acceso concedido. Desbloqueando sistema...");
      finalizar(true);
      return;
    }
    const restantes = Math.max(0, intentosRestantes - 1);
    setIntentosRestantes(restantes);
    setEntrada("");
    if (restantes === 0) {
      setBloqueado(true);
      setMensaje("Sin intentos. Terminal bloqueada.");
      finalizar(false);
      return;
    }
    setMensaje(
      `Código incorrecto. Intentos restantes: ${restantes}. Pista: la clave empieza por ${claveEsperada.slice(0, 1)} y termina por ${claveEsperada.slice(-1)}.`,
    );
  };

  return (
    <section className="terminal-widget glass" aria-label="Terminal de acceso">
      <header className="terminal-header">
        <span className="terminal-dot" aria-hidden="true" />
        <h2>terminal-hack</h2>
        <span className="frame-meta">{widgetId}</span>
      </header>
      <p className="terminal-message">{mensaje}</p>
      <p className="terminal-attempts">
        Intentos restantes: {intentosRestantes} / {maximo}
      </p>
      <form className="terminal-form" onSubmit={handleSubmit}>
        <label className="terminal-label" htmlFor="terminal-code">
          Código de acceso
        </label>
        <input
          id="terminal-code"
          className="terminal-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={entrada}
          onChange={(event) => setEntrada(event.target.value)}
          disabled={bloqueado}
        />
        <div className="terminal-actions">
          <button type="submit" className="primary-button" disabled={bloqueado}>
            Ejecutar
          </button>
          <button
            type="button"
            className="control-button"
            onClick={() => finalizar(false)}
          >
            Cancelar
          </button>
        </div>
      </form>
    </section>
  );
}
