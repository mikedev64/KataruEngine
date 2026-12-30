import { clamp01, computeCoverRect, computeSpriteRect } from "./layout";
import type {
  BackgroundCommand,
  ColorRGBA,
  RenderFrame,
  RenderQuad,
  SpriteCommand,
  StageSnapshot,
  StageSnapshotBackground,
  StageSnapshotSprite,
  TransitionKind,
} from "./types";

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;
const DEFAULT_TRANSITION_DURATION_MS = 350;
const DEFAULT_CLEAR_COLOR: ColorRGBA = [0, 0, 0, 1];
const WHITE: ColorRGBA = [1, 1, 1, 1];
const BACKGROUND_FALLBACK = { width: 1600, height: 900 };
const SPRITE_FALLBACK = { width: 512, height: 768 };

export type StageControllerOptions = {
  width?: number;
  height?: number;
  clearColor?: ColorRGBA;
  defaultTransitionDurationMs?: number;
};

type SpriteTransition = {
  kind: TransitionKind;
  durationMs: number;
  elapsedMs: number;
};

type ActiveSprite = StageSnapshotSprite & {
  transition: SpriteTransition | null;
};

type OutgoingSprite = {
  state: StageSnapshotSprite;
  kind: TransitionKind;
  durationMs: number;
  elapsedMs: number;
};

type BackgroundTransition = {
  kind: TransitionKind;
  durationMs: number;
  elapsedMs: number;
  from: StageSnapshotBackground | null;
  to: StageSnapshotBackground | null;
};

type TextureSize = { width: number; height: number };

function assertPositiveFinite(value: number, label: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `StageController: ${label} inválido (${String(value)}); se esperaba un número finito > 0`,
    );
  }
}

function cloneColor(color: ColorRGBA): ColorRGBA {
  return [color[0], color[1], color[2], color[3]];
}

function normalizeColor(
  color: ColorRGBA | undefined,
  fallback: ColorRGBA,
): ColorRGBA {
  if (color === undefined) {
    return cloneColor(fallback);
  }
  return [clamp01(color[0]), clamp01(color[1]), clamp01(color[2]), clamp01(color[3])];
}

function cloneSpriteState(sprite: StageSnapshotSprite): StageSnapshotSprite {
  return {
    id: sprite.id,
    assetId: sprite.assetId,
    anchor: sprite.anchor,
    x: sprite.x,
    y: sprite.y,
    scale: sprite.scale,
    maxHeightRatio: sprite.maxHeightRatio,
    opacity: sprite.opacity,
    flipX: sprite.flipX,
    zIndex: sprite.zIndex,
    tint: cloneColor(sprite.tint),
  };
}

export class StageController {
  private width: number;
  private height: number;
  private clearColor: ColorRGBA;
  private readonly defaultTransitionDurationMs: number;

  private readonly textureSizes = new Map<string, TextureSize>();
  private background: StageSnapshotBackground | null = null;
  private backgroundTransition: BackgroundTransition | null = null;
  private readonly sprites = new Map<string, ActiveSprite>();
  private outgoingSprites: OutgoingSprite[] = [];

  constructor(options: StageControllerOptions = {}) {
    const width = options.width ?? DEFAULT_WIDTH;
    const height = options.height ?? DEFAULT_HEIGHT;
    assertPositiveFinite(width, "width");
    assertPositiveFinite(height, "height");
    this.width = width;
    this.height = height;
    this.clearColor = normalizeColor(options.clearColor, DEFAULT_CLEAR_COLOR);

    const rawDuration =
      options.defaultTransitionDurationMs ?? DEFAULT_TRANSITION_DURATION_MS;
    this.defaultTransitionDurationMs =
      typeof rawDuration === "number" &&
      Number.isFinite(rawDuration) &&
      rawDuration >= 0
        ? rawDuration
        : DEFAULT_TRANSITION_DURATION_MS;
  }

  setTextureSize(assetId: string, width: number, height: number): void {
    this.textureSizes.set(assetId, { width, height });
  }

  removeTextureSize(assetId: string): void {
    this.textureSizes.delete(assetId);
  }

  resize(width: number, height: number): void {
    assertPositiveFinite(width, "width");
    assertPositiveFinite(height, "height");
    this.width = width;
    this.height = height;
  }

  setBackground(cmd: BackgroundCommand): void {
    const target: StageSnapshotBackground | null =
      cmd.assetId === null
        ? null
        : {
            assetId: cmd.assetId,
            tint: normalizeColor(cmd.tint, WHITE),
          };
    const { kind, durationMs } = this.resolveTransition(
      cmd.transition,
      cmd.durationMs,
    );

    if (kind === "none" || durationMs <= 0) {
      this.background = target;
      this.backgroundTransition = null;
      return;
    }

    const from =
      this.background !== null
        ? {
            assetId: this.background.assetId,
            tint: cloneColor(this.background.tint),
          }
        : null;

    this.background = target;
    if (from === null && target === null) {
      this.backgroundTransition = null;
      return;
    }
    this.backgroundTransition = {
      kind,
      durationMs,
      elapsedMs: 0,
      from,
      to:
        target !== null
          ? { assetId: target.assetId, tint: cloneColor(target.tint) }
          : null,
    };
  }

  showSprite(cmd: SpriteCommand): void {
    const existing = this.sprites.get(cmd.id);
    const { kind, durationMs } = this.resolveTransition(
      cmd.transition,
      cmd.durationMs,
    );

    if (existing === undefined) {
      const tint = normalizeColor(cmd.tint, WHITE);
      const sprite: ActiveSprite = {
        id: cmd.id,
        assetId: cmd.assetId,
        anchor: cmd.anchor ?? "center",
        x: cmd.x ?? 0.5,
        y: cmd.y ?? 1,
        scale: cmd.scale ?? 1,
        maxHeightRatio: cmd.maxHeightRatio ?? 0.85,
        opacity: clamp01(cmd.opacity ?? 1),
        flipX: cmd.flipX ?? false,
        zIndex: cmd.zIndex ?? 0,
        tint,
        transition:
          kind !== "none" && durationMs > 0
            ? { kind, durationMs, elapsedMs: 0 }
            : null,
      };
      this.sprites.set(cmd.id, sprite);
      return;
    }

    if (existing.assetId === cmd.assetId) {
      existing.anchor = cmd.anchor ?? existing.anchor;
      existing.x = cmd.x ?? existing.x;
      existing.y = cmd.y ?? existing.y;
      existing.scale = cmd.scale ?? existing.scale;
      existing.maxHeightRatio = cmd.maxHeightRatio ?? existing.maxHeightRatio;
      existing.opacity =
        cmd.opacity !== undefined ? clamp01(cmd.opacity) : existing.opacity;
      existing.flipX = cmd.flipX ?? existing.flipX;
      existing.zIndex = cmd.zIndex ?? existing.zIndex;
      existing.tint =
        cmd.tint !== undefined
          ? normalizeColor(cmd.tint, WHITE)
          : cloneColor(existing.tint);
      existing.transition = null;
      return;
    }

    const nextState: StageSnapshotSprite = {
      id: cmd.id,
      assetId: cmd.assetId,
      anchor: cmd.anchor ?? "center",
      x: cmd.x ?? 0.5,
      y: cmd.y ?? 1,
      scale: cmd.scale ?? 1,
      maxHeightRatio: cmd.maxHeightRatio ?? 0.85,
      opacity: clamp01(cmd.opacity ?? 1),
      flipX: cmd.flipX ?? false,
      zIndex: cmd.zIndex ?? 0,
      tint: normalizeColor(cmd.tint, WHITE),
    };

    if (kind !== "none" && durationMs > 0) {
      this.outgoingSprites.push({
        state: cloneSpriteState(existing),
        kind,
        durationMs,
        elapsedMs: 0,
      });
      this.sprites.set(cmd.id, {
        ...nextState,
        transition: { kind, durationMs, elapsedMs: 0 },
      });
      return;
    }

    // Reemplazo inmediato: no debe quedar ninguna capa saliente de este id.
    this.outgoingSprites = this.outgoingSprites.filter(
      (out) => out.state.id !== cmd.id,
    );
    this.sprites.set(cmd.id, { ...nextState, transition: null });
  }

  hideSprite(
    id: string,
    transition?: TransitionKind,
    durationMs?: number,
  ): boolean {
    const existing = this.sprites.get(id);
    if (existing === undefined) {
      return false;
    }
    const { kind, durationMs: resolvedDuration } = this.resolveTransition(
      transition,
      durationMs,
    );
    if (kind === "none" || resolvedDuration <= 0) {
      this.sprites.delete(id);
      this.outgoingSprites = this.outgoingSprites.filter(
        (out) => out.state.id !== id,
      );
      return true;
    }
    this.outgoingSprites.push({
      state: cloneSpriteState(existing),
      kind,
      durationMs: resolvedDuration,
      elapsedMs: 0,
    });
    this.sprites.delete(id);
    return true;
  }

  clearSprites(transition?: TransitionKind, durationMs?: number): void {
    const { kind, durationMs: resolvedDuration } = this.resolveTransition(
      transition,
      durationMs,
    );
    if (kind === "none" || resolvedDuration <= 0) {
      this.sprites.clear();
      this.outgoingSprites = [];
      return;
    }
    for (const sprite of this.sprites.values()) {
      this.outgoingSprites.push({
        state: cloneSpriteState(sprite),
        kind,
        durationMs: resolvedDuration,
        elapsedMs: 0,
      });
    }
    this.sprites.clear();
  }

  step(deltaMs: number): boolean {
    if (
      typeof deltaMs !== "number" ||
      !Number.isFinite(deltaMs) ||
      deltaMs < 0
    ) {
      throw new RangeError(
        `StageController.step: deltaMs inválido (${String(deltaMs)}); se esperaba un número finito >= 0`,
      );
    }

    if (this.backgroundTransition !== null) {
      this.backgroundTransition.elapsedMs += deltaMs;
      if (
        this.backgroundTransition.elapsedMs >=
        this.backgroundTransition.durationMs
      ) {
        this.backgroundTransition = null;
      }
    }

    for (const sprite of this.sprites.values()) {
      if (sprite.transition !== null) {
        sprite.transition.elapsedMs += deltaMs;
        if (sprite.transition.elapsedMs >= sprite.transition.durationMs) {
          sprite.transition = null;
        }
      }
    }

    for (let i = this.outgoingSprites.length - 1; i >= 0; i -= 1) {
      const out = this.outgoingSprites[i];
      if (out === undefined) {
        continue;
      }
      out.elapsedMs += deltaMs;
      if (out.elapsedMs >= out.durationMs) {
        this.outgoingSprites.splice(i, 1);
      }
    }

    return this.hasActiveTransitions();
  }

  skipTransitions(): void {
    this.backgroundTransition = null;
    this.outgoingSprites = [];
    for (const sprite of this.sprites.values()) {
      sprite.transition = null;
    }
  }

  hasActiveTransitions(): boolean {
    if (this.backgroundTransition !== null) {
      return true;
    }
    if (this.outgoingSprites.length > 0) {
      return true;
    }
    for (const sprite of this.sprites.values()) {
      if (sprite.transition !== null) {
        return true;
      }
    }
    return false;
  }

  buildFrame(): RenderFrame {
    const quads: RenderQuad[] = [];

    if (this.backgroundTransition !== null) {
      const tr = this.backgroundTransition;
      const t = clamp01(tr.elapsedMs / tr.durationMs);
      if (tr.from !== null) {
        const visual = this.transitionVisual(
          tr.kind,
          t,
          1,
          this.width,
          "outgoing",
        );
        if (visual.opacity > 0) {
          quads.push(
            this.buildBackgroundQuad(tr.from, visual.opacity, visual.offsetX),
          );
        }
      }
      if (tr.to !== null) {
        const visual = this.transitionVisual(
          tr.kind,
          t,
          1,
          this.width,
          "incoming",
        );
        if (visual.opacity > 0) {
          quads.push(
            this.buildBackgroundQuad(tr.to, visual.opacity, visual.offsetX),
          );
        }
      }
    } else if (this.background !== null) {
      quads.push(this.buildBackgroundQuad(this.background, 1, 0));
    }

    type SpriteCandidate = {
      quad: RenderQuad;
      zIndex: number;
      order: number;
    };
    const candidates: SpriteCandidate[] = [];
    let order = 0;

    for (const sprite of this.sprites.values()) {
      const insertionOrder = order;
      order += 1;
      let opacity = sprite.opacity;
      let offsetX = 0;
      if (sprite.transition !== null) {
        const t = clamp01(
          sprite.transition.elapsedMs / sprite.transition.durationMs,
        );
        const visual = this.transitionVisual(
          sprite.transition.kind,
          t,
          sprite.opacity,
          this.width,
          "incoming",
        );
        opacity = visual.opacity;
        offsetX = visual.offsetX;
      }
      if (opacity <= 0) {
        continue;
      }
      candidates.push({
        quad: this.buildSpriteQuad(sprite, opacity, offsetX),
        zIndex: sprite.zIndex,
        order: insertionOrder,
      });
    }

    for (const out of this.outgoingSprites) {
      const insertionOrder = order;
      order += 1;
      const t = clamp01(out.elapsedMs / out.durationMs);
      const visual = this.transitionVisual(
        out.kind,
        t,
        out.state.opacity,
        this.width,
        "outgoing",
      );
      if (visual.opacity <= 0) {
        continue;
      }
      candidates.push({
        quad: this.buildSpriteQuad(out.state, visual.opacity, visual.offsetX),
        zIndex: out.state.zIndex,
        order: insertionOrder,
      });
    }

    candidates.sort(
      (a, b) => a.zIndex - b.zIndex || a.order - b.order,
    );
    for (const candidate of candidates) {
      quads.push(candidate.quad);
    }

    return {
      width: this.width,
      height: this.height,
      clearColor: cloneColor(this.clearColor),
      quads,
    };
  }

  getSnapshot(): StageSnapshot {
    const textureSizes: Record<string, TextureSize> = {};
    for (const [assetId, size] of this.textureSizes) {
      textureSizes[assetId] = { width: size.width, height: size.height };
    }
    return {
      width: this.width,
      height: this.height,
      clearColor: cloneColor(this.clearColor),
      background:
        this.background !== null
          ? {
              assetId: this.background.assetId,
              tint: cloneColor(this.background.tint),
            }
          : null,
      sprites: Array.from(this.sprites.values()).map(cloneSpriteState),
      textureSizes,
    };
  }

  restoreSnapshot(snapshot: StageSnapshot): void {
    this.width = snapshot.width;
    this.height = snapshot.height;
    this.clearColor = cloneColor(snapshot.clearColor);
    this.background =
      snapshot.background !== null
        ? {
            assetId: snapshot.background.assetId,
            tint: cloneColor(snapshot.background.tint),
          }
        : null;
    this.backgroundTransition = null;

    this.sprites.clear();
    for (const sprite of snapshot.sprites) {
      this.sprites.set(sprite.id, {
        ...cloneSpriteState(sprite),
        transition: null,
      });
    }
    this.outgoingSprites = [];

    if (snapshot.textureSizes !== undefined) {
      this.textureSizes.clear();
      for (const [assetId, size] of Object.entries(snapshot.textureSizes)) {
        this.textureSizes.set(assetId, {
          width: size.width,
          height: size.height,
        });
      }
    }
  }

  private resolveTransition(
    transition: TransitionKind | undefined,
    durationMs: number | undefined,
  ): { kind: TransitionKind; durationMs: number } {
    const kind: TransitionKind = transition ?? "none";
    const rawDuration = durationMs ?? this.defaultTransitionDurationMs;
    const resolvedDuration =
      typeof rawDuration === "number" && Number.isFinite(rawDuration)
        ? rawDuration
        : this.defaultTransitionDurationMs;
    return { kind, durationMs: resolvedDuration };
  }

  private getTextureSize(
    assetId: string,
    fallback: TextureSize,
  ): TextureSize {
    const size = this.textureSizes.get(assetId);
    if (
      size !== undefined &&
      Number.isFinite(size.width) &&
      size.width > 0 &&
      Number.isFinite(size.height) &&
      size.height > 0
    ) {
      return size;
    }
    return fallback;
  }

  private transitionVisual(
    kind: TransitionKind,
    t: number,
    baseOpacity: number,
    width: number,
    role: "outgoing" | "incoming",
  ): { opacity: number; offsetX: number } {
    switch (kind) {
      case "crossfade":
        return {
          opacity: clamp01(baseOpacity * (role === "outgoing" ? 1 - t : t)),
          offsetX: 0,
        };
      case "fade": {
        if (role === "outgoing") {
          return {
            opacity: clamp01(t < 0.5 ? baseOpacity * (1 - t * 2) : 0),
            offsetX: 0,
          };
        }
        return {
          opacity: clamp01(t >= 0.5 ? baseOpacity * ((t - 0.5) * 2) : 0),
          offsetX: 0,
        };
      }
      case "slide-left":
        return {
          opacity: clamp01(baseOpacity),
          offsetX: role === "incoming" ? width * (1 - t) : -width * t,
        };
      case "slide-right":
        return {
          opacity: clamp01(baseOpacity),
          offsetX: role === "incoming" ? -width * (1 - t) : width * t,
        };
      case "none":
      default:
        return {
          opacity: role === "incoming" ? clamp01(baseOpacity) : 0,
          offsetX: 0,
        };
    }
  }

  private buildBackgroundQuad(
    state: StageSnapshotBackground,
    opacity: number,
    offsetX: number,
  ): RenderQuad {
    const size = this.getTextureSize(state.assetId, BACKGROUND_FALLBACK);
    const geo = computeCoverRect(size.width, size.height, this.width, this.height);
    return {
      assetId: state.assetId,
      kind: "background",
      x: geo.x + offsetX,
      y: geo.y,
      width: geo.width,
      height: geo.height,
      u0: geo.u0,
      v0: geo.v0,
      u1: geo.u1,
      v1: geo.v1,
      r: state.tint[0],
      g: state.tint[1],
      b: state.tint[2],
      a: state.tint[3],
      opacity: clamp01(opacity),
      flipX: false,
      zIndex: 0,
    };
  }

  private buildSpriteQuad(
    sprite: StageSnapshotSprite,
    opacity: number,
    offsetX: number,
  ): RenderQuad {
    const size = this.getTextureSize(sprite.assetId, SPRITE_FALLBACK);
    const geo = computeSpriteRect(
      size.width,
      size.height,
      this.width,
      this.height,
      {
        anchor: sprite.anchor,
        x: sprite.x,
        y: sprite.y,
        scale: sprite.scale,
        maxHeightRatio: sprite.maxHeightRatio,
      },
    );
    return {
      assetId: sprite.assetId,
      kind: "sprite",
      x: geo.x + offsetX,
      y: geo.y,
      width: geo.width,
      height: geo.height,
      u0: geo.u0,
      v0: geo.v0,
      u1: geo.u1,
      v1: geo.v1,
      r: sprite.tint[0],
      g: sprite.tint[1],
      b: sprite.tint[2],
      a: sprite.tint[3],
      opacity: clamp01(opacity),
      flipX: sprite.flipX,
      zIndex: sprite.zIndex,
    };
  }
}
