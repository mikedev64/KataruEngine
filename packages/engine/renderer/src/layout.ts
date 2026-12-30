import type { SpriteAnchor } from "./types";

export type QuadGeometry = {
  x: number;
  y: number;
  width: number;
  height: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
};

/** Limita a 0..1; NaN se considera 0. */
export function clamp01(value: number): number {
  if (Number.isNaN(value)) {
    return 0;
  }
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function positiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Encuadre equivalente a object-fit: cover. El quad ocupa siempre el viewport
 * y el recorte se expresa con UVs dentro de [0, 1].
 */
export function computeCoverRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): QuadGeometry {
  const safeDstW = positiveFinite(dstW) ? dstW : 0;
  const safeDstH = positiveFinite(dstH) ? dstH : 0;

  if (
    !positiveFinite(srcW) ||
    !positiveFinite(srcH) ||
    !positiveFinite(dstW) ||
    !positiveFinite(dstH)
  ) {
    return {
      x: 0,
      y: 0,
      width: safeDstW,
      height: safeDstH,
      u0: 0,
      v0: 0,
      u1: 1,
      v1: 1,
    };
  }

  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;

  if (Math.abs(srcAspect - dstAspect) < 1e-12) {
    return { x: 0, y: 0, width: dstW, height: dstH, u0: 0, v0: 0, u1: 1, v1: 1 };
  }

  if (srcAspect > dstAspect) {
    // Imagen más ancha: recortar izquierda/derecha.
    const visible = clamp01(dstAspect / srcAspect);
    const margin = (1 - visible) / 2;
    return {
      x: 0,
      y: 0,
      width: dstW,
      height: dstH,
      u0: margin,
      v0: 0,
      u1: 1 - margin,
      v1: 1,
    };
  }

  // Imagen más alta: recortar arriba/abajo.
  const visible = clamp01(srcAspect / dstAspect);
  const margin = (1 - visible) / 2;
  return {
    x: 0,
    y: 0,
    width: dstW,
    height: dstH,
    u0: 0,
    v0: margin,
    u1: 1,
    v1: 1 - margin,
  };
}

export type SpriteRectOptions = {
  anchor: SpriteAnchor;
  x?: number;
  y?: number;
  scale?: number;
  maxHeightRatio?: number;
};

function anchorRatio(anchor: SpriteAnchor, x: number | undefined): number {
  switch (anchor) {
    case "left":
      return 0.22;
    case "center":
      return 0.5;
    case "right":
      return 0.78;
    case "custom": {
      const ratio = x ?? 0.5;
      return Number.isFinite(ratio) ? ratio : 0.5;
    }
    default:
      return 0.5;
  }
}

/**
 * Calcula el rect de un sprite en pantalla. (x, y) devueltos son la esquina
 * superior izquierda; `options.y` es la línea base inferior normalizada.
 */
export function computeSpriteRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  options: SpriteRectOptions,
): QuadGeometry {
  const safeDstW = positiveFinite(dstW) ? dstW : 0;
  const safeDstH = positiveFinite(dstH) ? dstH : 0;

  const rawScale = options.scale ?? 1;
  const scale = Number.isFinite(rawScale) ? rawScale : 1;
  const rawMaxHeightRatio = options.maxHeightRatio ?? 0.85;
  const maxHeightRatio = Number.isFinite(rawMaxHeightRatio)
    ? rawMaxHeightRatio
    : 0.85;

  const height = safeDstH * maxHeightRatio * scale;
  const aspect =
    positiveFinite(srcW) && positiveFinite(srcH) ? srcW / srcH : 1;
  const width = height * aspect;

  const centerRatio = anchorRatio(options.anchor, options.x);
  const centerX = centerRatio * safeDstW;
  const rawY = options.y ?? 1;
  const yRatio = Number.isFinite(rawY) ? rawY : 1;
  const bottom = yRatio * safeDstH;

  return {
    x: centerX - width / 2,
    y: bottom - height,
    width,
    height,
    u0: 0,
    v0: 0,
    u1: 1,
    v1: 1,
  };
}
