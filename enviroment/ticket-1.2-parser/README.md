# Ticket 1.2 — Área de prueba del parser

Demo ejecutable que importa `internal/parser`, `internal/ast` e
`internal/diagnostic`. Muestra los diagnósticos en JSON (formato
`KatDiagnostic`) y el AST resultante.

## Ejecutar

```bash
# Con el archivo de ejemplo válido (sample.kat)
./run.sh

# Con los ejemplos de error (código de salida 2)
./run.sh errores.kat

# Con otro archivo .kat
./run.sh ruta/al/archivo.kat

# Leyendo desde stdin
./run.sh -
```

Si el parser produce diagnósticos, la demo termina con estado 2
(`go run` lo muestra como `exit status 2`). El código 1 indica un error
al leer el archivo.

## Correr los tests del módulo

```bash
./test.sh
```
