package parser

import (
	"fmt"
	"strconv"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/diagnostic"
	"kataru-compiler/internal/lexer"
)

const (
	unsupportedArraysMsg = "los arreglos y la indexación ('[]') están fuera del MVP v0.2"
	bracketOpenLiteral   = `carácter no reconocido "["`
	bracketCloseLiteral  = `carácter no reconocido "]"`
)

// Parser analiza la secuencia de tokens del lexer y construye el AST.
type Parser struct {
	file        string
	lx          *lexer.Lexer
	cur         lexer.Token
	peek        lexer.Token
	diagnostics []diagnostic.Diagnostic
}

// Parse analiza el código fuente y devuelve el AST junto con los diagnósticos.
// Nunca entra en pánico ni en bucles infinitos por errores de sintaxis.
func Parse(file, input string) (*ast.File, []diagnostic.Diagnostic) {
	p := &Parser{
		file:        file,
		lx:          lexer.New(input, file),
		diagnostics: make([]diagnostic.Diagnostic, 0),
	}
	p.cur = p.lx.NextToken()
	p.peek = p.lx.NextToken()

	root := &ast.File{
		Position: ast.Position{File: file, Line: 1, Column: 1},
		Path:     file,
	}

	for p.cur.Type != lexer.EOF {
		var decl ast.Decl
		switch p.cur.Type {
		case lexer.ASSET:
			decl = p.parseAsset()
		case lexer.VARIABLE:
			decl = p.parseVariable()
		case lexer.CHARACTER:
			decl = p.parseCharacter()
		case lexer.SCENE:
			decl = p.parseScene()
		case lexer.ILLEGAL:
			p.handleIllegalToken()
			continue
		default:
			p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
				"se esperaba una directiva (@asset, @variable, @character o @scene) y se encontró %q",
				p.cur.Literal))
			p.syncToDirective()
			continue
		}
		if decl != nil {
			root.Declarations = append(root.Declarations, decl)
		}
	}

	return root, p.diagnostics
}

func (p *Parser) advance() {
	p.cur = p.peek
	p.peek = p.lx.NextToken()
}

func (p *Parser) errorAt(tok lexer.Token, code, msg string) {
	file := tok.File
	if file == "" {
		file = p.file
	}
	p.diagnostics = append(p.diagnostics, diagnostic.NewError(file, tok.Line, tok.Column, code, msg))
}

func posOf(tok lexer.Token) ast.Position {
	return ast.Position{File: tok.File, Line: tok.Line, Column: tok.Column}
}

func isDirective(t lexer.TokenType) bool {
	switch t {
	case lexer.ASSET, lexer.VARIABLE, lexer.CHARACTER, lexer.SCENE:
		return true
	}
	return false
}

func isStmtStart(t lexer.TokenType) bool {
	switch t {
	case lexer.IDENT, lexer.WHEN, lexer.REPEAT, lexer.CHOICE, lexer.CALL, lexer.JUMP:
		return true
	}
	return false
}

func isBlockBoundary(t lexer.TokenType) bool {
	return t == lexer.EOF || t == lexer.RBRACE || isDirective(t)
}

func isExprStopToken(t lexer.TokenType) bool {
	if isDirective(t) {
		return true
	}
	switch t {
	case lexer.EOF, lexer.RBRACE, lexer.RPAREN, lexer.COMMA, lexer.LBRACE, lexer.COLON, lexer.ASSIGN:
		return true
	}
	return false
}

func isOpenBracket(tok lexer.Token) bool {
	return tok.Type == lexer.ILLEGAL && tok.Literal == bracketOpenLiteral
}

func isCloseBracket(tok lexer.Token) bool {
	return tok.Type == lexer.ILLEGAL && tok.Literal == bracketCloseLiteral
}

// handleIllegalToken convierte un token ILLEGAL del lexer en diagnóstico y lo
// consume. '[' se reporta como sintaxis no soportada del MVP.
func (p *Parser) handleIllegalToken() {
	if p.cur.Type != lexer.ILLEGAL {
		return
	}
	if isOpenBracket(p.cur) {
		p.errorAt(p.cur, diagnostic.CodeUnsupportedSyntax, unsupportedArraysMsg)
		p.skipUnsupportedArray()
		return
	}
	p.errorAt(p.cur, diagnostic.CodeLexical, p.cur.Literal)
	p.advance()
}

// skipUnsupportedArray consume desde '[' hasta su ']' (si existe) para evitar
// errores en cascada. Se detiene en límites de bloque para no tragar el resto.
func (p *Parser) skipUnsupportedArray() {
	p.advance() // consume '['
	depth := 1
	for p.cur.Type != lexer.EOF && depth > 0 {
		if p.cur.Type == lexer.RBRACE || p.cur.Type == lexer.RPAREN || isDirective(p.cur.Type) {
			return
		}
		if isOpenBracket(p.cur) {
			depth++
		} else if isCloseBracket(p.cur) {
			depth--
		}
		p.advance()
	}
}

func (p *Parser) syncToDirective() {
	for p.cur.Type != lexer.EOF && !isDirective(p.cur.Type) {
		p.advance()
	}
}

func (p *Parser) syncStatement() {
	for p.cur.Type != lexer.EOF && !isStmtStart(p.cur.Type) && !isBlockBoundary(p.cur.Type) {
		p.advance()
	}
}

func (p *Parser) syncCallArgs() {
	for p.cur.Type != lexer.EOF && p.cur.Type != lexer.RBRACE && !isDirective(p.cur.Type) &&
		p.cur.Type != lexer.COMMA && p.cur.Type != lexer.RPAREN {
		p.advance()
	}
}

func (p *Parser) syncChoiceOption() {
	for p.cur.Type != lexer.EOF && p.cur.Type != lexer.RBRACE &&
		!isDirective(p.cur.Type) && p.cur.Type != lexer.STRING {
		p.advance()
	}
}

func (p *Parser) skipCharacterPropError() {
	for p.cur.Type != lexer.COMMA && p.cur.Type != lexer.RBRACE &&
		p.cur.Type != lexer.EOF && !isDirective(p.cur.Type) {
		p.advance()
	}
}

func (p *Parser) parseAsset() ast.Decl {
	start := p.cur
	p.advance()

	decl := &ast.AssetDecl{Position: posOf(start)}

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.IDENT {
		p.errorAt(p.cur, diagnostic.CodeInvalidAssetType, fmt.Sprintf(
			"tipo de asset inválido %q: se esperaba 'image', 'video' o 'audio'", p.cur.Literal))
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}

	decl.AssetType = p.cur.Literal
	switch decl.AssetType {
	case "image", "video", "audio":
	default:
		p.errorAt(p.cur, diagnostic.CodeInvalidAssetType, fmt.Sprintf(
			"tipo de asset inválido %q: se esperaba 'image', 'video' o 'audio'", decl.AssetType))
	}
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.IDENT {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba identificador de asset después del tipo")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	decl.Name = p.cur.Literal
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.STRING {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba la ruta del asset como STRING entre comillas")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	decl.Path = p.cur.Literal
	p.advance()
	return decl
}

func (p *Parser) parseVariable() ast.Decl {
	start := p.cur
	p.advance()

	decl := &ast.VariableDecl{Position: posOf(start)}

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.IDENT {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba identificador de variable")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	decl.Name = p.cur.Literal
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.ASSIGN {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '=' después del identificador de variable")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	p.advance()

	decl.Value = p.parseLiteralValue()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
	}
	if p.cur.Type != lexer.EOF && !isDirective(p.cur.Type) {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "fin de declaración @variable inesperado: solo se admiten literales")
		p.syncToDirective()
	}
	return decl
}

func (p *Parser) parseCharacter() ast.Decl {
	start := p.cur
	p.advance()

	decl := &ast.CharacterDecl{Position: posOf(start)}

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.IDENT {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba identificador de personaje")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	decl.Name = p.cur.Literal
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.STRING {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba el nombre visible del personaje como STRING")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	decl.DisplayName = p.cur.Literal
	p.advance()

	// El bloque de propiedades es opcional.
	if p.cur.Type != lexer.LBRACE {
		return decl
	}
	p.advance()

	for p.cur.Type != lexer.RBRACE {
		if p.cur.Type == lexer.EOF {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '}' para cerrar @character")
			return decl
		}
		if isDirective(p.cur.Type) {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '}' para cerrar @character antes de la siguiente directiva")
			return decl
		}
		if p.cur.Type == lexer.ILLEGAL {
			p.handleIllegalToken()
			continue
		}
		// Las comas son opcionales, incluso la final.
		if p.cur.Type == lexer.COMMA {
			p.advance()
			continue
		}
		if p.cur.Type != lexer.IDENT {
			p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
				"se esperaba clave de propiedad (IDENT) en @character y se encontró %q", p.cur.Literal))
			p.skipCharacterPropError()
			continue
		}

		keyTok := p.cur
		p.advance()

		if p.cur.Type == lexer.ILLEGAL {
			p.handleIllegalToken()
			continue
		}
		if p.cur.Type != lexer.COLON {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba ':' después de la clave de propiedad")
			p.skipCharacterPropError()
			continue
		}
		p.advance() // consume ':'

		value := p.parseLiteralValue()
		decl.Props = append(decl.Props, ast.Property{
			Position: posOf(keyTok),
			Key:      keyTok.Literal,
			Value:    value,
		})

		if p.cur.Type == lexer.COMMA {
			p.advance()
		}
	}
	p.advance() // consume '}'
	return decl
}

func (p *Parser) parseScene() ast.Decl {
	start := p.cur
	p.advance()

	decl := &ast.SceneDecl{Position: posOf(start)}

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.IDENT {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba identificador de escena")
		if !isBlockBoundary(p.cur.Type) {
			p.syncToDirective()
		}
		return decl
	}
	decl.Name = p.cur.Literal
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return decl
	}
	if p.cur.Type != lexer.LBRACE {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '{' para abrir el cuerpo de @scene")
		return decl
	}
	p.advance()

	decl.Body = p.parseStmtList()
	return decl
}

func (p *Parser) parseRequiredBlock() ([]ast.Stmt, bool) {
	if p.cur.Type != lexer.LBRACE {
		if p.cur.Type == lexer.ILLEGAL {
			p.handleIllegalToken()
			return nil, false
		}
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba '{' para abrir el bloque y se encontró %q", p.cur.Literal))
		return nil, false
	}
	p.advance()
	return p.parseStmtList(), true
}

func (p *Parser) parseStmtList() []ast.Stmt {
	stmts := make([]ast.Stmt, 0)
	for {
		switch p.cur.Type {
		case lexer.RBRACE:
			p.advance()
			return stmts
		case lexer.EOF:
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '}' antes de fin de archivo")
			return stmts
		case lexer.ILLEGAL:
			p.handleIllegalToken()
			continue
		}
		if isDirective(p.cur.Type) {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '}' antes de la siguiente directiva")
			return stmts
		}
		stmt := p.parseStmt()
		if stmt != nil {
			stmts = append(stmts, stmt)
		}
	}
}

func (p *Parser) parseStmt() ast.Stmt {
	switch p.cur.Type {
	case lexer.IDENT:
		return p.parseSay()
	case lexer.WHEN:
		return p.parseWhen()
	case lexer.REPEAT:
		return p.parseRepeat()
	case lexer.CHOICE:
		return p.parseChoice()
	case lexer.CALL:
		return p.parseCall()
	case lexer.JUMP:
		return p.parseJump()
	case lexer.ILLEGAL:
		p.handleIllegalToken()
		return nil
	default:
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba una instrucción y se encontró %q", p.cur.Literal))
		p.syncStatement()
		return nil
	}
}

func (p *Parser) parseSay() ast.Stmt {
	charTok := p.cur
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		p.syncStatement()
		return nil
	}
	if p.cur.Type != lexer.COLON {
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba ':' después del personaje %q", charTok.Literal))
		p.syncStatement()
		return nil
	}
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		p.syncStatement()
		return nil
	}
	if p.cur.Type != lexer.STRING {
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba texto de diálogo (STRING) después de %q y ':'", charTok.Literal))
		if !isStmtStart(p.cur.Type) && !isBlockBoundary(p.cur.Type) {
			p.syncStatement()
		}
		return nil
	}
	textTok := p.cur
	p.advance()

	return &ast.SayStmt{
		Position:  posOf(charTok),
		Character: charTok.Literal,
		Text:      textTok.Literal,
	}
}

func (p *Parser) parseWhen() ast.Stmt {
	start := p.cur
	p.advance()

	cond := p.parseExpr()
	body, _ := p.parseRequiredBlock()

	return &ast.WhenStmt{
		Position:  posOf(start),
		Condition: cond,
		Body:      body,
	}
}

func (p *Parser) parseRepeat() ast.Stmt {
	start := p.cur
	p.advance()

	if p.cur.Type != lexer.WHILE && p.cur.Type != lexer.UNTIL {
		if p.cur.Type == lexer.ILLEGAL {
			p.handleIllegalToken()
			return nil
		}
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba 'While' o 'Until' después de 'Repeat'")
		if p.cur.Type == lexer.LBRACE {
			// Consumir el bloque para no desincronizar el resto de la escena.
			p.advance()
			_ = p.parseStmtList()
		} else {
			p.syncStatement()
		}
		return nil
	}
	kind := p.cur.Literal
	p.advance()

	cond := p.parseExpr()
	body, _ := p.parseRequiredBlock()

	return &ast.RepeatStmt{
		Position:  posOf(start),
		Kind:      kind,
		Condition: cond,
		Body:      body,
	}
}

func (p *Parser) parseChoice() ast.Stmt {
	start := p.cur
	p.advance()

	stmt := &ast.ChoiceStmt{Position: posOf(start)}

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return nil
	}
	if p.cur.Type != lexer.LBRACE {
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba '{' para abrir las opciones de Choice y se encontró %q", p.cur.Literal))
		return stmt
	}
	p.advance()

	for {
		if p.cur.Type == lexer.RBRACE {
			if len(stmt.Options) == 0 {
				p.errorAt(p.cur, diagnostic.CodeSyntax, "Choice exige al menos una opción")
			}
			p.advance()
			return stmt
		}
		if p.cur.Type == lexer.EOF {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '}' para cerrar Choice")
			return stmt
		}
		if isDirective(p.cur.Type) {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '}' para cerrar Choice antes de la siguiente directiva")
			return stmt
		}
		if p.cur.Type == lexer.ILLEGAL {
			p.handleIllegalToken()
			continue
		}
		if p.cur.Type != lexer.STRING {
			p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
				"se esperaba texto de opción (STRING) en Choice y se encontró %q", p.cur.Literal))
			p.syncChoiceOption()
			continue
		}

		optTok := p.cur
		p.advance()

		opt := ast.ChoiceOption{
			Position: posOf(optTok),
			Text:     optTok.Literal,
		}
		if p.cur.Type == lexer.WHEN {
			p.advance()
			opt.Condition = p.parseExpr()
		}
		opt.Body, _ = p.parseRequiredBlock()
		stmt.Options = append(stmt.Options, opt)
	}
}

func (p *Parser) parseCall() ast.Stmt {
	start := p.cur
	p.advance()

	stmt := &ast.CallStmt{Position: posOf(start)}

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return nil
	}
	if p.cur.Type != lexer.IDENT {
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba identificador de función después de Call y se encontró %q", p.cur.Literal))
		p.syncStatement()
		return nil
	}
	stmt.FuncName = p.cur.Literal
	p.advance()

	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		p.syncStatement()
		return nil
	}
	if p.cur.Type != lexer.LPAREN {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba '(' después del nombre de función en Call")
		p.syncStatement()
		return nil
	}
	p.advance()

	stmt.Args = make([]ast.Expr, 0)
	for {
		if p.cur.Type == lexer.RPAREN {
			p.advance()
			return stmt
		}
		if p.cur.Type == lexer.EOF {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba ')' para cerrar la llamada Call")
			return stmt
		}
		if p.cur.Type == lexer.RBRACE || isDirective(p.cur.Type) {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba ')' para cerrar la llamada Call")
			return stmt
		}
		if p.cur.Type == lexer.COMMA {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "argumento vacío en la llamada Call")
			p.advance()
			continue
		}

		arg := p.parseExpr()
		if arg != nil {
			stmt.Args = append(stmt.Args, arg)
		}

		if p.cur.Type == lexer.COMMA {
			p.advance()
			continue
		}
		if p.cur.Type == lexer.RPAREN {
			p.advance()
			return stmt
		}
		if p.cur.Type == lexer.EOF || p.cur.Type == lexer.RBRACE || isDirective(p.cur.Type) {
			p.errorAt(p.cur, diagnostic.CodeSyntax, "se esperaba ')' para cerrar la llamada Call")
			return stmt
		}
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba ',' o ')' en los argumentos de Call y se encontró %q", p.cur.Literal))
		p.syncCallArgs()
		if p.cur.Type == lexer.COMMA {
			p.advance()
			continue
		}
		if p.cur.Type == lexer.RPAREN {
			p.advance()
			return stmt
		}
		return stmt
	}
}

func (p *Parser) parseJump() ast.Stmt {
	start := p.cur
	p.advance()

	if p.cur.Type == lexer.IDENT {
		target := p.cur.Literal
		p.advance()
		return &ast.JumpStmt{Position: posOf(start), Target: target}
	}
	if p.cur.Type == lexer.STRING {
		p.errorAt(p.cur, diagnostic.CodeSyntax, "Jump exige un identificador de escena sin comillas")
		p.advance()
		return nil
	}
	if p.cur.Type == lexer.ILLEGAL {
		p.handleIllegalToken()
		return nil
	}
	p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
		"se esperaba identificador de escena después de Jump y se encontró %q", p.cur.Literal))
	p.syncStatement()
	return nil
}

func (p *Parser) parseLiteralValue() ast.Literal {
	tok := p.cur
	switch tok.Type {
	case lexer.INT:
		p.advance()
		v, err := strconv.ParseInt(tok.Literal, 10, 64)
		if err != nil {
			p.errorAt(tok, diagnostic.CodeSyntax, fmt.Sprintf("literal INT inválido %q", tok.Literal))
			return nil
		}
		return &ast.IntLit{Position: posOf(tok), Value: v}
	case lexer.FLOAT:
		p.advance()
		v, err := strconv.ParseFloat(tok.Literal, 64)
		if err != nil {
			p.errorAt(tok, diagnostic.CodeSyntax, fmt.Sprintf("literal FLOAT inválido %q", tok.Literal))
			return nil
		}
		return &ast.FloatLit{Position: posOf(tok), Value: v}
	case lexer.STRING:
		p.advance()
		return &ast.StringLit{Position: posOf(tok), Value: tok.Literal}
	case lexer.TRUE:
		p.advance()
		return &ast.BoolLit{Position: posOf(tok), Value: true}
	case lexer.FALSE:
		p.advance()
		return &ast.BoolLit{Position: posOf(tok), Value: false}
	case lexer.ILLEGAL:
		p.handleIllegalToken()
		return nil
	default:
		p.errorAt(tok, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba un literal (INT, FLOAT, STRING o BOOL) y se encontró %q", tok.Literal))
		if !isExprStopToken(tok.Type) {
			p.advance()
		}
		return nil
	}
}

func (p *Parser) parseExpr() ast.Expr {
	return p.parseOr()
}

func (p *Parser) parseOr() ast.Expr {
	left := p.parseAnd()
	for p.cur.Type == lexer.OR {
		opTok := p.cur
		p.advance()
		right := p.parseAnd()
		left = newBinary(opTok, left, right)
	}
	return left
}

func (p *Parser) parseAnd() ast.Expr {
	left := p.parseEquality()
	for p.cur.Type == lexer.AND {
		opTok := p.cur
		p.advance()
		right := p.parseEquality()
		left = newBinary(opTok, left, right)
	}
	return left
}

func (p *Parser) parseEquality() ast.Expr {
	left := p.parseComparison()
	for p.cur.Type == lexer.EQ || p.cur.Type == lexer.NEQ {
		opTok := p.cur
		p.advance()
		right := p.parseComparison()
		left = newBinary(opTok, left, right)
	}
	return left
}

func (p *Parser) parseComparison() ast.Expr {
	left := p.parseAdditive()
	for p.cur.Type == lexer.LT || p.cur.Type == lexer.LTE ||
		p.cur.Type == lexer.GT || p.cur.Type == lexer.GTE {
		opTok := p.cur
		p.advance()
		right := p.parseAdditive()
		left = newBinary(opTok, left, right)
	}
	return left
}

func (p *Parser) parseAdditive() ast.Expr {
	left := p.parseMultiplicative()
	for p.cur.Type == lexer.PLUS || p.cur.Type == lexer.MINUS {
		opTok := p.cur
		p.advance()
		right := p.parseMultiplicative()
		left = newBinary(opTok, left, right)
	}
	return left
}

func (p *Parser) parseMultiplicative() ast.Expr {
	left := p.parseUnary()
	for p.cur.Type == lexer.STAR || p.cur.Type == lexer.SLASH || p.cur.Type == lexer.PERCENT {
		opTok := p.cur
		p.advance()
		right := p.parseUnary()
		left = newBinary(opTok, left, right)
	}
	return left
}

func (p *Parser) parseUnary() ast.Expr {
	if p.cur.Type == lexer.BANG || p.cur.Type == lexer.MINUS {
		opTok := p.cur
		p.advance()
		right := p.parseUnary()
		return &ast.UnaryExpr{
			Position: posOf(opTok),
			Op:       opTok.Literal,
			Right:    right,
		}
	}
	return p.parsePostfix()
}

func (p *Parser) parsePostfix() ast.Expr {
	expr := p.parsePrimary()
	for {
		if p.cur.Type == lexer.DOT {
			dotTok := p.cur
			p.advance()
			if p.cur.Type == lexer.ILLEGAL {
				p.handleIllegalToken()
				return expr
			}
			if p.cur.Type != lexer.IDENT {
				p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
					"se esperaba identificador de propiedad después de '.' y se encontró %q", p.cur.Literal))
				return expr
			}
			propTok := p.cur
			p.advance()
			pos := posOf(dotTok)
			if expr != nil {
				pos = expr.Pos()
			}
			expr = &ast.MemberExpr{
				Position: pos,
				Object:   expr,
				Property: propTok.Literal,
			}
			continue
		}
		if isOpenBracket(p.cur) {
			p.errorAt(p.cur, diagnostic.CodeUnsupportedSyntax, unsupportedArraysMsg)
			p.skipUnsupportedArray()
			continue
		}
		break
	}
	return expr
}

func (p *Parser) parsePrimary() ast.Expr {
	tok := p.cur
	switch tok.Type {
	case lexer.INT:
		p.advance()
		v, err := strconv.ParseInt(tok.Literal, 10, 64)
		if err != nil {
			p.errorAt(tok, diagnostic.CodeSyntax, fmt.Sprintf("literal INT inválido %q", tok.Literal))
			return nil
		}
		return &ast.IntLit{Position: posOf(tok), Value: v}
	case lexer.FLOAT:
		p.advance()
		v, err := strconv.ParseFloat(tok.Literal, 64)
		if err != nil {
			p.errorAt(tok, diagnostic.CodeSyntax, fmt.Sprintf("literal FLOAT inválido %q", tok.Literal))
			return nil
		}
		return &ast.FloatLit{Position: posOf(tok), Value: v}
	case lexer.STRING:
		p.advance()
		return &ast.StringLit{Position: posOf(tok), Value: tok.Literal}
	case lexer.TRUE:
		p.advance()
		return &ast.BoolLit{Position: posOf(tok), Value: true}
	case lexer.FALSE:
		p.advance()
		return &ast.BoolLit{Position: posOf(tok), Value: false}
	case lexer.IDENT:
		p.advance()
		return &ast.IdentExpr{Position: posOf(tok), Name: tok.Literal}
	case lexer.LPAREN:
		p.advance()
		expr := p.parseExpr()
		if p.cur.Type == lexer.RPAREN {
			p.advance()
			return expr
		}
		if p.cur.Type == lexer.ILLEGAL {
			p.handleIllegalToken()
			return expr
		}
		p.errorAt(p.cur, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba ')' para cerrar la expresión y se encontró %q", p.cur.Literal))
		return expr
	case lexer.ILLEGAL:
		p.handleIllegalToken()
		return nil
	default:
		p.errorAt(tok, diagnostic.CodeSyntax, fmt.Sprintf(
			"se esperaba una expresión y se encontró %q", tok.Literal))
		if !isExprStopToken(tok.Type) {
			p.advance()
		}
		return nil
	}
}

func newBinary(opTok lexer.Token, left, right ast.Expr) ast.Expr {
	pos := posOf(opTok)
	if left != nil {
		pos = left.Pos()
	}
	return &ast.BinaryExpr{
		Position: pos,
		Op:       opTok.Literal,
		Left:     left,
		Right:    right,
	}
}
