package checker

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/diagnostic"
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

func parseFile(t *testing.T, path, src string) *ast.File {
	t.Helper()
	f, diags := parser.Parse(path, src)
	if len(diags) != 0 {
		t.Fatalf("diagnósticos del parser en %s: %v", path, diags)
	}
	return f
}

func checkSource(t *testing.T, path, src string, opts Options) (*Program, []diagnostic.Diagnostic) {
	t.Helper()
	return Check([]*ast.File{parseFile(t, path, src)}, opts)
}

func requireNoDiags(t *testing.T, diags []diagnostic.Diagnostic) {
	t.Helper()
	if len(diags) != 0 {
		t.Fatalf("diagnósticos inesperados: %v", diags)
	}
}

func countCode(diags []diagnostic.Diagnostic, code string) int {
	n := 0
	for _, d := range diags {
		if d.Code == code {
			n++
		}
	}
	return n
}

func requireCode(t *testing.T, diags []diagnostic.Diagnostic, code string) diagnostic.Diagnostic {
	t.Helper()
	for _, d := range diags {
		if d.Code == code {
			return d
		}
	}
	t.Fatalf("no se encontró diagnóstico %s en: %v", code, diags)
	return diagnostic.Diagnostic{}
}

func checkExprType(t *testing.T, exprSrc string, want ValueType) {
	t.Helper()
	src := "@scene s {\n    Call f(" + exprSrc + ")\n}\n"
	prog, diags := checkSource(t, "expr.kat", src, Options{})
	requireNoDiags(t, diags)

	scene := prog.Files[0].Declarations[0].(*ast.SceneDecl)
	call, ok := scene.Body[0].(*ast.CallStmt)
	if !ok || len(call.Args) != 1 {
		t.Fatalf("se esperaba CallStmt con 1 argumento: %#v", scene.Body[0])
	}
	arg := call.Args[0]
	res, ok := prog.Resolved[arg]
	if !ok {
		t.Fatalf("expresión %q sin entrada en Program.Resolved", exprSrc)
	}
	if res.Type != want {
		t.Fatalf("expresión %q: Type=%s, want %s", exprSrc, res.Type, want)
	}
}

func TestFixtureIntroYCreditos(t *testing.T) {
	fIntro := parseFile(t, "src/scripts/intro.kat", introKat)
	fCreditos := parseFile(t, "src/scripts/creditos.kat", creditosKat)

	prog, diags := Check([]*ast.File{fIntro, fCreditos}, Options{})
	requireNoDiags(t, diags)

	if prog.Assets["bg_estudio"] == nil {
		t.Fatalf("falta asset bg_estudio en Program.Assets")
	}
	if prog.Characters["lucia"] == nil {
		t.Fatalf("falta personaje lucia en Program.Characters")
	}

	varInfo, ok := prog.Variables["intro.afinidad"]
	if !ok {
		t.Fatalf("falta variable intro.afinidad en Program.Variables")
	}
	if varInfo.Scene != "intro" || varInfo.Name != "afinidad" || varInfo.QualifiedName != "intro.afinidad" {
		t.Fatalf("VarInfo incorrecta: %+v", varInfo)
	}
	if varInfo.Type != TypeInt || varInfo.Decl == nil {
		t.Fatalf("VarInfo tipo/decl incorrectos: %+v", varInfo)
	}

	creditScene := prog.Scenes["creditos"]
	if creditScene == nil || creditScene.File != "src/scripts/creditos.kat" {
		t.Fatalf("SceneInfo creditos incorrecta: %+v", creditScene)
	}
	introScene := prog.Scenes["intro"]
	if introScene == nil {
		t.Fatalf("falta SceneInfo intro")
	}
	if !reflect.DeepEqual(introScene.NextScenes, []string{"creditos"}) {
		t.Fatalf("NextScenes[intro]=%v, want [creditos]", introScene.NextScenes)
	}

	// 'afinidad' dentro de intro se resuelve como var "intro.afinidad".
	introDecl := fIntro.Declarations[3].(*ast.SceneDecl)
	when := introDecl.Body[1].(*ast.WhenStmt)
	cond := when.Condition.(*ast.BinaryExpr)
	ident := cond.Left.(*ast.IdentExpr)
	res, ok := prog.Resolved[ident]
	if !ok {
		t.Fatalf("afinidad sin entrada en Program.Resolved")
	}
	want := ResolvedExpr{Kind: ExprVar, Type: TypeInt, QualifiedName: "intro.afinidad"}
	if res != want {
		t.Fatalf("Resolved[afinidad]=%+v, want %+v", res, want)
	}

	lit := cond.Right.(*ast.IntLit)
	litRes := prog.Resolved[lit]
	if litRes.Kind != ExprLit || litRes.Type != TypeInt {
		t.Fatalf("Resolved[10]=%+v", litRes)
	}

	condRes := prog.Resolved[cond]
	if condRes.Kind != ExprBinary || condRes.Type != TypeBool {
		t.Fatalf("Resolved[condición]=%+v", condRes)
	}
}

func TestNextScenesSinDuplicadosYOrdenadas(t *testing.T) {
	fIntro := parseFile(t, "intro.kat", `@scene intro {
    Jump creditos
    Jump creditos
    Jump alpha
}
`)
	fCreditos := parseFile(t, "creditos.kat", `@scene creditos {}
`)
	fAlpha := parseFile(t, "alpha.kat", `@scene alpha {}
`)

	prog, diags := Check([]*ast.File{fIntro, fCreditos, fAlpha}, Options{})
	requireNoDiags(t, diags)

	info := prog.Scenes["intro"]
	if info == nil {
		t.Fatalf("falta SceneInfo intro")
	}
	want := []string{"alpha", "creditos"}
	if !reflect.DeepEqual(info.NextScenes, want) {
		t.Fatalf("NextScenes=%v, want %v", info.NextScenes, want)
	}
}

func TestAccesoCualificadoEntreEscenas(t *testing.T) {
	fIntro := parseFile(t, "intro.kat", introKat)
	fCreditos := parseFile(t, "creditos.kat", `@scene creditos {
    When intro.afinidad >= 1 {
        Jump intro
    }
}
`)
	prog, diags := Check([]*ast.File{fIntro, fCreditos}, Options{})
	requireNoDiags(t, diags)

	creditDecl := fCreditos.Declarations[0].(*ast.SceneDecl)
	when := creditDecl.Body[0].(*ast.WhenStmt)
	cond := when.Condition.(*ast.BinaryExpr)
	member := cond.Left.(*ast.MemberExpr)
	res, ok := prog.Resolved[member]
	if !ok {
		t.Fatalf("intro.afinidad sin entrada en Program.Resolved")
	}
	want := ResolvedExpr{Kind: ExprVar, Type: TypeInt, QualifiedName: "intro.afinidad"}
	if res != want {
		t.Fatalf("Resolved[intro.afinidad]=%+v, want %+v", res, want)
	}
}

func TestVariableSinCualificarYDesconocida(t *testing.T) {
	t.Run("sin cualificar", func(t *testing.T) {
		fIntro := parseFile(t, "intro.kat", introKat)
		fCreditos := parseFile(t, "creditos.kat", `@scene creditos {
    When afinidad >= 1 {
        Jump intro
    }
}
`)
		_, diags := Check([]*ast.File{fIntro, fCreditos}, Options{})
		if len(diags) != 1 || diags[0].Code != CodeUnqualifiedVar {
			t.Fatalf("diagnósticos: %v, want 1 E_UNQUALIFIED_VAR", diags)
		}
		if !strings.Contains(diags[0].Message, "intro.afinidad") {
			t.Fatalf("el mensaje debe sugerir intro.afinidad: %q", diags[0].Message)
		}
	})

	t.Run("desconocida en escena conocida", func(t *testing.T) {
		fIntro := parseFile(t, "intro.kat", introKat)
		fCreditos := parseFile(t, "creditos.kat", `@scene creditos {
    When intro.noExiste == 1 {
        Jump intro
    }
}
`)
		_, diags := Check([]*ast.File{fIntro, fCreditos}, Options{})
		if len(diags) != 1 || diags[0].Code != CodeUnknownVar {
			t.Fatalf("diagnósticos: %v, want 1 E_UNKNOWN_VAR", diags)
		}
	})
}

func TestReferenciasExternasTS(t *testing.T) {
	src := `@scene s {
    When jugador.tieneLlave && jugador.nivel >= 3 {
        Call abrir(jugador.stats.fuerza)
    }
}
`
	prog, diags := checkSource(t, "ext.kat", src, Options{})
	requireNoDiags(t, diags)

	scene := prog.Files[0].Declarations[0].(*ast.SceneDecl)
	when := scene.Body[0].(*ast.WhenStmt)
	andExpr := when.Condition.(*ast.BinaryExpr)
	leftMember := andExpr.Left.(*ast.MemberExpr)
	rightCmp := andExpr.Right.(*ast.BinaryExpr)
	nivelMember := rightCmp.Left.(*ast.MemberExpr)

	resLeft := prog.Resolved[leftMember]
	if resLeft.Kind != ExprExt || resLeft.Type != TypeUnknown || resLeft.ExtPath != "jugador.tieneLlave" {
		t.Fatalf("Resolved[jugador.tieneLlave]=%+v", resLeft)
	}
	resNivel := prog.Resolved[nivelMember]
	if resNivel.Kind != ExprExt || resNivel.Type != TypeUnknown || resNivel.ExtPath != "jugador.nivel" {
		t.Fatalf("Resolved[jugador.nivel]=%+v", resNivel)
	}
	resAnd := prog.Resolved[andExpr]
	if resAnd.Kind != ExprBinary || resAnd.Type != TypeBool {
		t.Fatalf("Resolved[&&]=%+v", resAnd)
	}

	call := when.Body[0].(*ast.CallStmt)
	arg := call.Args[0].(*ast.MemberExpr)
	resArg := prog.Resolved[arg]
	if resArg.Kind != ExprExt || resArg.Type != TypeUnknown || resArg.ExtPath != "jugador.stats.fuerza" {
		t.Fatalf("Resolved[jugador.stats.fuerza]=%+v", resArg)
	}
}

func TestScopeAmbiguo(t *testing.T) {
	cases := []struct {
		name     string
		src      string
		wantVars int
	}{
		{
			name:     "cero escenas",
			src:      "@asset image a \"a.png\"\n",
			wantVars: 0,
		},
		{
			name:     "dos escenas",
			src:      "@scene a {}\n@scene b {}\n",
			wantVars: 0,
		},
		{
			name:     "variable sin escena",
			src:      "@variable x = 1\n",
			wantVars: 0,
		},
		{
			name:     "variables ambiguas con dos escenas",
			src:      "@variable x = 1\n@scene a {}\n@scene b {}\n",
			wantVars: 0,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			prog, diags := checkSource(t, "scope.kat", tc.src, Options{})
			if countCode(diags, CodeScopeAmbiguous) != 1 {
				t.Fatalf("diagnósticos: %v, want 1 E_SCOPE_AMBIGUOUS", diags)
			}
			if len(prog.Variables) != tc.wantVars {
				t.Fatalf("variables registradas: got %d, want %d", len(prog.Variables), tc.wantVars)
			}
		})
	}
}

func TestIDsDuplicadosYPropsDuplicadas(t *testing.T) {
	t.Run("asset duplicado", func(t *testing.T) {
		f1 := parseFile(t, "a.kat", "@asset image dup \"a.png\"\n@scene s1 {}\n")
		f2 := parseFile(t, "b.kat", "@asset image dup \"b.png\"\n@scene s2 {}\n")
		_, diags := Check([]*ast.File{f1, f2}, Options{})
		if len(diags) != 1 || diags[0].Code != CodeDuplicateID {
			t.Fatalf("diagnósticos: %v, want 1 E_DUPLICATE_ID", diags)
		}
	})

	t.Run("character duplicado", func(t *testing.T) {
		f1 := parseFile(t, "a.kat", "@character c \"C\"\n@scene s1 {}\n")
		f2 := parseFile(t, "b.kat", "@character c \"Otro\"\n@scene s2 {}\n")
		_, diags := Check([]*ast.File{f1, f2}, Options{})
		if len(diags) != 1 || diags[0].Code != CodeDuplicateID {
			t.Fatalf("diagnósticos: %v, want 1 E_DUPLICATE_ID", diags)
		}
	})

	t.Run("scene duplicada", func(t *testing.T) {
		f1 := parseFile(t, "a.kat", "@scene dup {}\n")
		f2 := parseFile(t, "b.kat", "@scene dup {}\n")
		_, diags := Check([]*ast.File{f1, f2}, Options{})
		if len(diags) != 1 || diags[0].Code != CodeDuplicateID {
			t.Fatalf("diagnósticos: %v, want 1 E_DUPLICATE_ID", diags)
		}
	})

	t.Run("variable duplicada en la misma escena", func(t *testing.T) {
		src := "@variable x = 1\n@variable x = 2\n@scene s {}\n"
		_, diags := checkSource(t, "v.kat", src, Options{})
		if len(diags) != 1 || diags[0].Code != CodeDuplicateID {
			t.Fatalf("diagnósticos: %v, want 1 E_DUPLICATE_ID", diags)
		}
	})

	t.Run("misma variable en escenas distintas", func(t *testing.T) {
		f1 := parseFile(t, "a.kat", "@variable intentos = 0\n@scene a {}\n")
		f2 := parseFile(t, "b.kat", "@variable intentos = 0\n@scene b {}\n")
		prog, diags := Check([]*ast.File{f1, f2}, Options{})
		requireNoDiags(t, diags)
		if prog.Variables["a.intentos"] == nil || prog.Variables["b.intentos"] == nil {
			t.Fatalf("faltan variables por escena: %+v", prog.Variables)
		}
	})

	t.Run("propiedad duplicada en character", func(t *testing.T) {
		src := "@character c \"C\" { color: \"a\" color: \"b\" }\n@scene s {}\n"
		_, diags := checkSource(t, "p.kat", src, Options{})
		if len(diags) != 1 || diags[0].Code != CodeDuplicateProp {
			t.Fatalf("diagnósticos: %v, want 1 E_DUPLICATE_PROP", diags)
		}
	})
}

func TestCondicionesTipoIncorrecto(t *testing.T) {
	src := `@variable afinidad = 10
@scene s {
    When afinidad {
        Jump s
    }
    Choice {
        "x" When "si" {
            Jump s
        }
    }
    Repeat Until 1 {
        Jump s
    }
}
`
	_, diags := checkSource(t, "cond.kat", src, Options{})
	if len(diags) != 3 || countCode(diags, CodeTypeMismatch) != 3 {
		t.Fatalf("diagnósticos: %v, want 3 E_TYPE_MISMATCH", diags)
	}
}

func TestOperadoresTipoIncorrecto(t *testing.T) {
	cases := []string{
		`"a" + 1`,
		`true < false`,
		`-"hola"`,
		`!5`,
		`1 == "1"`,
		`1 && true`,
	}
	for _, expr := range cases {
		t.Run(expr, func(t *testing.T) {
			src := "@scene s {\n    Call f(" + expr + ")\n}\n"
			_, diags := checkSource(t, "op.kat", src, Options{})
			if len(diags) != 1 || diags[0].Code != CodeTypeMismatch {
				t.Fatalf("diagnósticos para %q: %v, want 1 E_TYPE_MISMATCH", expr, diags)
			}
		})
	}
}

func TestTiposValidosDeOperadores(t *testing.T) {
	cases := []struct {
		expr string
		want ValueType
	}{
		{`1 + 2.5`, TypeFloat},
		{`1 < 2.5`, TypeBool},
		{`"a" + "b"`, TypeString},
		{`1 == 1.0`, TypeBool},
		{`4 / 2`, TypeFloat},
	}
	for _, tc := range cases {
		t.Run(tc.expr, func(t *testing.T) {
			checkExprType(t, tc.expr, tc.want)
		})
	}

	// La comparación válida también se acepta como condición.
	_, diags := checkSource(t, "condok.kat", "@scene s {\n    When 1 < 2.5 {\n        Jump s\n    }\n}\n", Options{})
	requireNoDiags(t, diags)
}

func TestReferenciasInvalidas(t *testing.T) {
	t.Run("personaje desconocido", func(t *testing.T) {
		_, diags := checkSource(t, "say.kat", "@scene s {\n    marta: \"Hola\"\n}\n", Options{})
		if len(diags) != 1 || diags[0].Code != CodeUnknownChar {
			t.Fatalf("diagnósticos: %v, want 1 E_UNKNOWN_CHAR", diags)
		}
		if !strings.Contains(diags[0].Message, "marta") {
			t.Fatalf("mensaje sin personaje: %q", diags[0].Message)
		}
	})

	t.Run("escena desconocida", func(t *testing.T) {
		_, diags := checkSource(t, "jump.kat", "@scene s {\n    Jump noexiste\n}\n", Options{})
		if len(diags) != 1 || diags[0].Code != CodeUnknownScene {
			t.Fatalf("diagnósticos: %v, want 1 E_UNKNOWN_SCENE", diags)
		}
		if !strings.Contains(diags[0].Message, "noexiste") {
			t.Fatalf("mensaje sin escena: %q", diags[0].Message)
		}
	})

	memberCases := []struct {
		name string
		src  string
	}{
		{
			name: "variable local con miembro",
			src:  "@variable afinidad = 10\n@scene s {\n    Call f(afinidad.foo)\n}\n",
		},
		{
			name: "variable de escena con miembro extra",
			src:  "@variable afinidad = 10\n@scene intro {\n    Call f(intro.afinidad.foo)\n}\n",
		},
		{
			name: "raíz no identificador",
			src:  "@scene s {\n    Call f((1 + 2).x)\n}\n",
		},
	}
	for _, tc := range memberCases {
		t.Run(tc.name, func(t *testing.T) {
			_, diags := checkSource(t, "member.kat", tc.src, Options{})
			if len(diags) != 1 || diags[0].Code != CodeInvalidMember {
				t.Fatalf("diagnósticos: %v, want 1 E_INVALID_MEMBER", diags)
			}
		})
	}
}

func TestAssetsEnDisco(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "assets", "bg.webp"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "assets", "dir"), 0o755); err != nil {
		t.Fatal(err)
	}

	t.Run("archivo existente", func(t *testing.T) {
		_, diags := checkSource(t, "asset.kat",
			"@asset image bg \"assets/bg.webp\"\n@scene s {}\n", Options{Root: root})
		requireNoDiags(t, diags)
	})

	t.Run("archivo faltante", func(t *testing.T) {
		_, diags := checkSource(t, "asset.kat",
			"@asset image missing \"assets/missing.png\"\n@scene s {}\n", Options{Root: root})
		if len(diags) != 1 || diags[0].Code != CodeAssetNotFound {
			t.Fatalf("diagnósticos: %v, want 1 E_ASSET_NOT_FOUND", diags)
		}
	})

	t.Run("directorio", func(t *testing.T) {
		_, diags := checkSource(t, "asset.kat",
			"@asset image dirAsset \"assets/dir\"\n@scene s {}\n", Options{Root: root})
		if len(diags) != 1 || diags[0].Code != CodeAssetNotFound {
			t.Fatalf("diagnósticos: %v, want 1 E_ASSET_NOT_FOUND", diags)
		}
	})

	t.Run("omitido sin Root", func(t *testing.T) {
		_, diags := checkSource(t, "asset.kat",
			"@asset image missing \"assets/missing.png\"\n@scene s {}\n", Options{})
		requireNoDiags(t, diags)
	})
}

func TestSinCascadaDeErrores(t *testing.T) {
	src := `@scene s {
    When ("a" + 1) == 2 {
        Jump s
    }
}
`
	_, diags := checkSource(t, "cascade.kat", src, Options{})
	if len(diags) != 1 || diags[0].Code != CodeTypeMismatch {
		t.Fatalf("diagnósticos: %v, want 1 E_TYPE_MISMATCH sin cascada", diags)
	}
}

func TestResolvedUsaPunterosComparables(t *testing.T) {
	src := "@variable x = 1\n@scene s {\n    Call f(x)\n}\n"
	prog, diags := checkSource(t, "ptr.kat", src, Options{})
	requireNoDiags(t, diags)
	scene := prog.Files[0].Declarations[1].(*ast.SceneDecl)
	call := scene.Body[0].(*ast.CallStmt)
	arg := call.Args[0]
	if _, ok := prog.Resolved[arg]; !ok {
		t.Fatalf("la expresión puntero debe ser clave válida en Program.Resolved")
	}
}
