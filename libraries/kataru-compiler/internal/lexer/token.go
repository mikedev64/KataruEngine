package lexer

// TokenType identifica la clase de un token del DSL Kataru v0.2.
type TokenType string

const (
	ILLEGAL TokenType = "ILLEGAL"
	EOF     TokenType = "EOF"

	// Directivas de nivel superior.
	ASSET     TokenType = "ASSET"
	VARIABLE  TokenType = "VARIABLE"
	CHARACTER TokenType = "CHARACTER"
	SCENE     TokenType = "SCENE"

	// Keywords sensibles a mayúsculas.
	WHEN   TokenType = "WHEN"
	REPEAT TokenType = "REPEAT"
	WHILE  TokenType = "WHILE"
	UNTIL  TokenType = "UNTIL"
	CHOICE TokenType = "CHOICE"
	CALL   TokenType = "CALL"
	JUMP   TokenType = "JUMP"
	TRUE   TokenType = "TRUE"
	FALSE  TokenType = "FALSE"

	// Literales.
	IDENT  TokenType = "IDENT"
	INT    TokenType = "INT"
	FLOAT  TokenType = "FLOAT"
	STRING TokenType = "STRING"

	// Símbolos y operadores.
	COLON   TokenType = "COLON"
	COMMA   TokenType = "COMMA"
	DOT     TokenType = "DOT"
	ASSIGN  TokenType = "ASSIGN"
	LPAREN  TokenType = "LPAREN"
	RPAREN  TokenType = "RPAREN"
	LBRACE  TokenType = "LBRACE"
	RBRACE  TokenType = "RBRACE"
	PLUS    TokenType = "PLUS"
	MINUS   TokenType = "MINUS"
	STAR    TokenType = "STAR"
	SLASH   TokenType = "SLASH"
	PERCENT TokenType = "PERCENT"
	BANG    TokenType = "BANG"
	EQ      TokenType = "EQ"
	NEQ     TokenType = "NEQ"
	LT      TokenType = "LT"
	LTE     TokenType = "LTE"
	GT      TokenType = "GT"
	GTE     TokenType = "GTE"
	AND     TokenType = "AND"
	OR      TokenType = "OR"
)

// Token es una unidad léxica con su ubicación en el archivo fuente.
// Line y Column son 1-based.
type Token struct {
	Type    TokenType
	Literal string
	File    string
	Line    int
	Column  int
}
