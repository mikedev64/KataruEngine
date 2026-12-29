# Ticket 1.3 — Área de prueba del checker semántico

Demo ejecutable que importa `internal/parser` y `internal/checker`. Muestra los
diagnósticos en JSON (formato `KatDiagnostic`) y un resumen del `Program`:
assets, personajes, variables, escenas con `NextScenes` y referencias
resueltas (`var`/`ext`).

## Ejecutar

```bash
# Fixture válido (sample-intro.kat + sample-creditos.kat)
./run.sh

# Igual, validando que el @asset exista en disco
./run.sh --root .

# Con el archivo de errores semánticos (código de salida 2)
./run.sh errores.kat

# Con otros archivos .kat (un @scene por archivo)
./run.sh ruta/a.kat ruta/b.kat
```

Si hay diagnósticos, la demo termina con estado 2
(`go run` lo muestra como `exit status 2`). El código 1 indica un error
al leer un archivo.

## Correr los tests del módulo

```bash
./test.sh
```
