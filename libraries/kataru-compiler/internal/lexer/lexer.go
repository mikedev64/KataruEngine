package lexer

import (
	"fmt"
	"strings"
)

const eof rune = 0

// Lexer recorre el código fuente y produce tokens con línea y columna 1-based.
type Lexer struct {
	input []rune
	file  string
	idx   int
	line  int
	col   int
}

// New crea un Lexer para el contenido y el nombre de archivo dados.
func New(input, file string) *Lexer {
	return &Lexer{
		input: []rune(input),
		file:  file,
		idx:   0,
		line:  1,
		col:   1,
	}
}

var keywords = map[string]TokenType{
	"When":   WHEN,
	"Repeat": REPEAT,
	"While":  WHILE,
	"Until":  UNTIL,
	"Choice": CHOICE,
	"Call":   CALL,
	"Jump":   JUMP,
	"true":   TRUE,
	"false":  FALSE,
}

var directives = map[string]TokenType{
	"asset":     ASSET,
	"variable":  VARIABLE,
	"character": CHARACTER,
	"scene":     SCENE,
}

func (l *Lexer) peek() rune {
	if l.idx >= len(l.input) {
		return eof
	}
	return l.input[l.idx]
}

func (l *Lexer) peekNext() rune {
	if l.idx+1 >= len(l.input) {
		return eof
	}
	return l.input[l.idx+1]
}

// advance consume el siguiente rune y actualiza línea/columna.
// \r\n cuenta como un solo salto de línea.
func (l *Lexer) advance() rune {
	if l.idx >= len(l.input) {
		return eof
	}
	ch := l.input[l.idx]
	l.idx++
	switch ch {
	case '\n':
		l.line++
		l.col = 1
	case '\r':
		if l.peek() != '\n' {
			l.line++
			l.col = 1
		}
	default:
		l.col++
	}
	return ch
}

func (l *Lexer) makeToken(t TokenType, literal string, line, col int) Token {
	return Token{
		Type:    t,
		Literal: literal,
		File:    l.file,
		Line:    line,
		Column:  col,
	}
}

func isLetter(ch rune) bool {
	return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_'
}

func isDigit(ch rune) bool {
	return ch >= '0' && ch <= '9'
}

// skipIgnored consume espacios y comentarios. Si encuentra un comentario de
// bloque sin cerrar devuelve un token ILLEGAL y ok=false.
func (l *Lexer) skipIgnored() (Token, bool) {
	for {
		switch l.peek() {
		case ' ', '\t', '\r', '\n':
			l.advance()
			continue
		case '/':
			if l.peekNext() == '/' {
				l.advance()
				l.advance()
				for l.peek() != eof && l.peek() != '\n' && l.peek() != '\r' {
					l.advance()
				}
				continue
			}
			if l.peekNext() == '*' {
				startLine, startCol := l.line, l.col
				l.advance()
				l.advance()
				closed := false
				for l.peek() != eof {
					if l.peek() == '*' && l.peekNext() == '/' {
						l.advance()
						l.advance()
						closed = true
						break
					}
					l.advance()
				}
				if !closed {
					return l.makeToken(ILLEGAL, "comentario de bloque sin cerrar: falta '*/'", startLine, startCol), false
				}
				continue
			}
			return Token{}, true
		default:
			return Token{}, true
		}
	}
}

// NextToken devuelve el siguiente token del código fuente.
func (l *Lexer) NextToken() Token {
	if bad, ok := l.skipIgnored(); !ok {
		return bad
	}

	ch := l.peek()
	line, col := l.line, l.col
	if ch == eof {
		return l.makeToken(EOF, "", line, col)
	}

	switch ch {
	case '@':
		return l.readDirective()
	case '"':
		return l.readString()
	case ':':
		l.advance()
		return l.makeToken(COLON, ":", line, col)
	case ',':
		l.advance()
		return l.makeToken(COMMA, ",", line, col)
	case '.':
		l.advance()
		return l.makeToken(DOT, ".", line, col)
	case '(':
		l.advance()
		return l.makeToken(LPAREN, "(", line, col)
	case ')':
		l.advance()
		return l.makeToken(RPAREN, ")", line, col)
	case '{':
		l.advance()
		return l.makeToken(LBRACE, "{", line, col)
	case '}':
		l.advance()
		return l.makeToken(RBRACE, "}", line, col)
	case '+':
		l.advance()
		return l.makeToken(PLUS, "+", line, col)
	case '-':
		l.advance()
		return l.makeToken(MINUS, "-", line, col)
	case '*':
		l.advance()
		return l.makeToken(STAR, "*", line, col)
	case '/':
		l.advance()
		return l.makeToken(SLASH, "/", line, col)
	case '%':
		l.advance()
		return l.makeToken(PERCENT, "%", line, col)
	case '=':
		l.advance()
		if l.peek() == '=' {
			l.advance()
			return l.makeToken(EQ, "==", line, col)
		}
		return l.makeToken(ASSIGN, "=", line, col)
	case '!':
		l.advance()
		if l.peek() == '=' {
			l.advance()
			return l.makeToken(NEQ, "!=", line, col)
		}
		return l.makeToken(BANG, "!", line, col)
	case '<':
		l.advance()
		if l.peek() == '=' {
			l.advance()
			return l.makeToken(LTE, "<=", line, col)
		}
		return l.makeToken(LT, "<", line, col)
	case '>':
		l.advance()
		if l.peek() == '=' {
			l.advance()
			return l.makeToken(GTE, ">=", line, col)
		}
		return l.makeToken(GT, ">", line, col)
	case '&':
		l.advance()
		if l.peek() == '&' {
			l.advance()
			return l.makeToken(AND, "&&", line, col)
		}
		return l.makeToken(ILLEGAL, "operador '&' no válido: use '&&'", line, col)
	case '|':
		l.advance()
		if l.peek() == '|' {
			l.advance()
			return l.makeToken(OR, "||", line, col)
		}
		return l.makeToken(ILLEGAL, "operador '|' no válido: use '||'", line, col)
	}

	if isLetter(ch) {
		return l.readIdentifier()
	}
	if isDigit(ch) {
		return l.readNumber()
	}

	l.advance()
	return l.makeToken(ILLEGAL, fmt.Sprintf("carácter no reconocido %q", string(ch)), line, col)
}

func (l *Lexer) readDirective() Token {
	line, col := l.line, l.col
	start := l.idx
	l.advance() // consume '@'

	nameStart := l.idx
	if !isLetter(l.peek()) {
		return l.makeToken(ILLEGAL, "directiva inválida: '@' sin nombre", line, col)
	}
	for isLetter(l.peek()) || isDigit(l.peek()) {
		l.advance()
	}
	name := string(l.input[nameStart:l.idx])
	raw := string(l.input[start:l.idx])

	if t, ok := directives[name]; ok {
		return l.makeToken(t, raw, line, col)
	}
	return l.makeToken(ILLEGAL, fmt.Sprintf("directiva desconocida %q", raw), line, col)
}

func (l *Lexer) readIdentifier() Token {
	line, col := l.line, l.col
	start := l.idx
	for isLetter(l.peek()) || isDigit(l.peek()) {
		l.advance()
	}
	lit := string(l.input[start:l.idx])
	if t, ok := keywords[lit]; ok {
		return l.makeToken(t, lit, line, col)
	}
	return l.makeToken(IDENT, lit, line, col)
}

func (l *Lexer) readNumber() Token {
	line, col := l.line, l.col
	start := l.idx
	for isDigit(l.peek()) {
		l.advance()
	}
	// Un punto solo forma FLOAT si hay dígitos antes y después.
	if l.peek() == '.' && isDigit(l.peekNext()) {
		l.advance()
		for isDigit(l.peek()) {
			l.advance()
		}
		return l.makeToken(FLOAT, string(l.input[start:l.idx]), line, col)
	}
	return l.makeToken(INT, string(l.input[start:l.idx]), line, col)
}

func (l *Lexer) readString() Token {
	line, col := l.line, l.col
	l.advance() // consume '"'

	var sb strings.Builder
	for {
		ch := l.peek()
		switch {
		case ch == eof:
			return l.makeToken(ILLEGAL, "cadena sin cerrar: falta '\"'", line, col)
		case ch == '\n' || ch == '\r':
			return l.makeToken(ILLEGAL, "cadena sin cerrar antes de fin de línea", line, col)
		case ch == '"':
			l.advance()
			return l.makeToken(STRING, sb.String(), line, col)
		case ch == '\\':
			l.advance()
			esc := l.peek()
			switch esc {
			case eof, '\n', '\r':
				return l.makeToken(ILLEGAL, "cadena sin cerrar: falta '\"'", line, col)
			case '"':
				sb.WriteRune('"')
				l.advance()
			case '\\':
				sb.WriteRune('\\')
				l.advance()
			case 'n':
				sb.WriteRune('\n')
				l.advance()
			case 'r':
				sb.WriteRune('\r')
				l.advance()
			case 't':
				sb.WriteRune('\t')
				l.advance()
			case '*', '_', '~':
				// Se conserva la barra invertida para el parser Markdown.
				sb.WriteRune('\\')
				sb.WriteRune(esc)
				l.advance()
			default:
				l.advance()
				return l.makeToken(ILLEGAL, fmt.Sprintf("escape no soportado %q en cadena", "\\"+string(esc)), line, col)
			}
		default:
			sb.WriteRune(ch)
			l.advance()
		}
	}
}
