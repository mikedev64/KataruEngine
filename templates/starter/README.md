# KataruEngine Starter

Plantilla jugable en navegador con React, Vite, `@kataru/core`, `@kataru/renderer` y el plugin
`@kataru/vite-plugin`.

## Requisitos

- Node.js 20 o superior.
- No necesitas Go: `@kataru/vite-plugin` incluye el binario Go compilado para tu
  plataforma y arquitectura.

## Instalación

Esta plantilla consume los paquetes estándar `@kataru/core`, `@kataru/renderer` y
`@kataru/vite-plugin` como dependencias npm normales, sin alias ni rutas del
monorepo. En el monorepo se enlazan con workspaces; fuera de él se instalan desde
el registro o desde tarballs (`npm pack`).

```bash
cd templates/starter
npm install
```

## Compilador `kataru-compiler`

Puedes invocar el compilador de guiones de tres formas:

1. **CLI Node** (`npx kataru-compiler ...` o el bin `kataru-compiler` instalado):
   wrapper ESM que resuelve el binario Go y preserva `stdout`, `stderr` y el código
   de salida.
2. **Binario nativo Go**: `node_modules/@kataru/vite-plugin/bin/<plataforma>-<arquitectura>/kataru-compiler`.
3. **Módulo sin Vite**: `@kataru/vite-plugin/compiler` expone `resolveCompilerBinary`,
   `runCompiler` y `writeFileIfChanged` para entornos backend-like (Node, Bun o Deno
   con compatibilidad Node), sin cargar Vite.

Orden de resolución del binario: `KATARU_COMPILER_PATH`, luego binario empaquetado,
finally `kataru-compiler` en `PATH`. Flags: `--in <dir>`, `--out <dir>`,
`--types <file>`, `--root <dir>`, `--entry <escena>` y `--json`.

## Desarrollo con HMR

```bash
npm run dev
```

Abre la URL que muestra Vite. Para probar HMR en vivo, edita `src/scripts/intro.kat`
(por ejemplo, cambia un texto o añade una línea) y guarda: el plugin recompila los
`.katc`, emite `kataru:update` y `SceneManager.reloadCurrentScene()` repinta el frame
actual sin perder las variables vivas del store ni el historial. El renderer también
redibuja el escenario con `redraw()`.

Si el guion tiene un error de sintaxis o semántica, los diagnósticos se muestran en
la consola del navegador y en la terminal de Vite; el último `.katc` válido se conserva.

Prueba también:

- El widget de la terminal: elige "Abrir terminal de acceso" y usa el código `0451`.
- Guardar/Cargar (`WebStorageAdapter` sobre IndexedDB), Retroceder/Rehacer, Historial
  y Reiniciar desde la barra inferior.

## Renderer (WebGPU + Canvas 2D)

El escenario se dibuja en un `<canvas>` detrás de la UI con `@kataru/renderer`.
El backend por defecto es automático:

- Intenta `WebGPUBackend` (shader `sprites.wgsl`, quads instanciados y texturas RGBA8).
- Si WebGPU no está disponible o falla al inicializar, degrada a `Canvas2DBackend`
  sin bloquear la novela. La barra inferior muestra un badge con el backend activo
  (`webgpu` o `canvas2d`) y el motivo del fallback en su `title`.

Puedes forzar el backend con la query string:

- `?renderer=webgpu`: exige WebGPU; si no existe, el renderer no se inicializa.
- `?renderer=canvas2d`: usa siempre Canvas 2D (ignora `navigator.gpu`).
- Cualquier otro valor (o sin parámetro): modo automático con fallback.

`cambiarFondo`, `mostrarSprite` y `ocultarSprite` son acciones invocables desde `.kat`
(`Call ...`) que delegan en `StageCanvas` mediante `src/stage/stage-bridge.ts`. Las
texturas se decodifican desde `SlidingAssetCache`; los SVG se convierten en
`HTMLImageElement` temporales y las imágenes raster se suben directo como `Blob`.

Comandos visuales disponibles en los guiones:

- `Call cambiarFondo("bg_estudio", "fade", 400)`: cambia el fondo con transición.
- `Call mostrarSprite("lucia", "lucia_normal", "center", "crossfade")`: muestra o
  actualiza un sprite (`left`, `center` o `right`).
- `Call ocultarSprite("lucia", "fade")`: oculta un sprite con transición.

Al guardar/cargar `slot-1`, el `StageSnapshot` se conserva como sidecar en
`localStorage` (`kataru-starter-stage:slot-1`). La integración nativa dentro de
`SaveGameData` / `RollbackSnapshot` en `@kataru/core` queda fuera del alcance de
esta plantilla.

## Build de producción

```bash
npm run build
npm run preview
```

`npm run build` ejecuta `vite build` (genera `types/kataru.types.d.ts`, `dist/history/*.katc`,
`dist/history/story-manifest.json` y copia `dist/assets/bg/estudio.svg`,
`dist/assets/bg/creditos.svg` y los sprites de `public/assets/sprites/`) y después
`tsc --noEmit` para validar todo el proyecto en modo estricto contra los tipos recién
generados.

## Estructura

- `src/scripts/*.kat`: guiones Kataru (intro y créditos).
- `src/logic/acciones.ts`: funciones invocables por `Call` (se descubren automáticamente
  los `.ts` de `src/logic/`).
- `src/stage/stage-bridge.ts`: puente entre acciones `.kat` y el renderer; queda fuera
  de `src/logic/` para no contaminar el descubrimiento de acciones.
- `src/stage/StageCanvas.tsx`: `<canvas>`, `ResizeObserver`, `createRenderer`,
  `StageController` y loop `rAF` bajo demanda.
- `src/components/`: UI de caja de cristal (`DialogueBox`, `ChoiceMenu`, `TimelineControls`,
  `BacklogPanel` y `widgets/TerminalHackWidget`).
- `src/visualnovel.tsx`: orquestación del runtime, assets, guardado y cliente HMR.
- `public/assets/bg/estudio.svg`, `public/assets/bg/creditos.svg`: fondos validados
  contra `--root public`.
- `public/assets/sprites/lucia_normal.svg`, `public/assets/sprites/lucia_sorprendida.svg`:
  sprites transparentes de Lucía.
