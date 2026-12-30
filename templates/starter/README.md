# KataruEngine Starter

Plantilla jugable en navegador con React, Vite, `@kataru/core` y el plugin `@kataru/vite-plugin`.

## Requisitos

- Node.js 20 o superior.
- Go instalado: el plugin compila `libraries/kataru-compiler` automáticamente la primera vez.

## Instalación

```bash
cd templates/starter
npm install
```

## Desarrollo con HMR

```bash
npm run dev
```

Abre la URL que muestra Vite. Para probar HMR en vivo, edita `src/scripts/intro.kat`
(por ejemplo, cambia un texto o añade una línea) y guarda: el plugin recompila los
`.katc`, emite `kataru:update` y `SceneManager.reloadCurrentScene()` repinta el frame
actual sin perder las variables vivas del store ni el historial.

Si el guion tiene un error de sintaxis o semántica, los diagnósticos se muestran en
la consola del navegador y en la terminal de Vite; el último `.katc` válido se conserva.

Prueba también:

- El widget de la terminal: elige "Abrir terminal de acceso" y usa el código `0451`.
- Guardar/Cargar (`WebStorageAdapter` sobre IndexedDB), Retroceder/Rehacer, Historial
  y Reiniciar desde la barra inferior.

## Build de producción

```bash
npm run build
npm run preview
```

`npm run build` ejecuta `vite build` (genera `types/kataru.types.d.ts`, `dist/history/*.katc`,
`dist/history/story-manifest.json` y copia `dist/assets/bg/estudio.svg`) y después
`tsc --noEmit` para validar todo el proyecto en modo estricto contra los tipos recién
generados.

## Estructura

- `src/scripts/*.kat`: guiones Kataru (intro y créditos).
- `src/logic/acciones.ts`: funciones invocables por `Call` (se descubren automáticamente
  los `.ts` de `src/logic/`).
- `src/components/`: UI de caja de cristal (`DialogueBox`, `ChoiceMenu`, `TimelineControls`,
  `BacklogPanel` y `widgets/TerminalHackWidget`).
- `src/visualnovel.tsx`: orquestación del runtime, assets, guardado y cliente HMR.
- `public/assets/bg/estudio.svg`: fondo de prueba validado contra `--root public`.
