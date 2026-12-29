package lexer

import (
	"strings"
	"testing"
)

func lexAll(t *testing.T, src, file string) []Token {
	t.Helper()
	l := New(src, file)
	var toks []Token
	for i := 0; i < 100000; i++ {
		tok := l.NextToken()
		toks = append(toks, tok)
		if tok.Type == EOF {
			return toks
		}
	}
	t.Fatalf("el lexer no llegó a EOF")
	return nil
}

func assertToken(t *testing.T, got Token, wantType TokenType, wantLiteral string) {
	t.Helper()
	if got.Type != wantType {
		t.Fatalf("tipo: got %q, want %q (token %+v)", got.Type, wantType, got)
	}
	if got.Literal != wantLiteral {
		t.Fatalf("literal: got %q, want %q (token %+v)", got.Literal, wantLiteral, got)
	}
}

func findToken(t *testing.T, toks []Token, typ TokenType, lit string) Token {
	t.Helper()
	for _, tok := range toks {
		if tok.Type == typ && tok.Literal == lit {
			return tok
		}
	}
	t.Fatalf("no se encontró token %s %q", typ, lit)
	return Token{}
}

func TestDirectivasYFixtureIntro(t *testing.T) {
	src := `@asset image bg_estudio "assets/bg/estudio.webp"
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
	toks := lexAll(t, src, "src/scripts/intro.kat")

	for _, tok := range toks {
		if tok.Type == ILLEGAL {
			t.Fatalf("token ILLEGAL inesperado: %+v", tok)
		}
		if tok.File != "src/scripts/intro.kat" {
			t.Fatalf("File incorrecto: %+v", tok)
		}
	}

	asset := findToken(t, toks, ASSET, "@asset")
	if asset.Line != 1 || asset.Column != 1 {
		t.Fatalf("@asset en posición incorrecta: %+v", asset)
	}
	findToken(t, toks, VARIABLE, "@variable")
	findToken(t, toks, CHARACTER, "@character")
	scene := findToken(t, toks, SCENE, "@scene")
	if scene.Line != 7 || scene.Column != 1 {
		t.Fatalf("@scene en posición incorrecta: %+v", scene)
	}

	// image/video/audio quedan como IDENT para validación contextual.
	findToken(t, toks, IDENT, "image")
	findToken(t, toks, IDENT, "bg_estudio")
	findToken(t, toks, IDENT, "afinidad")
	findToken(t, toks, IDENT, "lucia")
	findToken(t, toks, IDENT, "color")
	findToken(t, toks, IDENT, "sumarPuntos")
	findToken(t, toks, IDENT, "creditos")

	// Keywords sensibles a mayúsculas.
	findToken(t, toks, WHEN, "When")
	when := findToken(t, toks, WHEN, "When")
	if when.Line != 9 || when.Column != 5 {
		t.Fatalf("When en posición incorrecta: %+v", when)
	}
	call := findToken(t, toks, CALL, "Call")
	if call.Line != 10 || call.Column != 9 {
		t.Fatalf("Call en posición incorrecta: %+v", call)
	}
	jump := findToken(t, toks, JUMP, "Jump")
	if jump.Line != 17 || jump.Column != 13 {
		t.Fatalf("Jump en posición incorrecta: %+v", jump)
	}
	findToken(t, toks, CHOICE, "Choice")
	findToken(t, toks, GTE, ">=")
	findToken(t, toks, INT, "10")
	findToken(t, toks, INT, "20")
	findToken(t, toks, INT, "5")
	findToken(t, toks, STRING, "assets/bg/estudio.webp")
	findToken(t, toks, STRING, "Lucía")
	findToken(t, toks, STRING, "#38bdf8")
	findToken(t, toks, STRING, "Hola, mundo.")
	findToken(t, toks, STRING, "Seguir")
	findToken(t, toks, STRING, "Salir")
	findToken(t, toks, STRING, "Vamos.")

	// Verificar la secuencia exacta de tipos del fixture.
	wantTypes := []TokenType{
		ASSET, IDENT, IDENT, STRING,
		VARIABLE, IDENT, ASSIGN, INT,
		CHARACTER, IDENT, STRING, LBRACE,
		IDENT, COLON, STRING,
		RBRACE,
		SCENE, IDENT, LBRACE,
		IDENT, COLON, STRING,
		WHEN, IDENT, GTE, INT, LBRACE,
		CALL, IDENT, LPAREN, INT, RPAREN,
		RBRACE,
		CHOICE, LBRACE,
		STRING, LBRACE,
		IDENT, COLON, STRING,
		RBRACE,
		STRING, WHEN, IDENT, GTE, INT, LBRACE,
		JUMP, IDENT,
		RBRACE,
		RBRACE,
		RBRACE,
		EOF,
	}
	if len(toks) != len(wantTypes) {
		t.Fatalf("cantidad de tokens: got %d, want %d", len(toks), len(wantTypes))
	}
	for i, want := range wantTypes {
		if toks[i].Type != want {
			t.Fatalf("token %d: got %s (%q), want %s", i, toks[i].Type, toks[i].Literal, want)
		}
	}
}

func TestKeywordsSensiblesAMayusculas(t *testing.T) {
	src := `When Repeat While Until Choice Call Jump true false when repeat while until choice call jump True False image video audio`
	toks := lexAll(t, src, "keys.kat")
	want := []TokenType{
		WHEN, REPEAT, WHILE, UNTIL, CHOICE, CALL, JUMP, TRUE, FALSE,
		IDENT, IDENT, IDENT, IDENT, IDENT, IDENT, IDENT, IDENT, IDENT,
		IDENT, IDENT, IDENT, EOF,
	}
	if len(toks) != len(want) {
		t.Fatalf("cantidad de tokens: got %d, want %d (%+v)", len(toks), len(want), toks)
	}
	for i, w := range want {
		if toks[i].Type != w {
			t.Fatalf("token %d (%q): got %s, want %s", i, toks[i].Literal, toks[i].Type, w)
		}
	}
}

func TestOperadoresSimplesYDobles(t *testing.T) {
	src := `= == ! != < <= > >= && || & | : , . ( ) { } + - * / %`
	toks := lexAll(t, src, "ops.kat")
	want := []TokenType{
		ASSIGN, EQ, BANG, NEQ, LT, LTE, GT, GTE, AND, OR,
		ILLEGAL, ILLEGAL,
		COLON, COMMA, DOT, LPAREN, RPAREN, LBRACE, RBRACE,
		PLUS, MINUS, STAR, SLASH, PERCENT,
		EOF,
	}
	if len(toks) != len(want) {
		t.Fatalf("cantidad de tokens: got %d, want %d (%+v)", len(toks), len(want), toks)
	}
	for i, w := range want {
		if toks[i].Type != w {
			t.Fatalf("token %d (%q): got %s, want %s", i, toks[i].Literal, toks[i].Type, w)
		}
	}
	if !strings.Contains(toks[10].Literal, "&&") {
		t.Fatalf("el ILLEGAL de '&' debe ser claro: %q", toks[10].Literal)
	}
	if !strings.Contains(toks[11].Literal, "||") {
		t.Fatalf("el ILLEGAL de '|' debe ser claro: %q", toks[11].Literal)
	}
}

func TestDirectivasDesconocidas(t *testing.T) {
	toks := lexAll(t, "@algo @ { }", "d.kat")
	if toks[0].Type != ILLEGAL || !strings.Contains(toks[0].Literal, "@algo") {
		t.Fatalf("directiva desconocida: %+v", toks[0])
	}
	if toks[0].Column != 1 || toks[0].Line != 1 {
		t.Fatalf("posición de directiva desconocida: %+v", toks[0])
	}
	if toks[1].Type != ILLEGAL || !strings.Contains(toks[1].Literal, "@") {
		t.Fatalf("'@' suelto debe ser ILLEGAL: %+v", toks[1])
	}
	// '}' no debe consumirse dentro de la directiva inválida.
	if toks[2].Type != LBRACE || toks[3].Type != RBRACE {
		t.Fatalf("tokens posteriores incorrectos: %+v", toks)
	}
}

func TestComentariosLineaBloqueYPosiciones(t *testing.T) {
	src := "@scene a {\n" +
		"// comentario de línea\n" +
		"  /* comentario\n" +
		"multilínea */\n" +
		"  lucia: \"Hola\"\n" +
		"}\n"
	toks := lexAll(t, src, "c.kat")
	for _, tok := range toks {
		if tok.Type == ILLEGAL {
			t.Fatalf("token ILLEGAL inesperado: %+v", tok)
		}
	}
	lucia := findToken(t, toks, IDENT, "lucia")
	if lucia.Line != 5 || lucia.Column != 3 {
		t.Fatalf("lucia posición: got %d:%d, want 5:3", lucia.Line, lucia.Column)
	}
	colon := findToken(t, toks, COLON, ":")
	if colon.Line != 5 || colon.Column != 8 {
		t.Fatalf("':' posición: got %d:%d, want 5:8", colon.Line, colon.Column)
	}
	str := findToken(t, toks, STRING, "Hola")
	if str.Line != 5 || str.Column != 10 {
		t.Fatalf("string posición: got %d:%d, want 5:10", str.Line, str.Column)
	}
	rbrace := findToken(t, toks, RBRACE, "}")
	if rbrace.Line != 6 || rbrace.Column != 1 {
		t.Fatalf("'}': got %d:%d, want 6:1", rbrace.Line, rbrace.Column)
	}
}

func TestComentarioBloqueSinCerrar(t *testing.T) {
	toks := lexAll(t, "@scene a {}\n/* no cierra\n@scene b {}", "badcomment.kat")
	// @scene a {} debe lexearse bien; luego viene el ILLEGAL del comentario.
	illegal := findIllegal(t, toks)
	if !strings.Contains(illegal.Literal, "*/") && !strings.Contains(illegal.Literal, "sin cerrar") {
		t.Fatalf("mensaje poco claro: %q", illegal.Literal)
	}
	if illegal.Line != 2 || illegal.Column != 1 {
		t.Fatalf("posición del comentario sin cerrar: got %d:%d, want 2:1", illegal.Line, illegal.Column)
	}
	// Nada después del comentario sin cerrar debe tratarse como tokens válidos.
	for _, tok := range toks {
		if tok.Line > 2 && tok.Type != EOF {
			t.Fatalf("token después de comentario sin cerrar: %+v", tok)
		}
	}
}

func findIllegal(t *testing.T, toks []Token) Token {
	t.Helper()
	for _, tok := range toks {
		if tok.Type == ILLEGAL {
			return tok
		}
	}
	t.Fatalf("no se encontró token ILLEGAL")
	return Token{}
}

func TestCRLFLineaYColumna(t *testing.T) {
	src := "@scene intro {\r\n    lucia: \"Hola\"\r\n}\r\n"
	toks := lexAll(t, src, "crlf.kat")
	lucia := findToken(t, toks, IDENT, "lucia")
	if lucia.Line != 2 || lucia.Column != 5 {
		t.Fatalf("lucia con CRLF: got %d:%d, want 2:5", lucia.Line, lucia.Column)
	}
	str := findToken(t, toks, STRING, "Hola")
	if str.Line != 2 || str.Column != 12 {
		t.Fatalf("string con CRLF: got %d:%d, want 2:12", str.Line, str.Column)
	}
	rbrace := findToken(t, toks, RBRACE, "}")
	if rbrace.Line != 3 || rbrace.Column != 1 {
		t.Fatalf("'}': got %d:%d, want 3:1", rbrace.Line, rbrace.Column)
	}
}

func TestEscapesEnString(t *testing.T) {
	src := `"a\"b\\c\nd\re\tf\*g\_h\~i ${afinidad}"`
	toks := lexAll(t, src, "s.kat")
	if len(toks) != 2 {
		t.Fatalf("tokens: %+v", toks)
	}
	want := "a\"b\\c\nd\re\tf\\*g\\_h\\~i ${afinidad}"
	assertToken(t, toks[0], STRING, want)
	assertToken(t, toks[1], EOF, "")
}

func TestStringSinCerrarYErrores(t *testing.T) {
	cases := []struct {
		name string
		src  string
		msg  string
	}{
		{"eof", `"hola`, "cerrar"},
		{"nueva línea", "\"hola\nmundo\"", "cerrar"},
		{"escape no soportado", `"a\qb"`, "escape"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			toks := lexAll(t, tc.src, "err.kat")
			illegal := findIllegal(t, toks)
			if !strings.Contains(illegal.Literal, tc.msg) {
				t.Fatalf("literal %q no contiene %q", illegal.Literal, tc.msg)
			}
			if illegal.Line != 1 || illegal.Column != 1 {
				t.Fatalf("posición: got %d:%d, want 1:1", illegal.Line, illegal.Column)
			}
		})
	}
}

func TestFloatVsDotPropiedad(t *testing.T) {
	toks := lexAll(t, "3.14 10.foo 10.", "num.kat")
	if len(toks) != 7 {
		t.Fatalf("tokens: %+v", toks)
	}
	assertToken(t, toks[0], FLOAT, "3.14")
	assertToken(t, toks[1], INT, "10")
	assertToken(t, toks[2], DOT, ".")
	assertToken(t, toks[3], IDENT, "foo")
	assertToken(t, toks[4], INT, "10")
	assertToken(t, toks[5], DOT, ".")
	assertToken(t, toks[6], EOF, "")
}

func TestNumerosYStringsBasicos(t *testing.T) {
	toks := lexAll(t, `123 0.5 "texto con ${var} y espacios"`, "basic.kat")
	assertToken(t, toks[0], INT, "123")
	assertToken(t, toks[1], FLOAT, "0.5")
	assertToken(t, toks[2], STRING, "texto con ${var} y espacios")
	assertToken(t, toks[3], EOF, "")
}
