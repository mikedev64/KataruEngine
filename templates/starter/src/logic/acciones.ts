import { createWidgetUI, type UIWidgetPayload } from "@kataru/core";
import type { SpriteAnchor, TransitionKind } from "@kataru/renderer";
import { getStageTarget, isTransitionKind } from "../stage/stage-bridge";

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

function parseTransition(
  action: string,
  value: string | undefined,
): TransitionKind | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !isTransitionKind(value)) {
    throw new TypeError(`${action} recibió una transición inválida: ${String(value)}`);
  }
  return value;
}

export function cambiarFondo(
  props: KataruProps,
  assetId: string,
  transicion?: string,
  duracionMs?: number,
): void {
  void props;
  if (typeof assetId !== "string" || assetId.length === 0) {
    throw new TypeError("cambiarFondo esperaba un assetId de texto no vacío");
  }
  const transition = parseTransition("cambiarFondo", transicion);
  let duration: number | undefined;
  if (duracionMs !== undefined) {
    if (
      typeof duracionMs !== "number" ||
      !Number.isFinite(duracionMs) ||
      duracionMs < 0
    ) {
      throw new TypeError(
        `cambiarFondo recibió una duración inválida: ${String(duracionMs)}`,
      );
    }
    duration = duracionMs;
  }
  getStageTarget()?.setBackground(assetId, transition, duration);
}

export function mostrarSprite(
  props: KataruProps,
  id: string,
  assetId: string,
  posicion?: string,
  transicion?: string,
): void {
  void props;
  if (typeof id !== "string" || id.length === 0) {
    throw new TypeError("mostrarSprite esperaba un id de texto no vacío");
  }
  if (typeof assetId !== "string" || assetId.length === 0) {
    throw new TypeError("mostrarSprite esperaba un assetId de texto no vacío");
  }

  let anchor: SpriteAnchor = "center";
  if (posicion !== undefined) {
    if (posicion !== "left" && posicion !== "center" && posicion !== "right") {
      throw new TypeError(
        `mostrarSprite recibió una posición inválida: ${String(posicion)}`,
      );
    }
    anchor = posicion;
  }

  let transition: TransitionKind = "crossfade";
  if (transicion !== undefined) {
    const parsed = parseTransition("mostrarSprite", transicion);
    if (parsed !== undefined) {
      transition = parsed;
    }
  }

  getStageTarget()?.showSprite({
    id,
    assetId,
    anchor,
    transition,
  });
}

export function ocultarSprite(
  props: KataruProps,
  id: string,
  transicion?: string,
): void {
  void props;
  if (typeof id !== "string" || id.length === 0) {
    throw new TypeError("ocultarSprite esperaba un id de texto no vacío");
  }
  const transition = parseTransition("ocultarSprite", transicion);
  getStageTarget()?.hideSprite(id, transition);
}
