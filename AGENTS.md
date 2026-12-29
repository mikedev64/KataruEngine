# KataruEngine — Reglas del Repositorio (AGENTS.md)

- **Monorepo congelado:** `libraries/kataru-compiler/`, `packages/tools/vite-plugin-kataru/`, `packages/engine/{core,renderer,ui}/`, `templates/starter/`, `tests/`, `docs/`. No crear carpetas alternativas (`lib/`, `apps/`, `runtime/`).
- **Compilador Go (`libraries/kataru-compiler`):** 100% biblioteca estándar de Go. Prohibido añadir dependencias externas (`go.mod` sin bloque `require`).
- **Contrato DSL v0.2:** leer `docs/contract.md` antes de modificar lexer, parser, checker o emisores. No agregar `ArrayLiteral`, `Say`, `CST lossless`, `LSP` ni `WASM`.
- **Bytecode `.katc`:** JSON puro con `strings[]` + `instructions[][]` (OpCodes 1=`SAY`, 2=`CALL`, 3=`JUMP`, 4=`JUMP_IF_FALSE`, 5=`CHOICE`, 6=`JUMP_IP`). Nunca incrustar JS ni `Symbol` dentro de `.katc`.
- **Runtime / Tipos:** `props.scene` (singular, nunca `props.scenes`). `KataruVar<T>` usa `{ readonly get: () => T; readonly set: (newValue: T) => void }` (prohibido `Object(false)`).
- **Aislamiento de TypeScript:** `allowJs: false`, `strict: true` en plantillas y motor.
- **Verificación obligatoria antes de cerrar un ticket:** ejecutar `go test ./...` (en `libraries/kataru-compiler`) y mostrar la salida real. Tocar solo los archivos listados en el ticket.