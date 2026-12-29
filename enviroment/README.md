# Área de pruebas (`enviroment`)

Esta carpeta guarda un área ejecutable por cada ticket para probar las
bibliotecas y características del proyecto sin tocar los módulos congelados.

## Tickets

- `ticket-1.1-lexer/`: demo del lexer (`libraries/kataru-compiler/internal/lexer`).
- `ticket-1.2-parser/`: demo del parser, AST y diagnósticos (`internal/parser`).
- `ticket-1.3-checker/`: demo del checker semántico (`internal/checker`).
- `ticket-1.4-emit/`: demo de emisores `.katc`, `story-manifest.json` y `.d.ts` (`internal/emit`).

## Uso

Cada carpeta de ticket tiene su propio `README.md` con el comando de prueba.
