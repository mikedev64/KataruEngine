import type {
  RendererBackendKind,
  SpriteCommand,
  TextureSource,
  TransitionKind,
} from "@kataru/renderer";

/**
 * Puente mínimo entre las acciones invocables desde .kat (src/logic/acciones.ts)
 * y el componente StageCanvas. Vive fuera de src/logic/ para no entrar en el
 * import.meta.glob de acciones y para evitar estado narrativo global.
 */
export interface StageCommandTarget {
  setBackground(
    assetId: string | null,
    transition?: TransitionKind,
    durationMs?: number,
  ): void;
  showSprite(cmd: SpriteCommand): void;
  hideSprite(id: string, transition?: TransitionKind, durationMs?: number): void;
  clearSprites(transition?: TransitionKind, durationMs?: number): void;
}

let activeTarget: StageCommandTarget | null = null;

export function registerStageTarget(target: StageCommandTarget): void {
  activeTarget = target;
}

export function unregisterStageTarget(target: StageCommandTarget): void {
  if (activeTarget === target) {
    activeTarget = null;
  }
}

export function getStageTarget(): StageCommandTarget | null {
  return activeTarget;
}

const TRANSITION_KINDS: readonly TransitionKind[] = [
  "none",
  "fade",
  "crossfade",
  "slide-left",
  "slide-right",
];

export function isTransitionKind(value: string): value is TransitionKind {
  return (TRANSITION_KINDS as readonly string[]).includes(value);
}

export function parsePreferredBackend(
  search: string,
): "auto" | RendererBackendKind {
  const params = new URLSearchParams(search);
  const value = params.get("renderer");
  if (value === "webgpu" || value === "canvas2d") {
    return value;
  }
  return "auto";
}

function isSvgSource(blob: Blob, fallbackPath: string): boolean {
  return (
    blob.type === "image/svg+xml" ||
    fallbackPath.toLowerCase().endsWith(".svg")
  );
}

function loadImageElement(
  url: string,
  assetId: string,
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === "undefined") {
      reject(
        new Error(
          `No hay soporte de Image para decodificar el asset "${assetId}"`,
        ),
      );
      return;
    }
    const img = new Image();
    img.decoding = "async";
    let settled = false;

    img.onload = () => {
      if (settled) {
        return;
      }
      settled = true;
      if (typeof img.decode === "function") {
        img.decode().then(
          () => resolve(img),
          () => resolve(img),
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => {
      if (settled) {
        return;
      }
      settled = true;
      reject(
        new Error(
          `No se pudo decodificar la imagen del asset "${assetId}" desde ${url}`,
        ),
      );
    };
    img.src = url;
  });
}

/**
 * WebGPU no puede subir un Blob SVG directo: se crea un HTMLImageElement con
 * ObjectURL temporal (y fallback a la ruta pública si falla). Para imágenes
 * raster se devuelve el Blob tal cual para aprovechar la subida directa a
 * ImageBitmap en ambos backends. El cleanup solo revoca el ObjectURL temporal.
 */
export async function decodeTextureSource(
  assetId: string,
  blob: Blob,
  fallbackPath: string,
): Promise<{ source: TextureSource; cleanup: () => void }> {
  if (!isSvgSource(blob, fallbackPath)) {
    return { source: blob, cleanup: () => {} };
  }

  const hasObjectUrl =
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof URL.revokeObjectURL === "function";

  if (!hasObjectUrl) {
    const image = await loadImageElement(fallbackPath, assetId);
    return { source: image, cleanup: () => {} };
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await loadImageElement(objectUrl, assetId);
    let revoked = false;
    return {
      source: image,
      cleanup: () => {
        if (revoked) {
          return;
        }
        revoked = true;
        URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (blobError) {
    URL.revokeObjectURL(objectUrl);
    if (fallbackPath.length === 0) {
      throw blobError;
    }
    const fallbackImage = await loadImageElement(fallbackPath, assetId);
    return { source: fallbackImage, cleanup: () => {} };
  }
}
