package parser

import (
	"strconv"
	"strings"
	"testing"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/diagnostic"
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

func parseOK(t *testing.T, file, src string) *ast.File {
	t.Helper()
	f, diags := Parse(file, src)
	if len(diags) != 0 {
		t.Fatalf("diagnósticos inesperados en %s: %v", file, diags)
	}
	if f == nil {
		t.Fatalf("AST nil para %s", file)
	}
	return f
}

func parseExpr(t *testing.T, exprSrc string) ast.Expr {
	t.Helper()
	src := "@scene s {\n    Call f(" + exprSrc + ")\n}\n"
	f := parseOK(t, "expr.kat", src)
	scene, ok := f.Declarations[0].(*ast.SceneDecl)
	if !ok {
		t.Fatalf("se esperaba SceneDecl")
	}
	call, ok := scene.Body[0].(*ast.CallStmt)
	if !ok {
		t.Fatalf("se esperaba CallStmt, got %T", scene.Body[0])
	}
	if len(call.Args) != 1 {
		t.Fatalf("se esperaba 1 argumento, got %d", len(call.Args))
	}
	return call.Args[0]
}

func exprString(e ast.Expr) string {
	switch n := e.(type) {
	case *ast.IntLit:
		return strconv.FormatInt(n.Value, 10)
	case *ast.FloatLit:
		return strconv.FormatFloat(n.Value, 'g', -1, 64)
	case *ast.StringLit:
		return strconv.Quote(n.Value)
	case *ast.BoolLit:
		return strconv.FormatBool(n.Value)
	case *ast.IdentExpr:
		return n.Name
	case *ast.MemberExpr:
		return exprString(n.Object) + "." + n.Property
	case *ast.UnaryExpr:
		return "(" + n.Op + " " + exprString(n.Right) + ")"
	case *ast.BinaryExpr:
		return "(" + exprString(n.Left) + " " + n.Op + " " + exprString(n.Right) + ")"
	default:
		return "?"
	}
}

func TestFixtureIntro(t *testing.T) {
	f := parseOK(t, "src/scripts/intro.kat", introKat)
	if f.Path != "src/scripts/intro.kat" {
		t.Fatalf("Path=%q", f.Path)
	}
	if len(f.Declarations) != 4 {
		t.Fatalf("cantidad de declaraciones: got %d, want 4", len(f.Declarations))
	}

	asset, ok := f.Declarations[0].(*ast.AssetDecl)
	if !ok {
		t.Fatalf("decl 0: se esperaba AssetDecl, got %T", f.Declarations[0])
	}
	if asset.AssetType != "image" || asset.Name != "bg_estudio" || asset.Path != "assets/bg/estudio.webp" {
		t.Fatalf("AssetDecl incorrecto: %+v", asset)
	}

	variable, ok := f.Declarations[1].(*ast.VariableDecl)
	if !ok {
		t.Fatalf("decl 1: se esperaba VariableDecl, got %T", f.Declarations[1])
	}
	if variable.Name != "afinidad" {
		t.Fatalf("VariableDecl.Name=%q", variable.Name)
	}
	intVal, ok := variable.Value.(*ast.IntLit)
	if !ok || intVal.Value != 10 {
		t.Fatalf("VariableDecl.Value incorrecto: %#v", variable.Value)
	}

	character, ok := f.Declarations[2].(*ast.CharacterDecl)
	if !ok {
		t.Fatalf("decl 2: se esperaba CharacterDecl, got %T", f.Declarations[2])
	}
	if character.Name != "lucia" || character.DisplayName != "Lucía" {
		t.Fatalf("CharacterDecl incorrecto: %+v", character)
	}
	if len(character.Props) != 1 || character.Props[0].Key != "color" {
		t.Fatalf("CharacterDecl.Props incorrectas: %+v", character.Props)
	}
	colorVal, ok := character.Props[0].Value.(*ast.StringLit)
	if !ok || colorVal.Value != "#38bdf8" {
		t.Fatalf("prop color incorrecta: %#v", character.Props[0].Value)
	}

	scene, ok := f.Declarations[3].(*ast.SceneDecl)
	if !ok {
		t.Fatalf("decl 3: se esperaba SceneDecl, got %T", f.Declarations[3])
	}
	if scene.Name != "intro" {
		t.Fatalf("SceneDecl.Name=%q", scene.Name)
	}
	if scene.Pos().File != "src/scripts/intro.kat" || scene.Pos().Line != 7 || scene.Pos().Column != 1 {
		t.Fatalf("SceneDecl.Pos incorrecta: %+v", scene.Pos())
	}
	if len(scene.Body) != 3 {
		t.Fatalf("cuerpo de intro: got %d stmts, want 3", len(scene.Body))
	}

	say, ok := scene.Body[0].(*ast.SayStmt)
	if !ok {
		t.Fatalf("stmt 0: se esperaba SayStmt, got %T", scene.Body[0])
	}
	if say.Character != "lucia" || say.Text != "Hola, mundo." {
		t.Fatalf("SayStmt incorrecto: %+v", say)
	}

	when, ok := scene.Body[1].(*ast.WhenStmt)
	if !ok {
		t.Fatalf("stmt 1: se esperaba WhenStmt, got %T", scene.Body[1])
	}
	if when.Pos().Line != 9 || when.Pos().Column != 5 {
		t.Fatalf("WhenStmt.Pos incorrecta: %+v", when.Pos())
	}
	if exprString(when.Condition) != "(afinidad >= 10)" {
		t.Fatalf("condición When incorrecta: %s", exprString(when.Condition))
	}
	if len(when.Body) != 1 {
		t.Fatalf("cuerpo When: got %d, want 1", len(when.Body))
	}
	call, ok := when.Body[0].(*ast.CallStmt)
	if !ok {
		t.Fatalf("When.Body[0]: se esperaba CallStmt, got %T", when.Body[0])
	}
	if call.Pos().Line != 10 || call.Pos().Column != 9 {
		t.Fatalf("CallStmt.Pos incorrecta: %+v", call.Pos())
	}
	if call.FuncName != "sumarPuntos" || len(call.Args) != 1 {
		t.Fatalf("CallStmt incorrecto: %+v", call)
	}
	if arg, ok := call.Args[0].(*ast.IntLit); !ok || arg.Value != 5 {
		t.Fatalf("argumento de Call incorrecto: %#v", call.Args[0])
	}

	choice, ok := scene.Body[2].(*ast.ChoiceStmt)
	if !ok {
		t.Fatalf("stmt 2: se esperaba ChoiceStmt, got %T", scene.Body[2])
	}
	if len(choice.Options) != 2 {
		t.Fatalf("Choice options: got %d, want 2", len(choice.Options))
	}

	opt0 := choice.Options[0]
	if opt0.Text != "Seguir" || opt0.Condition != nil || len(opt0.Body) != 1 {
		t.Fatalf("opción 0 incorrecta: %+v", opt0)
	}
	if optSay, ok := opt0.Body[0].(*ast.SayStmt); !ok || optSay.Character != "lucia" || optSay.Text != "Vamos." {
		t.Fatalf("opción 0 body incorrecto: %#v", opt0.Body[0])
	}

	opt1 := choice.Options[1]
	if opt1.Text != "Salir" || opt1.Condition == nil || len(opt1.Body) != 1 {
		t.Fatalf("opción 1 incorrecta: %+v", opt1)
	}
	if exprString(opt1.Condition) != "(afinidad >= 20)" {
		t.Fatalf("condición opción 1: %s", exprString(opt1.Condition))
	}
	jump, ok := opt1.Body[0].(*ast.JumpStmt)
	if !ok {
		t.Fatalf("opción 1 body: se esperaba JumpStmt, got %T", opt1.Body[0])
	}
	if jump.Pos().Line != 17 || jump.Pos().Column != 13 {
		t.Fatalf("JumpStmt.Pos incorrecta: %+v", jump.Pos())
	}
	if jump.Target != "creditos" {
		t.Fatalf("JumpStmt.Target=%q", jump.Target)
	}
}

func TestFixtureCreditos(t *testing.T) {
	f := parseOK(t, "src/scripts/creditos.kat", creditosKat)
	if len(f.Declarations) != 1 {
		t.Fatalf("declaraciones: got %d, want 1", len(f.Declarations))
	}
	scene, ok := f.Declarations[0].(*ast.SceneDecl)
	if !ok {
		t.Fatalf("se esperaba SceneDecl, got %T", f.Declarations[0])
	}
	if scene.Name != "creditos" || len(scene.Body) != 1 {
		t.Fatalf("SceneDecl incorrecto: %+v", scene)
	}
	say, ok := scene.Body[0].(*ast.SayStmt)
	if !ok || say.Character != "lucia" || say.Text != "Fin." {
		t.Fatalf("SayStmt incorrecto: %#v", scene.Body[0])
	}
}

func TestCharacterBloqueOpcionalYComas(t *testing.T) {
	src := `@character a "A"
@character b "B" {}
@character c "C" { color: "#fff", level: 2 }
@character d "D" {
    active: true
    weight: 1.5,
}
@character e "E" { name: "x" flag: false }
`
	f := parseOK(t, "chars.kat", src)
	if len(f.Declarations) != 5 {
		t.Fatalf("declaraciones: got %d, want 5", len(f.Declarations))
	}

	expectProps := []int{0, 0, 2, 2, 2}
	for i, want := range expectProps {
		ch, ok := f.Declarations[i].(*ast.CharacterDecl)
		if !ok {
			t.Fatalf("decl %d: se esperaba CharacterDecl, got %T", i, f.Declarations[i])
		}
		if len(ch.Props) != want {
			t.Fatalf("decl %d (%s): props got %d, want %d", i, ch.Name, len(ch.Props), want)
		}
	}

	c := f.Declarations[2].(*ast.CharacterDecl)
	if c.Props[0].Key != "color" || exprString(c.Props[0].Value.(ast.Expr)) != `"#fff"` {
		t.Fatalf("prop 0 de c incorrecta: %+v", c.Props[0])
	}
	if v, ok := c.Props[1].Value.(*ast.IntLit); !ok || v.Value != 2 {
		t.Fatalf("prop 1 de c incorrecta: %#v", c.Props[1].Value)
	}

	d := f.Declarations[3].(*ast.CharacterDecl)
	if b, ok := d.Props[0].Value.(*ast.BoolLit); !ok || !b.Value {
		t.Fatalf("prop active incorrecta: %#v", d.Props[0].Value)
	}
	if fl, ok := d.Props[1].Value.(*ast.FloatLit); !ok || fl.Value != 1.5 {
		t.Fatalf("prop weight incorrecta: %#v", d.Props[1].Value)
	}

	e := f.Declarations[4].(*ast.CharacterDecl)
	if e.Props[0].Key != "name" || e.Props[1].Key != "flag" {
		t.Fatalf("props sin coma de e incorrectas: %+v", e.Props)
	}
	if b, ok := e.Props[1].Value.(*ast.BoolLit); !ok || b.Value {
		t.Fatalf("prop flag incorrecta: %#v", e.Props[1].Value)
	}
}

func TestVariableLiterales(t *testing.T) {
	src := `@variable a = 3
@variable b = 3.5
@variable c = "texto"
@variable d = true
@variable e = false
`
	f := parseOK(t, "vars.kat", src)
	if len(f.Declarations) != 5 {
		t.Fatalf("declaraciones: got %d, want 5", len(f.Declarations))
	}
	v0 := f.Declarations[0].(*ast.VariableDecl)
	if v, ok := v0.Value.(*ast.IntLit); !ok || v.Value != 3 {
		t.Fatalf("a: %#v", v0.Value)
	}
	v1 := f.Declarations[1].(*ast.VariableDecl)
	if v, ok := v1.Value.(*ast.FloatLit); !ok || v.Value != 3.5 {
		t.Fatalf("b: %#v", v1.Value)
	}
	v2 := f.Declarations[2].(*ast.VariableDecl)
	if v, ok := v2.Value.(*ast.StringLit); !ok || v.Value != "texto" {
		t.Fatalf("c: %#v", v2.Value)
	}
	v3 := f.Declarations[3].(*ast.VariableDecl)
	if v, ok := v3.Value.(*ast.BoolLit); !ok || !v.Value {
		t.Fatalf("d: %#v", v3.Value)
	}
	v4 := f.Declarations[4].(*ast.VariableDecl)
	if v, ok := v4.Value.(*ast.BoolLit); !ok || v.Value {
		t.Fatalf("e: %#v", v4.Value)
	}
}

func TestPrecedenciaYAsociatividad(t *testing.T) {
	cases := []struct {
		expr string
		want string
	}{
		{
			expr: "1 + 2 * 3 == 7 && !flag || a.b.c != 0",
			want: "((((1 + (2 * 3)) == 7) && (! flag)) || (a.b.c != 0))",
		},
		{expr: "a - b - c", want: "((a - b) - c)"},
		{expr: "!!flag", want: "(! (! flag))"},
		{expr: "-(1 + 2)", want: "(- (1 + 2))"},
		{expr: "-a * b", want: "((- a) * b)"},
		{expr: "a || b && c", want: "(a || (b && c))"},
	}
	for _, tc := range cases {
		expr := parseExpr(t, tc.expr)
		if got := exprString(expr); got != tc.want {
			t.Fatalf("%q:\n got: %s\nwant: %s", tc.expr, got, tc.want)
		}
	}

	// a.b.c debe ser asociativo a la izquierda: ((a.b).c)
	member, ok := parseExpr(t, "a.b.c").(*ast.MemberExpr)
	if !ok || member.Property != "c" {
		t.Fatalf("a.b.c: se esperaba MemberExpr con propiedad c")
	}
	inner, ok := member.Object.(*ast.MemberExpr)
	if !ok || inner.Property != "b" {
		t.Fatalf("a.b.c: objeto interno incorrecto: %#v", member.Object)
	}
	ident, ok := inner.Object.(*ast.IdentExpr)
	if !ok || ident.Name != "a" {
		t.Fatalf("a.b.c: base incorrecta: %#v", inner.Object)
	}
}

func TestControlDeFlujoCallYJump(t *testing.T) {
	src := `@scene s {
    Repeat While i < 3 {
        When flag {
            Choice {
                "A" When x == 1 {
                    Call f()
                }
                "B" {
                    Call g(1, 2, true,)
                }
            }
        }
    }
    Repeat Until done {
        Jump next
    }
    Call h()
    Call k("x", 3.5)
}
`
	f := parseOK(t, "flow.kat", src)
	scene := f.Declarations[0].(*ast.SceneDecl)
	if len(scene.Body) != 4 {
		t.Fatalf("stmts: got %d, want 4", len(scene.Body))
	}

	repeatWhile, ok := scene.Body[0].(*ast.RepeatStmt)
	if !ok {
		t.Fatalf("stmt 0: se esperaba RepeatStmt, got %T", scene.Body[0])
	}
	if repeatWhile.Kind != "While" {
		t.Fatalf("RepeatStmt.Kind=%q, want While", repeatWhile.Kind)
	}
	if exprString(repeatWhile.Condition) != "(i < 3)" {
		t.Fatalf("condición Repeat While: %s", exprString(repeatWhile.Condition))
	}
	if len(repeatWhile.Body) != 1 {
		t.Fatalf("cuerpo Repeat While: got %d, want 1", len(repeatWhile.Body))
	}

	when := repeatWhile.Body[0].(*ast.WhenStmt)
	if exprString(when.Condition) != "flag" || len(when.Body) != 1 {
		t.Fatalf("When anidado incorrecto: %+v", when)
	}
	choice, ok := when.Body[0].(*ast.ChoiceStmt)
	if !ok || len(choice.Options) != 2 {
		t.Fatalf("Choice anidado incorrecto: %#v", when.Body[0])
	}

	optA := choice.Options[0]
	if optA.Text != "A" || optA.Condition == nil || exprString(optA.Condition) != "(x == 1)" {
		t.Fatalf("opción A incorrecta: %+v", optA)
	}
	callA, ok := optA.Body[0].(*ast.CallStmt)
	if !ok || callA.FuncName != "f" || len(callA.Args) != 0 {
		t.Fatalf("Call f() incorrecto: %#v", optA.Body[0])
	}

	optB := choice.Options[1]
	if optB.Text != "B" || optB.Condition != nil {
		t.Fatalf("opción B incorrecta: %+v", optB)
	}
	callG, ok := optB.Body[0].(*ast.CallStmt)
	if !ok || callG.FuncName != "g" || len(callG.Args) != 3 {
		t.Fatalf("Call g(...) incorrecto: %#v", optB.Body[0])
	}
	if a0, ok := callG.Args[0].(*ast.IntLit); !ok || a0.Value != 1 {
		t.Fatalf("arg 0 de g: %#v", callG.Args[0])
	}
	if a1, ok := callG.Args[1].(*ast.IntLit); !ok || a1.Value != 2 {
		t.Fatalf("arg 1 de g: %#v", callG.Args[1])
	}
	if a2, ok := callG.Args[2].(*ast.BoolLit); !ok || !a2.Value {
		t.Fatalf("arg 2 de g: %#v", callG.Args[2])
	}

	repeatUntil, ok := scene.Body[1].(*ast.RepeatStmt)
	if !ok {
		t.Fatalf("stmt 1: se esperaba RepeatStmt, got %T", scene.Body[1])
	}
	if repeatUntil.Kind != "Until" || exprString(repeatUntil.Condition) != "done" {
		t.Fatalf("Repeat Until incorrecto: %+v", repeatUntil)
	}
	jump, ok := repeatUntil.Body[0].(*ast.JumpStmt)
	if !ok || jump.Target != "next" {
		t.Fatalf("Jump next incorrecto: %#v", repeatUntil.Body[0])
	}

	callH, ok := scene.Body[2].(*ast.CallStmt)
	if !ok || callH.FuncName != "h" || len(callH.Args) != 0 {
		t.Fatalf("Call h() incorrecto: %#v", scene.Body[2])
	}

	callK, ok := scene.Body[3].(*ast.CallStmt)
	if !ok || callK.FuncName != "k" || len(callK.Args) != 2 {
		t.Fatalf("Call k(...) incorrecto: %#v", scene.Body[3])
	}
	if s, ok := callK.Args[0].(*ast.StringLit); !ok || s.Value != "x" {
		t.Fatalf("arg 0 de k: %#v", callK.Args[0])
	}
	if fl, ok := callK.Args[1].(*ast.FloatLit); !ok || fl.Value != 3.5 {
		t.Fatalf("arg 1 de k: %#v", callK.Args[1])
	}
}

func TestErroresConCodigoLineaColumna(t *testing.T) {
	cases := []struct {
		name string
		src  string
		code string
		line int
		col  int
	}{
		{
			name: "falta llave cierre",
			src:  "@scene intro {\n    lucia: \"Hola.\"\n",
			code: diagnostic.CodeSyntax,
			line: 3,
			col:  1,
		},
		{
			name: "falta llave antes de directiva",
			src:  "@scene uno {\n    lucia: \"Hola.\"\n@scene dos {}\n",
			code: diagnostic.CodeSyntax,
			line: 3,
			col:  1,
		},
		{
			name: "Choice vacío",
			src:  "@scene s {\n    Choice {}\n}\n",
			code: diagnostic.CodeSyntax,
			line: 2,
			col:  13,
		},
		{
			name: "Repeat sin While ni Until",
			src:  "@scene s {\n    Repeat {\n        Jump a\n    }\n}\n",
			code: diagnostic.CodeSyntax,
			line: 2,
			col:  12,
		},
		{
			name: "Jump con string",
			src:  "@scene s {\n    Jump \"creditos\"\n}\n",
			code: diagnostic.CodeSyntax,
			line: 2,
			col:  10,
		},
		{
			name: "@asset con tipo inválido",
			src:  "@asset sound x \"a.ogg\"\n",
			code: diagnostic.CodeInvalidAssetType,
			line: 1,
			col:  8,
		},
		{
			name: "arreglo en argumentos",
			src:  "@scene s {\n    Call f([1, 2])\n}\n",
			code: diagnostic.CodeUnsupportedSyntax,
			line: 2,
			col:  12,
		},
		{
			name: "arreglo como literal de variable",
			src:  "@variable nums = [1, 2]\n",
			code: diagnostic.CodeUnsupportedSyntax,
			line: 1,
			col:  18,
		},
		{
			name: "indexación postfix",
			src:  "@scene s {\n    When jugador.inv[0] == 1 {\n        Jump fin\n    }\n}\n",
			code: diagnostic.CodeUnsupportedSyntax,
			line: 2,
			col:  21,
		},
		{
			name: "token ILLEGAL del lexer",
			src:  "@scene s {\n    #\n}\n",
			code: diagnostic.CodeLexical,
			line: 2,
			col:  5,
		},
		{
			name: "variable no literal",
			src:  "@variable x = foo\n",
			code: diagnostic.CodeSyntax,
			line: 1,
			col:  15,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, diags := Parse("err.kat", tc.src)
			if len(diags) == 0 {
				t.Fatalf("se esperaba al menos un diagnóstico")
			}
			found := false
			for _, d := range diags {
				if d.Code == tc.code && d.Line == tc.line && d.Column == tc.col {
					if d.Severity != "error" || d.File != "err.kat" {
						t.Fatalf("diagnóstico con metadatos incorrectos: %+v", d)
					}
					found = true
					if tc.code == diagnostic.CodeUnsupportedSyntax && !strings.Contains(d.Message, "MVP") {
						t.Fatalf("el mensaje debe mencionar el MVP v0.2: %q", d.Message)
					}
					break
				}
			}
			if !found {
				t.Fatalf("no se encontró diagnóstico code=%s line=%d col=%d en: %+v",
					tc.code, tc.line, tc.col, diags)
			}
			if tc.name == "falta llave antes de directiva" {
				f, _ := Parse("err.kat", tc.src)
				if len(f.Declarations) != 2 {
					t.Fatalf("debe recuperarse y parsear las 2 escenas, got %d decls", len(f.Declarations))
				}
			}
		})
	}
}

func TestEntradaBasuraNoEntraEnBucle(t *testing.T) {
	src := "@@ ## $$ %% ]] 123 true ???\n@scene ok {\n    lucia: \"Fin.\"\n}\n"
	f, diags := Parse("basura.kat", src)
	if len(diags) == 0 {
		t.Fatalf("se esperaban diagnósticos para la entrada basura")
	}
	if f == nil || len(f.Declarations) != 1 {
		t.Fatalf("el parser debe recuperarse y parsear @scene ok: %+v", f)
	}
	scene, ok := f.Declarations[0].(*ast.SceneDecl)
	if !ok || scene.Name != "ok" {
		t.Fatalf("escena recuperada incorrecta: %#v", f.Declarations[0])
	}
	if len(scene.Body) != 1 {
		t.Fatalf("cuerpo de ok: got %d, want 1", len(scene.Body))
	}
	if say, ok := scene.Body[0].(*ast.SayStmt); !ok || say.Text != "Fin." {
		t.Fatalf("SayStmt recuperado incorrecto: %#v", scene.Body[0])
	}
}

func TestParserNoHaceValidacionesSemanticas(t *testing.T) {
	src := `@asset image a "no/existe.png"
@scene uno {
    marta: "Hola"
    Jump dos
}
@scene dos {
    marta: "Fin"
}
`
	f := parseOK(t, "semantica.kat", src)
	if len(f.Declarations) != 3 {
		t.Fatalf("declaraciones: got %d, want 3", len(f.Declarations))
	}
}

func TestDiagnosticErrorString(t *testing.T) {
	d := diagnostic.NewError("a.kat", 2, 3, "E_SYNTAX", "mensaje")
	if d.Severity != "error" {
		t.Fatalf("Severity=%q", d.Severity)
	}
	if !strings.Contains(d.Error(), "a.kat:2:3") || !strings.Contains(d.Error(), "E_SYNTAX") {
		t.Fatalf("Error()=%q", d.Error())
	}
}
