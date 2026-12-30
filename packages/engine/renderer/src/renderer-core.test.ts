import { describe, expect, it } from "vitest";
import {
  INSTANCE_OFFSETS,
  INSTANCE_STRIDE_BYTES,
  INSTANCE_STRIDE_FLOATS,
  SpriteInstanceBuffer,
  StageController,
  clamp01,
  computeCoverRect,
  computeSpriteRect,
  type RenderQuad,
  type StageSnapshot,
} from "./index";

function makeQuad(overrides: Partial<RenderQuad> = {}): RenderQuad {
  return {
    assetId: "a",
    kind: "background",
    x: 1,
    y: 2,
    width: 3,
    height: 4,
    u0: 0.1,
    v0: 0.2,
    u1: 0.3,
    v1: 0.4,
    r: 0.5,
    g: 0.6,
    b: 0.7,
    a: 0.8,
    opacity: 0.5,
    flipX: true,
    zIndex: 7,
    ...overrides,
  };
}

describe("layout.ts", () => {
  it("clamp01 maneja NaN y extremos", () => {
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0)).toBe(0);
    expect(clamp01(0.25)).toBe(0.25);
    expect(clamp01(1)).toBe(1);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(-Infinity)).toBe(0);
    expect(clamp01(Infinity)).toBe(1);
  });

  it("computeCoverRect recorta UV horizontal, vertical y respeta misma proporción", () => {
    const wider = computeCoverRect(2000, 1000, 1000, 1000);
    expect(wider.x).toBe(0);
    expect(wider.y).toBe(0);
    expect(wider.width).toBe(1000);
    expect(wider.height).toBe(1000);
    expect(wider.u0).toBeCloseTo(0.25);
    expect(wider.u1).toBeCloseTo(0.75);
    expect(wider.v0).toBe(0);
    expect(wider.v1).toBe(1);

    const taller = computeCoverRect(1000, 2000, 1000, 1000);
    expect(taller.u0).toBe(0);
    expect(taller.u1).toBe(1);
    expect(taller.v0).toBeCloseTo(0.25);
    expect(taller.v1).toBeCloseTo(0.75);

    const same = computeCoverRect(1600, 900, 1280, 720);
    expect(same).toEqual({
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      u0: 0,
      v0: 0,
      u1: 1,
      v1: 1,
    });
  });

  it("computeCoverRect con dimensiones 0, negativas o no finitas evita NaN/Infinity", () => {
    const cases = [
      computeCoverRect(0, 100, 1280, 720),
      computeCoverRect(-10, 100, 1280, 720),
      computeCoverRect(100, Number.NaN, 1280, 720),
      computeCoverRect(100, 100, 0, 720),
      computeCoverRect(100, 100, -1280, 720),
      computeCoverRect(100, 100, Number.POSITIVE_INFINITY, 720),
    ];
    for (const geo of cases) {
      expect(geo.u0).toBe(0);
      expect(geo.v0).toBe(0);
      expect(geo.u1).toBe(1);
      expect(geo.v1).toBe(1);
      for (const value of Object.values(geo)) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it("computeSpriteRect coloca left/center/right/custom con scale, maxHeightRatio y aspect ratio", () => {
    const center = computeSpriteRect(400, 600, 1000, 800, { anchor: "center" });
    const expectedHeight = 800 * 0.85;
    const expectedWidth = expectedHeight * (400 / 600);
    expect(center.height).toBeCloseTo(expectedHeight);
    expect(center.width).toBeCloseTo(expectedWidth);
    expect(center.x).toBeCloseTo(500 - expectedWidth / 2);
    expect(center.y).toBeCloseTo(800 - expectedHeight);
    expect(center.u0).toBe(0);
    expect(center.v0).toBe(0);
    expect(center.u1).toBe(1);
    expect(center.v1).toBe(1);

    const left = computeSpriteRect(400, 600, 1000, 800, { anchor: "left" });
    expect(left.x).toBeCloseTo(0.22 * 1000 - expectedWidth / 2);

    const right = computeSpriteRect(400, 600, 1000, 800, { anchor: "right" });
    expect(right.x).toBeCloseTo(0.78 * 1000 - expectedWidth / 2);

    const custom = computeSpriteRect(400, 600, 1000, 800, {
      anchor: "custom",
      x: 0.3,
    });
    expect(custom.x).toBeCloseTo(0.3 * 1000 - expectedWidth / 2);

    const scaled = computeSpriteRect(400, 600, 1000, 800, {
      anchor: "center",
      scale: 0.5,
      maxHeightRatio: 0.5,
      y: 0.5,
    });
    const scaledHeight = 800 * 0.5 * 0.5;
    const scaledWidth = scaledHeight * (400 / 600);
    expect(scaled.height).toBeCloseTo(scaledHeight);
    expect(scaled.width).toBeCloseTo(scaledWidth);
    expect(scaled.y).toBeCloseTo(0.5 * 800 - scaledHeight);
  });

  it("computeSpriteRect usa proporción 1:1 cuando srcW o srcH no son positivos", () => {
    const fallback = computeSpriteRect(0, 600, 1000, 800, { anchor: "center" });
    const height = 800 * 0.85;
    expect(fallback.height).toBeCloseTo(height);
    expect(fallback.width).toBeCloseTo(height);
    expect(fallback.x).toBeCloseTo(500 - height / 2);
  });
});

describe("SpriteInstanceBuffer", () => {
  it("expone stride y offsets exactos", () => {
    expect(INSTANCE_STRIDE_FLOATS).toBe(16);
    expect(INSTANCE_STRIDE_BYTES).toBe(64);
    expect(INSTANCE_OFFSETS).toEqual({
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
    });
  });

  it("valida capacidad inicial", () => {
    expect(() => new SpriteInstanceBuffer(0)).toThrow(RangeError);
    expect(() => new SpriteInstanceBuffer(-1)).toThrow(RangeError);
    expect(() => new SpriteInstanceBuffer(1.5)).toThrow(RangeError);
    const buffer = new SpriteInstanceBuffer();
    expect(buffer.getCapacity()).toBe(32);
    expect(buffer.getCount()).toBe(0);
    expect(buffer.getRawBuffer().length).toBe(32 * 16);
    expect(buffer.getByteLength()).toBe(32 * INSTANCE_STRIDE_BYTES);
  });

  it("empaqueta cada campo en su offset exacto y hace clamp de tint/opacity", () => {
    const buffer = new SpriteInstanceBuffer(4);
    const quad = makeQuad({
      kind: "sprite",
      r: -0.2,
      g: 2,
      b: 0.25,
      a: 0.5,
      opacity: 1.5,
      flipX: true,
      zIndex: -3,
    });
    const frame = buffer.packFrame({
      width: 100,
      height: 100,
      clearColor: [0, 0, 0, 1],
      quads: [quad],
    });
    expect(frame).toHaveLength(INSTANCE_STRIDE_FLOATS);
    expect(buffer.getCount()).toBe(1);

    expect(frame[INSTANCE_OFFSETS.x]).toBe(1);
    expect(frame[INSTANCE_OFFSETS.y]).toBe(2);
    expect(frame[INSTANCE_OFFSETS.width]).toBe(3);
    expect(frame[INSTANCE_OFFSETS.height]).toBe(4);
    expect(frame[INSTANCE_OFFSETS.u0]).toBeCloseTo(0.1);
    expect(frame[INSTANCE_OFFSETS.v0]).toBeCloseTo(0.2);
    expect(frame[INSTANCE_OFFSETS.u1]).toBeCloseTo(0.3);
    expect(frame[INSTANCE_OFFSETS.v1]).toBeCloseTo(0.4);
    expect(frame[INSTANCE_OFFSETS.r]).toBe(0);
    expect(frame[INSTANCE_OFFSETS.g]).toBe(1);
    expect(frame[INSTANCE_OFFSETS.b]).toBeCloseTo(0.25);
    expect(frame[INSTANCE_OFFSETS.a]).toBeCloseTo(0.5);
    expect(frame[INSTANCE_OFFSETS.opacity]).toBe(1);
    expect(frame[INSTANCE_OFFSETS.flipX]).toBe(1);
    expect(frame[INSTANCE_OFFSETS.zIndex]).toBe(-3);
    expect(frame[INSTANCE_OFFSETS.kind]).toBe(1);

    const background = buffer.packFrame({
      width: 100,
      height: 100,
      clearColor: [0, 0, 0, 1],
      quads: [makeQuad({ kind: "background", flipX: false })],
    });
    expect(background[INSTANCE_OFFSETS.kind]).toBe(0);
    expect(background[INSTANCE_OFFSETS.flipX]).toBe(0);
  });

  it("crece geométricamente preservando los datos previos", () => {
    const buffer = new SpriteInstanceBuffer(2);
    buffer.pushQuad(makeQuad({ x: 10 }));
    buffer.pushQuad(makeQuad({ x: 20 }));
    const oldRaw = buffer.getRawBuffer();
    expect(buffer.getCapacity()).toBe(2);

    buffer.pushQuad(makeQuad({ x: 30 }));
    expect(buffer.getCapacity()).toBe(4);
    expect(buffer.getCount()).toBe(3);
    const raw = buffer.getRawBuffer();
    expect(raw).not.toBe(oldRaw);
    expect(raw.length).toBe(4 * 16);
    expect(raw[0]).toBe(10);
    expect(raw[16]).toBe(20);
    expect(raw[32]).toBe(30);
  });

  it("packFrame reutiliza el buffer subyacente sin realojar y devuelve subarray exacto", () => {
    const buffer = new SpriteInstanceBuffer(4);
    const rawBefore = buffer.getRawBuffer();
    const frame = buffer.packFrame({
      width: 100,
      height: 100,
      clearColor: [0, 0, 0, 1],
      quads: [makeQuad({ x: 1 }), makeQuad({ x: 2 })],
    });
    expect(frame).toHaveLength(2 * INSTANCE_STRIDE_FLOATS);
    expect(buffer.getRawBuffer()).toBe(rawBefore);
    expect(frame.buffer).toBe(rawBefore.buffer);
    expect(buffer.getCount()).toBe(2);

    // Segunda pasada estable sin crecimiento: mismo buffer.
    const frame2 = buffer.packFrame({
      width: 100,
      height: 100,
      clearColor: [0, 0, 0, 1],
      quads: [makeQuad({ x: 3 })],
    });
    expect(frame2).toHaveLength(INSTANCE_STRIDE_FLOATS);
    expect(buffer.getRawBuffer()).toBe(rawBefore);
    expect(frame2.buffer).toBe(rawBefore.buffer);
    expect(frame2[0]).toBe(3);
  });

  it("rechaza NaN e Infinity al empacar", () => {
    const buffer = new SpriteInstanceBuffer(2);
    expect(() => buffer.pushQuad(makeQuad({ x: Number.NaN }))).toThrow(TypeError);
    expect(() =>
      buffer.pushQuad(makeQuad({ opacity: Number.POSITIVE_INFINITY })),
    ).toThrow(TypeError);
    expect(() => buffer.pushQuad(makeQuad({ zIndex: Number.NaN }))).toThrow(
      TypeError,
    );
    expect(() =>
      buffer.packFrame({
        width: 100,
        height: 100,
        clearColor: [0, 0, 0, 1],
        quads: [makeQuad({ u1: Number.NEGATIVE_INFINITY })],
      }),
    ).toThrow(TypeError);
  });
});

function spriteQuads(controller: StageController): RenderQuad[] {
  return controller.buildFrame().quads.filter((quad) => quad.kind === "sprite");
}

function backgroundQuads(controller: StageController): RenderQuad[] {
  return controller
    .buildFrame()
    .quads.filter((quad) => quad.kind === "background");
}

describe("StageController", () => {
  it("inicializa con defaults, aplica clearColor y reemplaza fondo con none", () => {
    const controller = new StageController({
      width: 1000,
      height: 500,
      clearColor: [0.1, 0.2, 0.3, 1],
    });
    const initial = controller.buildFrame();
    expect(initial.width).toBe(1000);
    expect(initial.height).toBe(500);
    expect(initial.clearColor).toEqual([0.1, 0.2, 0.3, 1]);
    expect(initial.quads).toHaveLength(0);

    controller.setTextureSize("a", 1000, 500);
    controller.setTextureSize("b", 1000, 500);
    controller.setBackground({ assetId: "a" });
    let frame = controller.buildFrame();
    expect(frame.quads).toHaveLength(1);
    expect(frame.quads[0]).toMatchObject({
      assetId: "a",
      kind: "background",
      x: 0,
      y: 0,
      width: 1000,
      height: 500,
      opacity: 1,
      r: 1,
      g: 1,
      b: 1,
      a: 1,
    });

    controller.setBackground({ assetId: "b", transition: "none" });
    frame = controller.buildFrame();
    expect(frame.quads.map((quad) => quad.assetId)).toEqual(["b"]);
    expect(controller.hasActiveTransitions()).toBe(false);
  });

  it("transición crossfade: t=0, 0.5 y 1", () => {
    const controller = new StageController({ width: 1000, height: 500 });
    controller.setTextureSize("a", 1000, 500);
    controller.setTextureSize("b", 1000, 500);
    controller.setBackground({ assetId: "a" });
    controller.setBackground({
      assetId: "b",
      transition: "crossfade",
      durationMs: 100,
    });
    expect(controller.hasActiveTransitions()).toBe(true);

    let quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["a"]);
    expect(quads[0]?.opacity).toBe(1);

    expect(controller.step(50)).toBe(true);
    quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["a", "b"]);
    expect(quads[0]?.opacity).toBeCloseTo(0.5);
    expect(quads[1]?.opacity).toBeCloseTo(0.5);

    expect(controller.step(50)).toBe(false);
    quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["b"]);
    expect(quads[0]?.opacity).toBe(1);
    expect(controller.hasActiveTransitions()).toBe(false);
  });

  it("transición fade: t=0.25, 0.5, 0.75 y 1", () => {
    const controller = new StageController({ width: 1000, height: 500 });
    controller.setTextureSize("a", 1000, 500);
    controller.setTextureSize("b", 1000, 500);
    controller.setBackground({ assetId: "a" });
    controller.setBackground({
      assetId: "b",
      transition: "fade",
      durationMs: 100,
    });

    expect(controller.step(25)).toBe(true);
    let quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["a"]);
    expect(quads[0]?.opacity).toBeCloseTo(0.5);

    expect(controller.step(25)).toBe(true);
    quads = backgroundQuads(controller);
    expect(quads).toHaveLength(0);

    expect(controller.step(25)).toBe(true);
    quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["b"]);
    expect(quads[0]?.opacity).toBeCloseTo(0.5);

    expect(controller.step(25)).toBe(false);
    quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["b"]);
    expect(quads[0]?.opacity).toBe(1);
  });

  it("transiciones slide-left y slide-right desplazan entrante y saliente", () => {
    const left = new StageController({ width: 1000, height: 500 });
    left.setTextureSize("a", 1000, 500);
    left.setTextureSize("b", 1000, 500);
    left.setBackground({ assetId: "a" });
    left.setBackground({
      assetId: "b",
      transition: "slide-left",
      durationMs: 100,
    });

    let quads = backgroundQuads(left);
    expect(quads.map((quad) => [quad.assetId, quad.x])).toEqual([
      ["a", 0],
      ["b", 1000],
    ]);
    left.step(50);
    quads = backgroundQuads(left);
    expect(quads.map((quad) => [quad.assetId, quad.x])).toEqual([
      ["a", -500],
      ["b", 500],
    ]);
    left.step(50);
    quads = backgroundQuads(left);
    expect(quads.map((quad) => [quad.assetId, quad.x])).toEqual([["b", 0]]);

    const right = new StageController({ width: 1000, height: 500 });
    right.setTextureSize("a", 1000, 500);
    right.setTextureSize("b", 1000, 500);
    right.setBackground({ assetId: "a" });
    right.setBackground({
      assetId: "b",
      transition: "slide-right",
      durationMs: 100,
    });

    quads = backgroundQuads(right);
    expect(quads.map((quad) => [quad.assetId, quad.x])).toEqual([
      ["a", 0],
      ["b", -1000],
    ]);
    right.step(50);
    quads = backgroundQuads(right);
    expect(quads.map((quad) => [quad.assetId, quad.x])).toEqual([
      ["a", 500],
      ["b", -500],
    ]);
    right.step(50);
    quads = backgroundQuads(right);
    expect(quads.map((quad) => [quad.assetId, quad.x])).toEqual([["b", 0]]);
  });

  it("setBackground({ assetId: null }) hace salida limpia con o sin transición", () => {
    const controller = new StageController({ width: 1000, height: 500 });
    controller.setTextureSize("a", 1000, 500);
    controller.setBackground({ assetId: "a" });
    controller.setBackground({ assetId: null });
    expect(backgroundQuads(controller)).toHaveLength(0);
    expect(controller.hasActiveTransitions()).toBe(false);

    controller.setBackground({ assetId: "a" });
    controller.setBackground({
      assetId: null,
      transition: "fade",
      durationMs: 100,
    });
    controller.step(25);
    let quads = backgroundQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["a"]);
    expect(quads[0]?.opacity).toBeCloseTo(0.5);
    expect(controller.step(75)).toBe(false);
    expect(backgroundQuads(controller)).toHaveLength(0);
    expect(controller.getSnapshot().background).toBeNull();
  });

  it("muestra, actualiza, reemplaza y oculta sprites; hideSprite inexistente devuelve false", () => {
    const controller = new StageController({ width: 1000, height: 800 });
    controller.setTextureSize("s1", 400, 600);
    controller.setTextureSize("s2", 400, 600);

    controller.showSprite({ id: "hero", assetId: "s1", zIndex: 2 });
    let quads = spriteQuads(controller);
    expect(quads).toHaveLength(1);
    expect(quads[0]).toMatchObject({
      assetId: "s1",
      kind: "sprite",
      opacity: 1,
      flipX: false,
      zIndex: 2,
    });

    // Mismo id y mismo assetId: actualiza transform/ancla/opacidad sin capa saliente.
    controller.showSprite({
      id: "hero",
      assetId: "s1",
      anchor: "left",
      scale: 0.5,
      opacity: 0.7,
      flipX: true,
      zIndex: 5,
      tint: [1, 0, 0, 1],
    });
    quads = spriteQuads(controller);
    expect(quads).toHaveLength(1);
    expect(quads[0]?.assetId).toBe("s1");
    expect(quads[0]?.opacity).toBeCloseTo(0.7);
    expect(quads[0]?.flipX).toBe(true);
    expect(quads[0]?.zIndex).toBe(5);
    expect(quads[0]?.r).toBe(1);
    expect(quads[0]?.g).toBe(0);

    // Reemplazo de assetId con crossfade: el anterior pasa a saliente.
    controller.showSprite({
      id: "hero",
      assetId: "s2",
      transition: "crossfade",
      durationMs: 100,
    });
    expect(controller.hasActiveTransitions()).toBe(true);
    expect(spriteQuads(controller).map((quad) => quad.assetId)).toEqual(["s1"]);

    controller.step(50);
    quads = spriteQuads(controller);
    expect(quads.map((quad) => quad.assetId).sort()).toEqual(["s1", "s2"]);
    const outgoing = quads.find((quad) => quad.assetId === "s1");
    const incoming = quads.find((quad) => quad.assetId === "s2");
    expect(outgoing?.opacity).toBeCloseTo(0.35);
    expect(incoming?.opacity).toBeCloseTo(0.5);
    expect(controller.step(50)).toBe(false);
    quads = spriteQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["s2"]);
    expect(quads[0]?.opacity).toBe(1);

    // hideSprite inexistente.
    expect(controller.hideSprite("fantasma")).toBe(false);

    // hideSprite con transición.
    expect(controller.hideSprite("hero", "fade", 100)).toBe(true);
    controller.step(25);
    quads = spriteQuads(controller);
    expect(quads.map((quad) => quad.assetId)).toEqual(["s2"]);
    expect(quads[0]?.opacity).toBeCloseTo(0.5);
    expect(controller.step(75)).toBe(false);
    expect(spriteQuads(controller)).toHaveLength(0);

    // hideSprite directo con none / durationMs 0.
    controller.showSprite({ id: "x", assetId: "s1" });
    expect(controller.hideSprite("x", "none", 500)).toBe(true);
    expect(spriteQuads(controller)).toHaveLength(0);
    controller.showSprite({ id: "y", assetId: "s1" });
    expect(controller.hideSprite("y", "fade", 0)).toBe(true);
    expect(spriteQuads(controller)).toHaveLength(0);
  });

  it("clearSprites directo y con transición", () => {
    const controller = new StageController({ width: 1000, height: 800 });
    controller.setTextureSize("s", 400, 600);
    controller.showSprite({ id: "a", assetId: "s" });
    controller.showSprite({ id: "b", assetId: "s" });
    controller.clearSprites();
    expect(spriteQuads(controller)).toHaveLength(0);
    expect(controller.hasActiveTransitions()).toBe(false);

    controller.showSprite({ id: "a", assetId: "s" });
    controller.showSprite({ id: "b", assetId: "s" });
    controller.clearSprites("fade", 100);
    expect(controller.hasActiveTransitions()).toBe(true);
    controller.step(25);
    expect(spriteQuads(controller)).toHaveLength(2);
    controller.step(75);
    expect(spriteQuads(controller)).toHaveLength(0);
    expect(controller.hasActiveTransitions()).toBe(false);
  });

  it("orden determinista: fondos primero y sprites por zIndex con desempate por inserción", () => {
    const controller = new StageController({ width: 1000, height: 500 });
    controller.setTextureSize("bg", 1000, 500);
    controller.setBackground({ assetId: "bg" });
    controller.showSprite({ id: "a", assetId: "sa", zIndex: 2 });
    controller.showSprite({ id: "b", assetId: "sb", zIndex: 1 });
    controller.showSprite({ id: "c", assetId: "sc", zIndex: 1 });
    controller.showSprite({ id: "d", assetId: "sd", zIndex: 0 });
    controller.showSprite({ id: "neg", assetId: "sn", zIndex: -5 });

    const quads = controller.buildFrame().quads;
    expect(quads[0]?.kind).toBe("background");
    expect(quads[0]?.assetId).toBe("bg");
    expect(quads.slice(1).map((quad) => quad.assetId)).toEqual([
      "sn",
      "sd",
      "sb",
      "sc",
      "sa",
    ]);
  });

  it("omite quads con opacity <= 0", () => {
    const controller = new StageController({ width: 1000, height: 500 });
    controller.setTextureSize("s", 400, 600);
    controller.showSprite({ id: "invisible", assetId: "s", opacity: 0 });
    controller.showSprite({ id: "neg", assetId: "s", opacity: -1 });
    controller.showSprite({ id: "visible", assetId: "s", opacity: 0.2 });
    const quads = spriteQuads(controller);
    expect(quads).toHaveLength(1);
    expect(quads[0]?.opacity).toBeCloseTo(0.2);
  });

  it("step valida deltaMs y devuelve true/false según transiciones activas", () => {
    const controller = new StageController({ width: 1000, height: 500 });
    controller.setTextureSize("a", 1000, 500);
    controller.setTextureSize("b", 1000, 500);
    controller.setBackground({ assetId: "a" });
    controller.setBackground({
      assetId: "b",
      transition: "crossfade",
      durationMs: 100,
    });

    expect(() => controller.step(-1)).toThrow(RangeError);
    expect(() => controller.step(Number.NaN)).toThrow(RangeError);
    expect(() => controller.step(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(controller.step(50)).toBe(true);
    expect(controller.step(50)).toBe(false);
    expect(controller.step(1)).toBe(false);
    expect(controller.hasActiveTransitions()).toBe(false);
  });

  it("skipTransitions completa todo de golpe y limpia salientes", () => {
    const controller = new StageController({ width: 1000, height: 800 });
    controller.setTextureSize("a", 1000, 500);
    controller.setTextureSize("b", 1000, 500);
    controller.setTextureSize("s1", 400, 600);
    controller.setTextureSize("s2", 400, 600);
    controller.setBackground({ assetId: "a" });
    controller.setBackground({
      assetId: "b",
      transition: "slide-left",
      durationMs: 100,
    });
    controller.showSprite({ id: "hero", assetId: "s1" });
    controller.showSprite({
      id: "hero",
      assetId: "s2",
      transition: "crossfade",
      durationMs: 100,
    });

    expect(controller.hasActiveTransitions()).toBe(true);
    controller.skipTransitions();
    expect(controller.hasActiveTransitions()).toBe(false);
    const quads = controller.buildFrame().quads;
    expect(quads.map((quad) => quad.assetId)).toEqual(["b", "s2"]);
    expect(quads.every((quad) => quad.opacity === 1)).toBe(true);
    expect(controller.step(0)).toBe(false);
  });

  it("resize valida dimensiones y actualiza el frame", () => {
    const controller = new StageController();
    expect(() => controller.resize(0, 100)).toThrow(RangeError);
    expect(() => controller.resize(100, -1)).toThrow(RangeError);
    expect(() => controller.resize(100, Number.NaN)).toThrow(RangeError);
    controller.resize(800, 600);
    const frame = controller.buildFrame();
    expect(frame.width).toBe(800);
    expect(frame.height).toBe(600);
  });

  it("usa fallbacks 16:9 para fondos y 512x768 para sprites sin textura registrada", () => {
    const controller = new StageController({ width: 1280, height: 720 });
    controller.setBackground({ assetId: "bg" });
    controller.showSprite({ id: "s", assetId: "sprite" });
    const quads = controller.buildFrame().quads;
    expect(quads).toHaveLength(2);
    const bg = quads.find((quad) => quad.kind === "background");
    const sprite = quads.find((quad) => quad.kind === "sprite");
    expect(bg).toBeDefined();
    expect(sprite).toBeDefined();
    if (bg !== undefined) {
      expect(bg.u0).toBe(0);
      expect(bg.v0).toBe(0);
      expect(bg.u1).toBe(1);
      expect(bg.v1).toBe(1);
    }
    if (sprite !== undefined) {
      const expectedHeight = 720 * 0.85;
      const expectedWidth = expectedHeight * (512 / 768);
      expect(sprite.height).toBeCloseTo(expectedHeight);
      expect(sprite.width).toBeCloseTo(expectedWidth);
      expect(sprite.x).toBeCloseTo(640 - expectedWidth / 2);
      expect(sprite.y).toBeCloseTo(720 - expectedHeight);
    }
  });

  it("snapshot es JSON puro, sin aliasing y restaura estado estable cortando transiciones", () => {
    const controller = new StageController({
      width: 800,
      height: 600,
      clearColor: [0.1, 0.2, 0.3, 1],
    });
    controller.setTextureSize("bg", 1600, 900);
    controller.setTextureSize("s", 400, 600);
    controller.setTextureSize("s2", 400, 600);
    controller.setBackground({
      assetId: "bg",
      tint: [0.5, 0.6, 0.7, 1],
    });
    controller.showSprite({
      id: "s1",
      assetId: "s",
      anchor: "left",
      x: 0.4,
      y: 0.9,
      scale: 0.8,
      maxHeightRatio: 0.7,
      opacity: 0.9,
      flipX: true,
      zIndex: 3,
      tint: [1, 0.5, 0.25, 1],
    });

    const snapshot = controller.getSnapshot();
    const json = JSON.parse(JSON.stringify(snapshot)) as StageSnapshot;
    expect(json).toEqual(snapshot);
    const copiedForRestore = JSON.parse(JSON.stringify(snapshot)) as StageSnapshot;
    const originalFrame = controller.buildFrame();

    // Mutar el snapshot no altera el controller.
    snapshot.sprites[0]!.x = 0.123;
    if (snapshot.background !== null) {
      snapshot.background.tint = [0, 0, 0, 1];
    }
    snapshot.clearColor = [1, 1, 1, 1];
    expect(controller.buildFrame()).toEqual(originalFrame);

    // Restaurar en otra instancia reproduce el frame estable.
    const restored = new StageController();
    restored.restoreSnapshot(copiedForRestore);
    expect(restored.hasActiveTransitions()).toBe(false);
    expect(restored.buildFrame()).toEqual(originalFrame);

    // Restaurar corta transiciones activas.
    controller.setBackground({
      assetId: "bg",
      transition: "fade",
      durationMs: 100,
    });
    controller.showSprite({
      id: "s1",
      assetId: "s2",
      transition: "crossfade",
      durationMs: 100,
    });
    expect(controller.hasActiveTransitions()).toBe(true);
    controller.restoreSnapshot(copiedForRestore);
    expect(controller.hasActiveTransitions()).toBe(false);
    expect(controller.buildFrame()).toEqual(originalFrame);
  });

  it("usa defaultTransitionDurationMs cuando no se pasa durationMs", () => {
    const controller = new StageController({
      width: 1000,
      height: 500,
      defaultTransitionDurationMs: 100,
    });
    controller.setTextureSize("a", 1000, 500);
    controller.setTextureSize("b", 1000, 500);
    controller.setBackground({ assetId: "a" });
    controller.setBackground({ assetId: "b", transition: "crossfade" });
    controller.step(50);
    const quads = backgroundQuads(controller);
    expect(quads).toHaveLength(2);
    expect(quads[0]?.opacity).toBeCloseTo(0.5);
    expect(quads[1]?.opacity).toBeCloseTo(0.5);
    expect(controller.step(50)).toBe(false);
  });
});
