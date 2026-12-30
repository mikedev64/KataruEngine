import { clamp01 } from "./layout";
import type { RenderFrame, RenderQuad } from "./types";

/** 16 floats por instancia = 64 bytes (múltiplo de 16 para WGSL). */
export const INSTANCE_STRIDE_FLOATS = 16;
export const INSTANCE_STRIDE_BYTES = INSTANCE_STRIDE_FLOATS * 4;

/**
 * Posición de cada campo dentro de la instancia:
 * - 0..3: x, y, width, height
 * - 4..7: u0, v0, u1, v1
 * - 8..11: r, g, b, a
 * - 12: opacity
 * - 13: flipX (0 o 1)
 * - 14: zIndex
 * - 15: kind (0 = background, 1 = sprite)
 */
export const INSTANCE_OFFSETS = {
  x: 0,
  y: 1,
  width: 2,
  height: 3,
  u0: 4,
  v0: 5,
  u1: 6,
  v1: 7,
  r: 8,
  g: 9,
  b: 10,
  a: 11,
  opacity: 12,
  flipX: 13,
  zIndex: 14,
  kind: 15,
} as const;

function assertFiniteNumber(value: number, field: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(
      `SpriteInstanceBuffer: el campo "${field}" debe ser un número finito (recibido ${String(value)})`,
    );
  }
}

export class SpriteInstanceBuffer {
  private buffer: Float32Array;
  private capacity: number;
  private count = 0;

  constructor(initialCapacity = 32) {
    if (
      typeof initialCapacity !== "number" ||
      !Number.isInteger(initialCapacity) ||
      initialCapacity < 1
    ) {
      throw new RangeError(
        `SpriteInstanceBuffer: capacidad inicial inválida (${String(initialCapacity)}); se esperaba un entero >= 1`,
      );
    }
    this.capacity = initialCapacity;
    this.buffer = new Float32Array(initialCapacity * INSTANCE_STRIDE_FLOATS);
  }

  reset(): void {
    this.count = 0;
  }

  pushQuad(quad: RenderQuad): void {
    assertFiniteNumber(quad.x, "x");
    assertFiniteNumber(quad.y, "y");
    assertFiniteNumber(quad.width, "width");
    assertFiniteNumber(quad.height, "height");
    assertFiniteNumber(quad.u0, "u0");
    assertFiniteNumber(quad.v0, "v0");
    assertFiniteNumber(quad.u1, "u1");
    assertFiniteNumber(quad.v1, "v1");
    assertFiniteNumber(quad.r, "r");
    assertFiniteNumber(quad.g, "g");
    assertFiniteNumber(quad.b, "b");
    assertFiniteNumber(quad.a, "a");
    assertFiniteNumber(quad.opacity, "opacity");
    assertFiniteNumber(quad.zIndex, "zIndex");

    let kindValue: number;
    if (quad.kind === "background") {
      kindValue = 0;
    } else if (quad.kind === "sprite") {
      kindValue = 1;
    } else {
      throw new TypeError(
        `SpriteInstanceBuffer: kind inválido (${String(quad.kind)}); se esperaba "background" o "sprite"`,
      );
    }

    const needed = this.count + 1;
    if (needed > this.capacity) {
      const nextCapacity = Math.max(needed, this.capacity * 2);
      const next = new Float32Array(nextCapacity * INSTANCE_STRIDE_FLOATS);
      // Preserva las instancias ya escritas (count * 16 floats).
      next.set(this.buffer.subarray(0, this.count * INSTANCE_STRIDE_FLOATS), 0);
      this.buffer = next;
      this.capacity = nextCapacity;
    }

    const base = this.count * INSTANCE_STRIDE_FLOATS;
    this.buffer[base + INSTANCE_OFFSETS.x] = quad.x;
    this.buffer[base + INSTANCE_OFFSETS.y] = quad.y;
    this.buffer[base + INSTANCE_OFFSETS.width] = quad.width;
    this.buffer[base + INSTANCE_OFFSETS.height] = quad.height;
    this.buffer[base + INSTANCE_OFFSETS.u0] = quad.u0;
    this.buffer[base + INSTANCE_OFFSETS.v0] = quad.v0;
    this.buffer[base + INSTANCE_OFFSETS.u1] = quad.u1;
    this.buffer[base + INSTANCE_OFFSETS.v1] = quad.v1;
    // Clamp explícito a 0..1 para tint RGBA y opacity.
    this.buffer[base + INSTANCE_OFFSETS.r] = clamp01(quad.r);
    this.buffer[base + INSTANCE_OFFSETS.g] = clamp01(quad.g);
    this.buffer[base + INSTANCE_OFFSETS.b] = clamp01(quad.b);
    this.buffer[base + INSTANCE_OFFSETS.a] = clamp01(quad.a);
    this.buffer[base + INSTANCE_OFFSETS.opacity] = clamp01(quad.opacity);
    this.buffer[base + INSTANCE_OFFSETS.flipX] = quad.flipX ? 1 : 0;
    this.buffer[base + INSTANCE_OFFSETS.zIndex] = quad.zIndex;
    this.buffer[base + INSTANCE_OFFSETS.kind] = kindValue;
    this.count += 1;
  }

  packFrame(frame: RenderFrame): Float32Array {
    this.reset();
    for (const quad of frame.quads) {
      this.pushQuad(quad);
    }
    return this.buffer.subarray(0, this.count * INSTANCE_STRIDE_FLOATS);
  }

  getCount(): number {
    return this.count;
  }

  getCapacity(): number {
    return this.capacity;
  }

  /** Tamaño en bytes del arreglo subyacente (capacity * 16 floats * 4 bytes). */
  getByteLength(): number {
    return this.buffer.byteLength;
  }

  getRawBuffer(): Float32Array {
    return this.buffer;
  }
}
