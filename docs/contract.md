# Contrato Congelado — `kataru-compiler` v0.2 (MVP)

## 1. Gramática y Tokens (`.kat`)
- Comentarios ignorados: `// ...` y `/* ... */`. Espacios: `[ \t\r\n]+`.
- Directivas (nivel superior):
  - `@asset <image|video|audio> <id> "<ruta>"`
  - `@variable <id> = <FLOAT|INT|STRING|BOOL>`
  - `@character <id> "<NombreVisible>" [ { <clave>: <FLOAT|INT|STRING|BOOL> [, ...] } ]`
  - `@scene <id> { <instrucciones> }`
- Instrucciones dentro de `@scene` (llaves `{}` obligatorias):
  - Diálogo: `<character_id>: "<texto>"`
  - Condicional: `When <expr> { <instrucciones> }`
  - Ciclos (pre-test): `Repeat While <expr> { <instrucciones> }` y `Repeat Until <expr> { <instrucciones> }`
  - Decisiones: `Choice { "<texto>" [When <expr>] { <instrucciones> } ... }`
  - Llamada a TS: `Call <fn_id>( [expr [, expr...]] )`
  - Salto a escena: `Jump <scene_id>`
- Keywords sensibles a mayúsculas: `When`, `Repeat`, `While`, `Until`, `Choice`, `Call`, `Jump`, `true`, `false`. (`image`, `video`, `audio` se validan contextualmente en `@asset`.)
- Escapes permitidos dentro de `STRING`: `\"`, `\\`, `\n`, `\r`, `\t`, `\*`, `\_`, `\~`.
  - **Importante:** decodificar `\"`, `\\`, `\n`, `\r`, `\t`, pero **conservar** `\*`, `\_`, `\~` intactos para que el parser Markdown de la UI distinga formato literal; conservar `${...}` tal cual para interpolación en runtime.
- Precedencia de expresiones (menor a mayor):
  `||` → `&&` → `== !=` → `< <= > >=` → `+ -` → `* / %` → `! -` (unario) → `.` (encadenado, sin `[]`).

## 2. Ámbito y Validaciones Semánticas (`KatDiagnostic`)
Regla de archivo: cada `.kat` declara exactamente 1 `@scene`; sus `@variable` pertenecen a ese `sceneId`. Si hay `@variable` sin `@scene` o más de 1 `@scene`, emitir `E_SCOPE_AMBIGUOUS`.

Validaciones obligatorias:
1. Unicidad global de IDs (`@asset`, `@variable` por `<sceneId>.<var>`, `@character`, `@scene`).
2. Tipado estático inferido: `int`, `float`, `string`, `bool`. Operadores `< <= > >= - * / %` y `-` unario exigen numérico; `+` admite numérico+numérico o string+string; `== !=` exigen tipos compatibles; `&& || !` exigen `bool`.
3. Condiciones de `When`, `Choice ... When` y `Repeat` deben evaluar a `bool`.
4. Integridad referencial: `<character_id>` en diálogo existe; `<scene_id>` en `Jump` existe; rutas de `@asset` existen en disco vía `os.Stat` (si `--root` está definido).
5. Resolución de nombres:
   - Declarada en la misma escena (`afinidad` o `intro.afinidad`) → se normaliza a `"intro.afinidad"`.
   - Declarada en otra escena → exige forma cualificada (`intro.afinidad`).
   - No declarada en `.kat` (ej. `jugador.tieneLlave`) → referencia externa hacia TypeScript (`ext`).

Formato `KatDiagnostic`:
```json
{
  "file": "src/scripts/intro.kat",
  "line": 12,
  "column": 5,
  "code": "E_UNKNOWN_CHAR",
  "message": "El personaje 'marta' no ha sido declarado con @character",
  "severity": "error"
}

```

## 3. Formato `.katc`, OpCodes (1–6) y Expresiones

Estructura por escena:

```json
{ "sceneId": "intro", "strings": ["..."], "instructions": [[1, 0, 1]] }

```

OpCodes:

* `1` (`SAY`): `[1, idxChar, idxText]`
* `2` (`CALL`): `[2, idxFuncName, [expr...]]`
* `3` (`JUMP`): `[3, idxTargetScene]`
* `4` (`JUMP_IF_FALSE`): `[4, condExpr, targetIp]`
* `5` (`CHOICE`): `[5, [[idxText, condExpr | null, targetIp], ...]]` (internar etiquetas en `strings[]` antes de emitir los cuerpos de las ramas)
* `6` (`JUMP_IP`): `[6, targetIp]`

Codificación de `expr`:

* Literal numérico o booleano: `["lit", 10]` | `["lit", 2.5]` | `["lit", true]`
* Literal string: `["str", idxString]`
* Variable `.kat` normalizada: `["var", idxQualifiedName]` (ej. `"intro.afinidad"`)
* Expresión externa TS: `["ext", idxExternalPath]` (ej. `"jugador.tieneLlave"`)
* Unario: `["un", "!" | "-", expr]`
* Binario: `["bin", op, leftExpr, rightExpr]`

Reglas de control de flujo:

* `When cond { body }`: `[4, cond, ip_after]`, `body`, `ip_after`.
* `Repeat While cond { body }`: `ip_start: [4, cond, ip_after]`, `body`, `[6, ip_start]`, `ip_after`.
* `Repeat Until cond { body }` (pre-test): `ip_start: [4, ["un", "!", cond], ip_after]`, `body`, `[6, ip_start]`, `ip_after`.
* `Choice`: emitir `[5, [...]]`; al final de cada rama que NO termine en `Jump`, emitir `[6, ip_after]`.

## 4. `story-manifest.json`, `types/kataru.types.d.ts` y CLI

* `story-manifest.json`:
```json
{
  "entrySceneId": "intro",
  "defaultVariables": { "intro": { "afinidad": 10 } },
  "characters": { "lucia": { "name": "Lucía", "props": { "color": "#38bdf8" } } },
  "assets": { "bg_estudio": { "type": "image", "path": "assets/bg/estudio.webp" } },
  "graph": {
    "intro": { "url": "./history/intro.katc", "nextScenes": ["creditos"] }
  }
}

```


* `types/kataru.types.d.ts`: declara globalmente `KataruPrimitive` (`string | number | boolean`), `KataruVar<T>` (`{ readonly get: () => T; readonly set: (newValue: T) => void }`), `KataruSceneRegistry`, `KataruCharacterRegistry`, `KataruNovelAPI`, `KataruProps` (`readonly scene: KataruSceneRegistry`) y `KataruFunc`.
* CLI (`go run ./cmd/kataru-compiler`):
* Flags: `--in <dir>`, `--out <dir>`, `--types <file>`, `--root <dir>`, `--entry <sceneId>`, `--json`.
* Con `--json`, imprime `{ "ok": bool, "diagnostics": KatDiagnostic[], "scenes": string[] }` por `stdout`.



## 5. Fixture Dorado (`tests/fixtures/basic/`)

`intro.kat`:

```kataru
@asset image bg_estudio "assets/bg/estudio.webp"
@variable afinidad = 10
@character lucia "Lucía" {
    color: "#38bdf8"
}

@scene intro {
    lucia: "Hola, mundo."
    When afinidad >= 10 {
        Call sumarPuntos(5)
    }
    Choice {
        "Seguir" {
            lucia: "Vamos."
        }
        "Salir" When afinidad >= 20 {
            Jump creditos
        }
    }
}

```

`creditos.kat`:

```kataru
@scene creditos {
    lucia: "Fin."
}

```

`intro.katc` esperado:

```json
{
  "sceneId": "intro",
  "strings": ["lucia", "Hola, mundo.", "intro.afinidad", "sumarPuntos", "Seguir", "Salir", "Vamos.", "creditos"],
  "instructions": [
    [1, 0, 1],
    [4, ["bin", ">=", ["var", 2], ["lit", 10]], 3],
    [2, 3, [["lit", 5]]],
    [5, [[4, null, 4], [5, ["bin", ">=", ["var", 2], ["lit", 20]], 6]]],
    [1, 0, 6],
    [6, 7],
    [3, 7]
  ]
}