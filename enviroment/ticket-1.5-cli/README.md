# Ticket 1.5 — CLI y fixture dorado

Demo manual del comando `cmd/kataru-compiler` sobre una copia de los guiones
de `tests/fixtures/basic/` con un asset de prueba en disco.

## Uso

```bash
./run.sh
```

El script compila el binario en un temporal, ejecuta la CLI con `--in`,
`--root`, `--out`, `--types` y `--json`, y muestra los archivos generados y el
manifest. El proceso termina con código 0 si todo es válido.

## Prueba de error

```bash
cd ../../libraries/kataru-compiler
go run ./cmd/kataru-compiler --in ../../enviroment/ticket-1.5-cli/sample --json
```

Sin `--root`, la CLI no valida el asset en disco, así que este comando también
termina con código 0. Para forzar un error de asset, use un directorio `--root`
que no contenga `assets/bg/estudio.webp`.
