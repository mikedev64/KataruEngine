import { createWidgetUI, type UIWidgetPayload } from "@kataru/core";

// Acciones invocables por Call desde los guiones .kat.
// Los tipos KataruProps vienen de types/kataru.types.d.ts (autogenerado) y
// obligan a usar props.scene.<escena>.<variable>.get()/.set().

export function subirVisitas(props: KataruProps): void {
  const actual = props.scene.intro.visitas.get();
  props.scene.intro.visitas.set(actual + 1);
}

export function ajustarAfinidad(props: KataruProps, delta: unknown): void {
  if (typeof delta !== "number" || Number.isNaN(delta)) {
    throw new TypeError("ajustarAfinidad esperaba un delta numérico");
  }
  const actual = props.scene.intro.afinidad.get();
  props.scene.intro.afinidad.set(actual + delta);
}

export function abrirTerminal(props: KataruProps, claveEsperada: unknown): UIWidgetPayload {
  void props;
  if (typeof claveEsperada !== "string" || claveEsperada.length === 0) {
    throw new TypeError("abrirTerminal esperaba una clave de texto no vacía");
  }
  // createWidgetUI devuelve un UIWidgetPayload con sello KATARU_UI_WIDGET:
  // SceneManager pausa la escena en status "widget" hasta closeWidget().
  return createWidgetUI("terminal-hack", {
    claveEsperada,
    intentosMaximos: 3,
  });
}

export function registrarResultadoTerminal(
  props: KataruProps,
  desbloqueado: unknown,
): void {
  if (typeof desbloqueado !== "boolean") {
    throw new TypeError("registrarResultadoTerminal esperaba un booleano");
  }
  props.scene.intro.sistemaDesbloqueado.set(desbloqueado);
}
