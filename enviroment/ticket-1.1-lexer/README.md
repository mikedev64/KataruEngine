# Ticket 1.1 — Área de prueba del lexer

Demo ejecutable que importa `kataru-compiler/internal/lexer` y muestra los
tokens con posición `línea:columna`, tipo y literal.

## Ejecutar

```bash
# Con el archivo de ejemplo (sample.kat)
./run.sh

# Con otro archivo .kat
./run.sh ruta/al/archivo.kat

# Leyendo desde stdin
./run.sh -
```

La demo termina con código 2 si el lexer produce algún token `ILLEGAL`.
El código 1 indica un error al leer el archivo.

## Correr los tests del módulo

```bash
./test.sh
```
