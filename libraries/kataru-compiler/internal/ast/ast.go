package ast

// Position ubica un nodo en el archivo fuente. Line y Column son 1-based.
type Position struct {
	File   string
	Line   int
	Column int
}

// Node es cualquier nodo del AST con posición en el fuente.
type Node interface {
	Pos() Position
}

// Decl es una directiva de nivel superior.
type Decl interface {
	Node
	declNode()
}

// Stmt es una instrucción dentro de un bloque de escena.
type Stmt interface {
	Node
	stmtNode()
}

// Expr es una expresión.
type Expr interface {
	Node
	exprNode()
}

// Literal es un literal aceptado por @variable y propiedades de @character.
type Literal interface {
	Expr
	literalNode()
}

// File es el AST completo de un archivo .kat.
type File struct {
	Position     Position
	Path         string
	Declarations []Decl
}

func (n *File) Pos() Position { return n.Position }

// AssetDecl representa @asset <tipo> <nombre> "<ruta>".
type AssetDecl struct {
	Position  Position
	AssetType string // "image" | "video" | "audio"
	Name      string
	Path      string
}

func (n *AssetDecl) Pos() Position { return n.Position }
func (*AssetDecl) declNode()       {}

// VariableDecl representa @variable <nombre> = <literal>.
type VariableDecl struct {
	Position Position
	Name     string
	Value    Literal
}

func (n *VariableDecl) Pos() Position { return n.Position }
func (*VariableDecl) declNode()       {}

// Property es una propiedad <clave>: <literal> de @character.
type Property struct {
	Position Position
	Key      string
	Value    Literal
}

func (n *Property) Pos() Position { return n.Position }

// CharacterDecl representa @character <nombre> "<NombreVisible>" [{ ... }].
type CharacterDecl struct {
	Position    Position
	Name        string
	DisplayName string
	Props       []Property
}

func (n *CharacterDecl) Pos() Position { return n.Position }
func (*CharacterDecl) declNode()       {}

// SceneDecl representa @scene <nombre> { <instrucciones> }.
type SceneDecl struct {
	Position Position
	Name     string
	Body     []Stmt
}

func (n *SceneDecl) Pos() Position { return n.Position }
func (*SceneDecl) declNode()       {}

// SayStmt representa <character>: "<texto>".
type SayStmt struct {
	Position  Position
	Character string
	Text      string
}

func (n *SayStmt) Pos() Position { return n.Position }
func (*SayStmt) stmtNode()       {}

// WhenStmt representa When <expr> { <instrucciones> }.
type WhenStmt struct {
	Position  Position
	Condition Expr
	Body      []Stmt
}

func (n *WhenStmt) Pos() Position { return n.Position }
func (*WhenStmt) stmtNode()       {}

// RepeatStmt representa Repeat While|Until <expr> { <instrucciones> }.
type RepeatStmt struct {
	Position  Position
	Kind      string // "While" | "Until"
	Condition Expr
	Body      []Stmt
}

func (n *RepeatStmt) Pos() Position { return n.Position }
func (*RepeatStmt) stmtNode()       {}

// ChoiceStmt representa Choice { <opciones> }.
type ChoiceStmt struct {
	Position Position
	Options  []ChoiceOption
}

func (n *ChoiceStmt) Pos() Position { return n.Position }
func (*ChoiceStmt) stmtNode()       {}

// ChoiceOption es una rama de Choice: "<texto>" [When <expr>] { <instrucciones> }.
type ChoiceOption struct {
	Position  Position
	Text      string
	Condition Expr // nil si no tiene When
	Body      []Stmt
}

func (n *ChoiceOption) Pos() Position { return n.Position }

// CallStmt representa Call <fn>( [args...] ).
type CallStmt struct {
	Position Position
	FuncName string
	Args     []Expr
}

func (n *CallStmt) Pos() Position { return n.Position }
func (*CallStmt) stmtNode()       {}

// JumpStmt representa Jump <scene_id>.
type JumpStmt struct {
	Position Position
	Target   string
}

func (n *JumpStmt) Pos() Position { return n.Position }
func (*JumpStmt) stmtNode()       {}

// IntLit es un literal entero.
type IntLit struct {
	Position Position
	Value    int64
}

func (n *IntLit) Pos() Position { return n.Position }
func (*IntLit) exprNode()       {}
func (*IntLit) literalNode()    {}

// FloatLit es un literal decimal.
type FloatLit struct {
	Position Position
	Value    float64
}

func (n *FloatLit) Pos() Position { return n.Position }
func (*FloatLit) exprNode()       {}
func (*FloatLit) literalNode()    {}

// StringLit es un literal de texto ya decodificado por el lexer.
type StringLit struct {
	Position Position
	Value    string
}

func (n *StringLit) Pos() Position { return n.Position }
func (*StringLit) exprNode()       {}
func (*StringLit) literalNode()    {}

// BoolLit es un literal booleano.
type BoolLit struct {
	Position Position
	Value    bool
}

func (n *BoolLit) Pos() Position { return n.Position }
func (*BoolLit) exprNode()       {}
func (*BoolLit) literalNode()    {}

// IdentExpr es un identificador simple.
type IdentExpr struct {
	Position Position
	Name     string
}

func (n *IdentExpr) Pos() Position { return n.Position }
func (*IdentExpr) exprNode()       {}

// MemberExpr es un acceso encadenado objeto.propiedad.
type MemberExpr struct {
	Position Position
	Object   Expr
	Property string
}

func (n *MemberExpr) Pos() Position { return n.Position }
func (*MemberExpr) exprNode()       {}

// UnaryExpr es una operación unaria (! o -).
type UnaryExpr struct {
	Position Position
	Op       string
	Right    Expr
}

func (n *UnaryExpr) Pos() Position { return n.Position }
func (*UnaryExpr) exprNode()       {}

// BinaryExpr es una operación binaria.
type BinaryExpr struct {
	Position Position
	Op       string
	Left     Expr
	Right    Expr
}

func (n *BinaryExpr) Pos() Position { return n.Position }
func (*BinaryExpr) exprNode()       {}
