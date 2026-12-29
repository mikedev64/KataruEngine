package emit

import (
	"reflect"
	"sort"
	"strings"
	"testing"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/checker"
	"kataru-compiler/internal/parser"
)

const introKat = `@asset image bg_estudio "assets/bg/estudio.webp"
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
`

const creditosKat = `@scene creditos {
    lucia: "Fin."
}
`

func parseKat(t *testing.T, path, src string) *ast.File {
	t.Helper()
	f, diags := parser.Parse(path, src)
	if len(diags) != 0 {
		t.Fatalf("diagnósticos del parser en %s: %v", path, diags)
	}
	return f
}

func checkProgramFiles(t *testing.T, files map[string]string) *checker.Program {
	t.Helper()
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	sort.Strings(names)
	parsed := make([]*ast.File, 0, len(names))
	for _, name := range names {
		parsed = append(parsed, parseKat(t, name, files[name]))
	}
	prog, diags := checker.Check(parsed, checker.Options{})
	if len(diags) != 0 {
		t.Fatalf("diagnósticos del checker: %v", diags)
	}
	return prog
}

func checkFixture(t *testing.T) *checker.Program {
	t.Helper()
	return checkProgramFiles(t, map[string]string{
		"intro.kat":    introKat,
		"creditos.kat": creditosKat,
	})
}

func checkOne(t *testing.T, src string) *checker.Program {
	t.Helper()
	return checkProgramFiles(t, map[string]string{"test.kat": src})
}

func TestEmitSceneIntroGolden(t *testing.T) {
	prog := checkFixture(t)
	scene, err := EmitScene(prog, "intro")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	data, err := MarshalKatc(scene)
	if err != nil {
		t.Fatalf("MarshalKatc: %v", err)
	}
	want := `{"sceneId":"intro","strings":["lucia","Hola, mundo.","intro.afinidad","sumarPuntos","Seguir","Salir","Vamos.","creditos"],"instructions":[[1,0,1],[4,["bin",">=",["var",2],["lit",10]],3],[2,3,[["lit",5]]],[5,[[4,null,4],[5,["bin",">=",["var",2],["lit",20]],6]]],[1,0,6],[6,7],[3,7]]}`
	if string(data) != want {
		t.Fatalf("intro.katc no coincide con el fixture dorado.\ngot:  %s\nwant: %s", data, want)
	}
}

func TestMarshalKatcNoHTMLEscape(t *testing.T) {
	prog := checkFixture(t)
	scene, err := EmitScene(prog, "intro")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	data, err := MarshalKatc(scene)
	if err != nil {
		t.Fatalf("MarshalKatc: %v", err)
	}
	out := string(data)
	for _, bad := range []string{`\u003e`, `\u003c`, `\u0026`} {
		if strings.Contains(out, bad) {
			t.Fatalf("la salida contiene escape HTML %q: %s", bad, out)
		}
	}
	if !strings.Contains(out, `>=`) {
		t.Fatalf("se esperaba el operador literal >= en: %s", out)
	}
}

func TestMarshalKatcOperatorsAndAmpersandLiteral(t *testing.T) {
	prog := checkOne(t, `@variable afinidad = 10
@character lucia "Lucía"
@scene ops {
    When afinidad >= 10 && afinidad < 20 {
        lucia: "A & B"
    }
}
`)
	scene, err := EmitScene(prog, "ops")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	data, err := MarshalKatc(scene)
	if err != nil {
		t.Fatalf("MarshalKatc: %v", err)
	}
	out := string(data)
	for _, want := range []string{`>=`, `<`, `&&`, `A & B`} {
		if !strings.Contains(out, want) {
			t.Fatalf("se esperaba %q literal en: %s", want, out)
		}
	}
	for _, bad := range []string{`\u003e`, `\u003c`, `\u0026`} {
		if strings.Contains(out, bad) {
			t.Fatalf("la salida contiene escape HTML %q: %s", bad, out)
		}
	}
}

func TestEmitSceneCreditos(t *testing.T) {
	prog := checkFixture(t)
	scene, err := EmitScene(prog, "creditos")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	data, err := MarshalKatc(scene)
	if err != nil {
		t.Fatalf("MarshalKatc: %v", err)
	}
	want := `{"sceneId":"creditos","strings":["lucia","Fin."],"instructions":[[1,0,1]]}`
	if string(data) != want {
		t.Fatalf("creditos.katc no coincide.\ngot:  %s\nwant: %s", data, want)
	}
}

func TestEmitScenesAlphabetical(t *testing.T) {
	prog := checkFixture(t)
	scenes, err := EmitScenes(prog)
	if err != nil {
		t.Fatalf("EmitScenes: %v", err)
	}
	if len(scenes) != 2 {
		t.Fatalf("se esperaban 2 escenas y se obtuvieron %d", len(scenes))
	}
	if scenes[0].SceneID != "creditos" || scenes[1].SceneID != "intro" {
		t.Fatalf("orden esperado [creditos intro], obtenido [%s %s]", scenes[0].SceneID, scenes[1].SceneID)
	}
}

func TestEmitSceneErrors(t *testing.T) {
	prog := checkFixture(t)
	if _, err := EmitScene(prog, "noexiste"); err == nil {
		t.Fatal("se esperaba error para escena inexistente")
	}
	if _, err := EmitScene(nil, "intro"); err == nil {
		t.Fatal("se esperaba error para programa nil")
	}
	if _, err := EmitScenes(nil); err == nil {
		t.Fatal("se esperaba error para EmitScenes con programa nil")
	}
	if _, err := MarshalKatc(nil); err == nil {
		t.Fatal("se esperaba error para escena nil")
	}

	f := parseKat(t, "test.kat", `@character a "A"
@scene s {
    When jugador.ok {
        a: "x"
    }
}
`)
	var sceneDecl *ast.SceneDecl
	for _, d := range f.Declarations {
		if s, ok := d.(*ast.SceneDecl); ok {
			sceneDecl = s
		}
	}
	if sceneDecl == nil {
		t.Fatal("no se encontró @scene en el AST")
	}
	progMissing := &checker.Program{
		Scenes: map[string]*checker.SceneInfo{
			"s": {Name: "s", Decl: sceneDecl},
		},
		Resolved: make(map[ast.Expr]checker.ResolvedExpr),
	}
	if _, err := EmitScene(progMissing, "s"); err == nil {
		t.Fatal("se esperaba error por expresión ausente en prog.Resolved")
	}
}

func TestRepeatWhileAndUntil(t *testing.T) {
	prog := checkOne(t, `@character a "A"
@variable n = 0
@scene loop {
    Repeat While n < 3 {
        a: "w"
    }
    Repeat Until n >= 3 {
        a: "u"
    }
}
`)
	scene, err := EmitScene(prog, "loop")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	wantStrings := []string{"loop.n", "a", "w", "u"}
	if !reflect.DeepEqual(scene.Strings, wantStrings) {
		t.Fatalf("strings = %#v, want %#v", scene.Strings, wantStrings)
	}
	wantInstrs := []any{
		[]any{4, []any{"bin", "<", []any{"var", 0}, []any{"lit", int64(3)}}, 3},
		[]any{1, 1, 2},
		[]any{6, 0},
		[]any{4, []any{"un", "!", []any{"bin", ">=", []any{"var", 0}, []any{"lit", int64(3)}}}, 6},
		[]any{1, 1, 3},
		[]any{6, 3},
	}
	if !reflect.DeepEqual(scene.Instructions, wantInstrs) {
		t.Fatalf("instructions =\n%#v\nwant\n%#v", scene.Instructions, wantInstrs)
	}
}

func TestCallWithoutArguments(t *testing.T) {
	prog := checkOne(t, `@character a "A"
@scene call {
    Call ping()
    a: "ok"
}
`)
	scene, err := EmitScene(prog, "call")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	first, ok := scene.Instructions[0].([]any)
	if !ok {
		t.Fatalf("instrucción inesperada: %#v", scene.Instructions[0])
	}
	args, ok := first[2].([]any)
	if !ok {
		t.Fatalf("args no es []any: %#v", first[2])
	}
	if args == nil || len(args) != 0 {
		t.Fatalf("args debe ser slice no nulo vacío: %#v", first[2])
	}
	if !reflect.DeepEqual(first, []any{2, 0, []any{}}) {
		t.Fatalf("instrucción CALL inesperada: %#v", first)
	}
	data, err := MarshalKatc(scene)
	if err != nil {
		t.Fatalf("MarshalKatc: %v", err)
	}
	if !strings.Contains(string(data), `[2,0,[]]`) {
		t.Fatalf("se esperaba args como [] en JSON: %s", data)
	}
}

func TestEmptySceneNonNilSlices(t *testing.T) {
	prog := checkOne(t, "@scene vacia {}\n")
	scene, err := EmitScene(prog, "vacia")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	if scene.Strings == nil || len(scene.Strings) != 0 {
		t.Fatalf("strings debe ser slice no nulo vacío: %#v", scene.Strings)
	}
	if scene.Instructions == nil || len(scene.Instructions) != 0 {
		t.Fatalf("instructions debe ser slice no nulo vacío: %#v", scene.Instructions)
	}
	data, err := MarshalKatc(scene)
	if err != nil {
		t.Fatalf("MarshalKatc: %v", err)
	}
	want := `{"sceneId":"vacia","strings":[],"instructions":[]}`
	if string(data) != want {
		t.Fatalf("escena vacía inesperada.\ngot:  %s\nwant: %s", data, want)
	}
}

func TestChoiceEmptyBranchAndTwoBranchesWithoutJump(t *testing.T) {
	prog := checkOne(t, `@character a "A"
@scene ch {
    Choice {
        "Cero" {
        }
        "Uno" {
            a: "uno"
        }
        "Dos" {
            a: "dos"
        }
    }
    a: "fin"
}
`)
	scene, err := EmitScene(prog, "ch")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	wantStrings := []string{"Cero", "Uno", "Dos", "a", "uno", "dos", "fin"}
	if !reflect.DeepEqual(scene.Strings, wantStrings) {
		t.Fatalf("strings = %#v, want %#v", scene.Strings, wantStrings)
	}
	wantInstrs := []any{
		[]any{5, []any{
			[]any{0, nil, 1},
			[]any{1, nil, 2},
			[]any{2, nil, 4},
		}},
		[]any{6, 6},
		[]any{1, 3, 4},
		[]any{6, 6},
		[]any{1, 3, 5},
		[]any{6, 6},
		[]any{1, 3, 6},
	}
	if !reflect.DeepEqual(scene.Instructions, wantInstrs) {
		t.Fatalf("instructions =\n%#v\nwant\n%#v", scene.Instructions, wantInstrs)
	}
}

func TestChoiceLabelsInternedBeforeConditionStrings(t *testing.T) {
	prog := checkOne(t, `@character a "A"
@variable s = "x"
@scene c {
    Choice {
        "Uno" {
            Call f("zzz")
        }
        "Dos" When s == "yyyy" {
            Call g()
        }
    }
}
`)
	scene, err := EmitScene(prog, "c")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	wantStrings := []string{"Uno", "Dos", "c.s", "yyyy", "f", "zzz", "g"}
	if !reflect.DeepEqual(scene.Strings, wantStrings) {
		t.Fatalf("strings = %#v, want %#v", scene.Strings, wantStrings)
	}
	wantInstrs := []any{
		[]any{5, []any{
			[]any{0, nil, 1},
			[]any{1, []any{"bin", "==", []any{"var", 2}, []any{"str", 3}}, 3},
		}},
		[]any{2, 4, []any{[]any{"str", 5}}},
		[]any{6, 5},
		[]any{2, 6, []any{}},
		[]any{6, 5},
	}
	if !reflect.DeepEqual(scene.Instructions, wantInstrs) {
		t.Fatalf("instructions =\n%#v\nwant\n%#v", scene.Instructions, wantInstrs)
	}
}

func TestNestedExpressions(t *testing.T) {
	prog := checkOne(t, `@variable n = 2
@variable s = "a"
@character a "A"
@scene exprs {
    When !(n < 3 || s == "hola") && (-n < 0) && jugador.tieneLlave {
        a: "ok"
    }
}
`)
	scene, err := EmitScene(prog, "exprs")
	if err != nil {
		t.Fatalf("EmitScene: %v", err)
	}
	wantStrings := []string{"exprs.n", "exprs.s", "hola", "jugador.tieneLlave", "a", "ok"}
	if !reflect.DeepEqual(scene.Strings, wantStrings) {
		t.Fatalf("strings = %#v, want %#v", scene.Strings, wantStrings)
	}
	wantCond := []any{
		"bin", "&&",
		[]any{
			"bin", "&&",
			[]any{"un", "!", []any{
				"bin", "||",
				[]any{"bin", "<", []any{"var", 0}, []any{"lit", int64(3)}},
				[]any{"bin", "==", []any{"var", 1}, []any{"str", 2}},
			}},
			[]any{"bin", "<", []any{"un", "-", []any{"var", 0}}, []any{"lit", int64(0)}},
		},
		[]any{"ext", 3},
	}
	wantInstrs := []any{
		[]any{4, wantCond, 2},
		[]any{1, 4, 5},
	}
	if !reflect.DeepEqual(scene.Instructions, wantInstrs) {
		t.Fatalf("instructions =\n%#v\nwant\n%#v", scene.Instructions, wantInstrs)
	}
}

func TestEmitManifestFixture(t *testing.T) {
	prog := checkFixture(t)
	m, err := EmitManifest(prog, "")
	if err != nil {
		t.Fatalf("EmitManifest: %v", err)
	}
	if m.EntrySceneID != "intro" {
		t.Fatalf("entrySceneId = %q, want intro", m.EntrySceneID)
	}
	if m.DefaultVariables == nil || m.Characters == nil || m.Assets == nil || m.Graph == nil {
		t.Fatal("los mapas raíz del manifest deben ser no nulos")
	}
	if _, ok := m.DefaultVariables["creditos"]; ok {
		t.Fatal("una escena sin @variable no debe aparecer en defaultVariables")
	}
	if got := m.DefaultVariables["intro"]["afinidad"]; !reflect.DeepEqual(got, int64(10)) {
		t.Fatalf("intro.afinidad = %#v (%T), want int64(10)", got, got)
	}
	lucia, ok := m.Characters["lucia"]
	if !ok {
		t.Fatal("falta characters.lucia")
	}
	if lucia.Name != "Lucía" {
		t.Fatalf("characters.lucia.name = %q", lucia.Name)
	}
	if lucia.Props == nil || lucia.Props["color"] != "#38bdf8" {
		t.Fatalf("characters.lucia.props inesperado: %#v", lucia.Props)
	}
	asset, ok := m.Assets["bg_estudio"]
	if !ok || asset.Type != "image" || asset.Path != "assets/bg/estudio.webp" {
		t.Fatalf("assets.bg_estudio inesperado: %#v", asset)
	}
	intro, ok := m.Graph["intro"]
	if !ok || intro.URL != "./history/intro.katc" {
		t.Fatalf("graph.intro inesperado: %#v", intro)
	}
	if !reflect.DeepEqual(intro.NextScenes, []string{"creditos"}) {
		t.Fatalf("graph.intro.nextScenes = %#v", intro.NextScenes)
	}
	creditos, ok := m.Graph["creditos"]
	if !ok {
		t.Fatal("falta graph.creditos")
	}
	if creditos.NextScenes == nil || len(creditos.NextScenes) != 0 {
		t.Fatalf("graph.creditos.nextScenes debe ser [] no nulo: %#v", creditos.NextScenes)
	}

	data, err := MarshalManifest(m)
	if err != nil {
		t.Fatalf("MarshalManifest: %v", err)
	}
	want := `{
  "entrySceneId": "intro",
  "defaultVariables": {
    "intro": {
      "afinidad": 10
    }
  },
  "characters": {
    "lucia": {
      "name": "Lucía",
      "props": {
        "color": "#38bdf8"
      }
    }
  },
  "assets": {
    "bg_estudio": {
      "type": "image",
      "path": "assets/bg/estudio.webp"
    }
  },
  "graph": {
    "creditos": {
      "url": "./history/creditos.katc",
      "nextScenes": []
    },
    "intro": {
      "url": "./history/intro.katc",
      "nextScenes": [
        "creditos"
      ]
    }
  }
}`
	if string(data) != want {
		t.Fatalf("story-manifest.json no coincide.\ngot:\n%s\nwant:\n%s", data, want)
	}
}

func TestEmitManifestEntrySelectionAndErrors(t *testing.T) {
	prog := checkFixture(t)
	m, err := EmitManifest(prog, "creditos")
	if err != nil {
		t.Fatalf("EmitManifest override: %v", err)
	}
	if m.EntrySceneID != "creditos" {
		t.Fatalf("entrySceneId = %q, want creditos", m.EntrySceneID)
	}
	if _, err := EmitManifest(prog, "noexiste"); err == nil {
		t.Fatal("se esperaba error para entryScene inexistente")
	}

	// Sin "intro": primera escena en orden alfabético.
	sinIntro := checkProgramFiles(t, map[string]string{
		"a.kat": "@scene zeta {}\n",
		"b.kat": "@scene alfa {}\n",
	})
	m2, err := EmitManifest(sinIntro, "")
	if err != nil {
		t.Fatalf("EmitManifest sin intro: %v", err)
	}
	if m2.EntrySceneID != "alfa" {
		t.Fatalf("entrySceneId = %q, want alfa", m2.EntrySceneID)
	}

	// Sin escenas: error.
	vacio, diags := checker.Check([]*ast.File{}, checker.Options{})
	if len(diags) != 0 {
		t.Fatalf("diagnósticos inesperados: %v", diags)
	}
	if _, err := EmitManifest(vacio, ""); err == nil {
		t.Fatal("se esperaba error cuando no hay escenas")
	}
	if _, err := EmitManifest(nil, ""); err == nil {
		t.Fatal("se esperaba error con programa nil")
	}
	if _, err := MarshalManifest(nil); err == nil {
		t.Fatal("se esperaba error con manifest nil")
	}
}

func TestEmitManifestDefaultVariableTypes(t *testing.T) {
	prog := checkOne(t, `@variable i = 3
@variable f = 2.5
@variable s = "hola"
@variable b = true
@scene tipos {
}
`)
	m, err := EmitManifest(prog, "")
	if err != nil {
		t.Fatalf("EmitManifest: %v", err)
	}
	if m.EntrySceneID != "tipos" {
		t.Fatalf("entrySceneId = %q, want tipos", m.EntrySceneID)
	}
	vars := m.DefaultVariables["tipos"]
	if vars == nil {
		t.Fatal("falta defaultVariables.tipos")
	}
	checks := map[string]any{
		"i": int64(3),
		"f": float64(2.5),
		"s": "hola",
		"b": true,
	}
	for k, want := range checks {
		got, ok := vars[k]
		if !ok {
			t.Fatalf("falta defaultVariables.tipos.%s", k)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("tipos.%s = %#v (%T), want %#v (%T)", k, got, got, want, want)
		}
	}
	data, err := MarshalManifest(m)
	if err != nil {
		t.Fatalf("MarshalManifest: %v", err)
	}
	text := string(data)
	for _, want := range []string{`"i": 3`, `"f": 2.5`, `"s": "hola"`, `"b": true`} {
		if !strings.Contains(text, want) {
			t.Fatalf("se esperaba %q en el manifest: %s", want, text)
		}
	}
}

func TestEmitTypesFixture(t *testing.T) {
	prog := checkFixture(t)
	out := EmitTypes(prog)
	if out != EmitTypes(prog) {
		t.Fatal("EmitTypes no es determinista")
	}
	checks := []string{
		"// AUTO-GENERATED BY kataru-compiler — DO NOT EDIT",
		"declare global {",
		"type KataruPrimitive = string | number | boolean;",
		"type KataruVar<T extends KataruPrimitive> = { readonly get: () => T; readonly set: (newValue: T) => void; };",
		"interface KataruSceneRegistry {",
		"readonly afinidad: KataruVar<number>;",
		"readonly intro: {",
		"readonly creditos: {};",
		"interface KataruCharacterRegistry {",
		"readonly lucia: {",
		`readonly name: "Lucía";`,
		`readonly color: "#38bdf8";`,
		"interface KataruNovelAPI {",
		"readonly currentScene: keyof KataruSceneRegistry | string;",
		"readonly jump: (sceneId: keyof KataruSceneRegistry | string) => void;",
		"interface KataruProps {",
		"readonly scene: KataruSceneRegistry;",
		"readonly characters: KataruCharacterRegistry;",
		"readonly novel: KataruNovelAPI;",
		"type KataruFunc<TArgs extends unknown[] = [], TReturn = void> = (props: KataruProps, ...args: TArgs) => TReturn | Promise<TReturn>;",
		"export {};",
	}
	for _, want := range checks {
		if !strings.Contains(out, want) {
			t.Fatalf("faltó %q en kataru.types.d.ts:\n%s", want, out)
		}
	}
	if strings.Contains(out, "scenes") {
		t.Fatal("el .d.ts no debe mencionar 'scenes' (solo props.scene en singular)")
	}
	if strings.Contains(out, "Object(") {
		t.Fatal("el .d.ts no debe contener Object(")
	}
	if !strings.Contains(out, "get: () => T") || !strings.Contains(out, "set: (newValue: T) => void") {
		t.Fatal("KataruVar debe declarar get y set")
	}
	if !strings.Contains(out, "props: KataruProps") {
		t.Fatal("KataruFunc debe recibir props: KataruProps")
	}
}

func TestEmitTypesInferredTypesAndDeterminism(t *testing.T) {
	prog := checkOne(t, `@variable n = 1
@variable f = 1.5
@variable s = "txt"
@variable b = false
@scene tipos {
}
`)
	out := EmitTypes(prog)
	checks := []string{
		"readonly n: KataruVar<number>;",
		"readonly f: KataruVar<number>;",
		"readonly s: KataruVar<string>;",
		"readonly b: KataruVar<boolean>;",
	}
	for _, want := range checks {
		if !strings.Contains(out, want) {
			t.Fatalf("faltó %q en:\n%s", want, out)
		}
	}
}

func TestEmitTypesEscapesCharacterNames(t *testing.T) {
	prog := checkOne(t, `@character raro "A\"B\\C"
@scene esc {
}
`)
	out := EmitTypes(prog)
	checks := []string{
		`readonly name: "A\"B\\C";`,
		"readonly props: {};",
	}
	for _, want := range checks {
		if !strings.Contains(out, want) {
			t.Fatalf("faltó %q en:\n%s", want, out)
		}
	}
}

func TestEmitTypesNoScenesUsesString(t *testing.T) {
	f := parseKat(t, "chars.kat", `@character raro "Ana" {
    nivel: 2
}
`)
	prog := &checker.Program{Characters: make(map[string]*ast.CharacterDecl)}
	for _, d := range f.Declarations {
		if c, ok := d.(*ast.CharacterDecl); ok {
			prog.Characters[c.Name] = c
		}
	}
	out := EmitTypes(prog)
	checks := []string{
		`readonly name: "Ana";`,
		"readonly nivel: 2;",
		"readonly currentScene: string;",
		"readonly jump: (sceneId: string) => void;",
	}
	for _, want := range checks {
		if !strings.Contains(out, want) {
			t.Fatalf("faltó %q en:\n%s", want, out)
		}
	}
	if strings.Contains(out, "keyof KataruSceneRegistry") {
		t.Fatalf("sin escenas no debe usar keyof KataruSceneRegistry:\n%s", out)
	}

	// Determinismo y orden alfabético de escenas y personajes.
	multi := checkProgramFiles(t, map[string]string{
		"a.kat": `@variable z = 1
@variable a = 2
@scene beta {
}
@character zoe "Zoe"
`,
		"b.kat": `@scene alfa {
}
@character ana "Ana"
`,
	})
	outMulti := EmitTypes(multi)
	if outMulti != EmitTypes(multi) {
		t.Fatal("EmitTypes no es determinista con varias escenas")
	}
	if strings.Index(outMulti, "readonly alfa:") > strings.Index(outMulti, "readonly beta:") {
		t.Fatalf("las escenas no están ordenadas alfabéticamente:\n%s", outMulti)
	}
	if strings.Index(outMulti, "readonly ana:") > strings.Index(outMulti, "readonly zoe:") {
		t.Fatalf("los personajes no están ordenados alfabéticamente:\n%s", outMulti)
	}
	if strings.Index(outMulti, "readonly a: KataruVar<number>;") > strings.Index(outMulti, "readonly z: KataruVar<number>;") {
		t.Fatalf("las variables no están ordenadas alfabéticamente:\n%s", outMulti)
	}
	if !strings.Contains(outMulti, `readonly name: "Ana";`) || !strings.Contains(outMulti, `readonly name: "Zoe";`) {
		t.Fatalf("faltan personajes en:\n%s", outMulti)
	}
	if !strings.Contains(outMulti, "readonly alfa: {};") || !strings.Contains(outMulti, "readonly beta: {") {
		t.Fatalf("registro de escenas inesperado:\n%s", outMulti)
	}
}
