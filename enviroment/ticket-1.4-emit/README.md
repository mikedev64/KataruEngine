# Ticket 1.4 — Emisores `.katc`, manifest y `.d.ts`

Demo aislada de `internal/emit` (catálogo de strings, OpCodes 1–6,
`story-manifest.json` y `types/kataru.types.d.ts`).

## Uso

```bash
./run.sh                       # sample-intro.kat + sample-creditos.kat
./run.sh --root .              # valida @asset en disco
./run.sh --entry creditos      # sobrescribe entrySceneId
./run.sh --out ./salida        # escribe history/*.katc, manifest y types
./test.sh                      # go test -v ./... del compilador
```

La salida muestra cada escena `.katc` en JSON compacto sin escape HTML,
el manifest con indentación de 2 espacios y el archivo de tipos generado.
