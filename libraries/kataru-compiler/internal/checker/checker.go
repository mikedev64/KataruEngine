package checker

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/diagnostic"
)

// Códigos de diagnóstico semántico.
const (
	CodeScopeAmbiguous = "E_SCOPE_AMBIGUOUS"
	CodeDuplicateID    = "E_DUPLICATE_ID"
	CodeDuplicateProp  = "E_DUPLICATE_PROP"
	CodeAssetNotFound  = "E_ASSET_NOT_FOUND"
	CodeUnknownChar    = "E_UNKNOWN_CHAR"
	CodeUnknownScene   = "E_UNKNOWN_SCENE"
	CodeTypeMismatch   = "E_TYPE_MISMATCH"
	CodeUnqualifiedVar = "E_UNQUALIFIED_VAR"
	CodeUnknownVar     = "E_UNKNOWN_VAR"
	CodeInvalidMember  = "E_INVALID_MEMBER"
)

// Options controla validaciones opcionales del checker.
type Options struct {
	// Root, si no está vacío, se usa para validar en disco cada @asset.
	Root string
}

// ValueType es el tipo estático inferido de una expresión o variable.
type ValueType string

const (
	TypeInt     ValueType = "int"
	TypeFloat   ValueType = "float"
	TypeString  ValueType = "string"
	TypeBool    ValueType = "bool"
	TypeUnknown ValueType = "unknown" // referencias externas TS (ext)
	// typeInvalid es un centinela interno para evitar errores en cascada.
	typeInvalid ValueType = "<invalid>"
)

// ExprKind identifica cómo se resolvió una expresión.
type ExprKind string

const (
	ExprLit    ExprKind = "lit"
	ExprVar    ExprKind = "var"
	ExprExt    ExprKind = "ext"
	ExprUnary  ExprKind = "un"
	ExprBinary ExprKind = "bin"
)

// ResolvedExpr guarda el resultado de resolver y tipar una expresión.
type ResolvedExpr struct {
	Kind          ExprKind
	Type          ValueType
	QualifiedName string
	ExtPath       string
}

// VarInfo describe una @variable registrada con su escena propietaria.
type VarInfo struct {
	Scene         string
	Name          string
	QualifiedName string
	Type          ValueType
	Decl          *ast.VariableDecl
}

// SceneInfo describe una escena declarada y sus destinos de Jump.
type SceneInfo struct {
	Name       string
	File       string
	Decl       *ast.SceneDecl
	NextScenes []string
}

// Program es el resultado del análisis semántico.
type Program struct {
	Files      []*ast.File
	Assets     map[string]*ast.AssetDecl
	Characters map[string]*ast.CharacterDecl
	Variables  map[string]*VarInfo
	Scenes     map[string]*SceneInfo
	Resolved   map[ast.Expr]ResolvedExpr
}

type checker struct {
	opts        Options
	prog        *Program
	diagnostics []diagnostic.Diagnostic
	scene       string
}

// Check analiza los archivos parseados y devuelve el programa resuelto junto
// con los diagnósticos semánticos.
func Check(files []*ast.File, opts Options) (*Program, []diagnostic.Diagnostic) {
	c := &checker{
		opts: opts,
		prog: &Program{
			Files:      files,
			Assets:     make(map[string]*ast.AssetDecl),
			Characters: make(map[string]*ast.CharacterDecl),
			Variables:  make(map[string]*VarInfo),
			Scenes:     make(map[string]*SceneInfo),
			Resolved:   make(map[ast.Expr]ResolvedExpr),
		},
		diagnostics: make([]diagnostic.Diagnostic, 0),
	}
	c.pass1()
	c.pass2()
	return c.prog, c.diagnostics
}

func (c *checker) errorAt(pos ast.Position, code, msg string) {
	c.diagnostics = append(c.diagnostics, diagnostic.NewError(pos.File, pos.Line, pos.Column, code, msg))
}

// pass1 valida ámbito de archivo, declaraciones y unicidad.
func (c *checker) pass1() {
	for _, f := range c.prog.Files {
		if f == nil {
			continue
		}

		scenes := make([]*ast.SceneDecl, 0, 1)
		for _, d := range f.Declarations {
			if s, ok := d.(*ast.SceneDecl); ok {
				scenes = append(scenes, s)
			}
		}

		sceneID := ""
		switch len(scenes) {
		case 0:
			c.errorAt(f.Pos(), CodeScopeAmbiguous,
				"el archivo no declara ningún @scene; se requiere exactamente 1 @scene")
		case 1:
			sceneID = scenes[0].Name
		default:
			c.errorAt(scenes[1].Pos(), CodeScopeAmbiguous, fmt.Sprintf(
				"el archivo declara %d @scene; se requiere exactamente 1 @scene", len(scenes)))
		}

		for _, d := range f.Declarations {
			switch n := d.(type) {
			case *ast.AssetDecl:
				c.registerAsset(n)
			case *ast.CharacterDecl:
				c.registerCharacter(n)
			case *ast.SceneDecl:
				c.registerScene(f, n)
			case *ast.VariableDecl:
				// Si el archivo tiene 0 o >1 escenas, sus @variable son
				// ambiguas y no se registran.
				if sceneID == "" {
					continue
				}
				c.registerVariable(sceneID, n)
			}
		}
	}
}

func (c *checker) registerAsset(n *ast.AssetDecl) {
	if _, exists := c.prog.Assets[n.Name]; exists {
		c.errorAt(n.Pos(), CodeDuplicateID, fmt.Sprintf(
			"el identificador de asset %q ya fue declarado", n.Name))
	} else {
		c.prog.Assets[n.Name] = n
	}

	if c.opts.Root == "" {
		return
	}
	full := filepath.Join(c.opts.Root, n.Path)
	info, err := os.Stat(full)
	if err != nil {
		c.errorAt(n.Pos(), CodeAssetNotFound, fmt.Sprintf(
			"el asset %q no existe en la ruta %q", n.Name, full))
		return
	}
	if info.IsDir() {
		c.errorAt(n.Pos(), CodeAssetNotFound, fmt.Sprintf(
			"la ruta del asset %q apunta a un directorio: %q", n.Name, full))
	}
}

func (c *checker) registerCharacter(n *ast.CharacterDecl) {
	if _, exists := c.prog.Characters[n.Name]; exists {
		c.errorAt(n.Pos(), CodeDuplicateID, fmt.Sprintf(
			"el identificador de personaje %q ya fue declarado", n.Name))
	} else {
		c.prog.Characters[n.Name] = n
	}

	seen := make(map[string]bool)
	for _, prop := range n.Props {
		if seen[prop.Key] {
			c.errorAt(prop.Pos(), CodeDuplicateProp, fmt.Sprintf(
				"la propiedad %q de @character %q está duplicada", prop.Key, n.Name))
		} else {
			seen[prop.Key] = true
		}
		if prop.Value != nil {
			c.recordLiteral(prop.Value)
		}
	}
}

func (c *checker) registerScene(f *ast.File, n *ast.SceneDecl) {
	if _, exists := c.prog.Scenes[n.Name]; exists {
		c.errorAt(n.Pos(), CodeDuplicateID, fmt.Sprintf(
			"el identificador de escena %q ya fue declarado", n.Name))
		return
	}
	file := n.Pos().File
	if file == "" {
		file = f.Path
	}
	c.prog.Scenes[n.Name] = &SceneInfo{
		Name:       n.Name,
		File:       file,
		Decl:       n,
		NextScenes: make([]string, 0),
	}
}

func (c *checker) registerVariable(scene string, n *ast.VariableDecl) {
	qualified := scene + "." + n.Name
	if _, exists := c.prog.Variables[qualified]; exists {
		c.errorAt(n.Pos(), CodeDuplicateID, fmt.Sprintf(
			"la variable %q ya fue declarada en la escena %q", n.Name, scene))
		return
	}
	typ := c.recordLiteral(n.Value)
	c.prog.Variables[qualified] = &VarInfo{
		Scene:         scene,
		Name:          n.Name,
		QualifiedName: qualified,
		Type:          typ,
		Decl:          n,
	}
}

func literalType(lit ast.Literal) ValueType {
	switch lit.(type) {
	case *ast.IntLit:
		return TypeInt
	case *ast.FloatLit:
		return TypeFloat
	case *ast.StringLit:
		return TypeString
	case *ast.BoolLit:
		return TypeBool
	default:
		return typeInvalid
	}
}

func (c *checker) recordLiteral(lit ast.Literal) ValueType {
	if lit == nil {
		return typeInvalid
	}
	t := literalType(lit)
	c.prog.Resolved[lit] = ResolvedExpr{Kind: ExprLit, Type: t}
	return t
}

// pass2 valida integridad referencial, resolución de nombres y tipado.
func (c *checker) pass2() {
	for _, f := range c.prog.Files {
		if f == nil {
			continue
		}
		for _, d := range f.Declarations {
			scene, ok := d.(*ast.SceneDecl)
			if !ok {
				continue
			}
			c.scene = scene.Name
			c.checkStmts(scene.Body)
		}
	}

	for _, info := range c.prog.Scenes {
		sort.Strings(info.NextScenes)
	}
}

func (c *checker) checkStmts(stmts []ast.Stmt) {
	for _, stmt := range stmts {
		c.checkStmt(stmt)
	}
}

func (c *checker) checkStmt(stmt ast.Stmt) {
	if stmt == nil {
		return
	}
	switch n := stmt.(type) {
	case *ast.SayStmt:
		if _, ok := c.prog.Characters[n.Character]; !ok {
			c.errorAt(n.Pos(), CodeUnknownChar, fmt.Sprintf(
				"el personaje %q no ha sido declarado con @character", n.Character))
		}
	case *ast.WhenStmt:
		c.checkCondition(n.Condition)
		c.checkStmts(n.Body)
	case *ast.RepeatStmt:
		c.checkCondition(n.Condition)
		c.checkStmts(n.Body)
	case *ast.ChoiceStmt:
		for _, opt := range n.Options {
			if opt.Condition != nil {
				c.checkCondition(opt.Condition)
			}
			c.checkStmts(opt.Body)
		}
	case *ast.CallStmt:
		for _, arg := range n.Args {
			if arg != nil {
				c.checkExpr(arg)
			}
		}
	case *ast.JumpStmt:
		if _, ok := c.prog.Scenes[n.Target]; !ok {
			c.errorAt(n.Pos(), CodeUnknownScene, fmt.Sprintf(
				"la escena %q no ha sido declarada con @scene", n.Target))
			return
		}
		c.addNextScene(n.Target)
	}
}

func (c *checker) addNextScene(target string) {
	info := c.prog.Scenes[c.scene]
	if info == nil {
		return
	}
	for _, existing := range info.NextScenes {
		if existing == target {
			return
		}
	}
	info.NextScenes = append(info.NextScenes, target)
}

func (c *checker) checkCondition(cond ast.Expr) {
	if cond == nil {
		return
	}
	typ := c.checkExpr(cond)
	if typ == TypeBool || typ == TypeUnknown || typ == typeInvalid {
		return
	}
	c.errorAt(cond.Pos(), CodeTypeMismatch, fmt.Sprintf(
		"la condición debe evaluar a bool y se encontró %s", typ))
}

func (c *checker) checkExpr(e ast.Expr) ValueType {
	if e == nil {
		return typeInvalid
	}
	switch n := e.(type) {
	case *ast.IntLit:
		return c.resolveLiteral(e, TypeInt)
	case *ast.FloatLit:
		return c.resolveLiteral(e, TypeFloat)
	case *ast.StringLit:
		return c.resolveLiteral(e, TypeString)
	case *ast.BoolLit:
		return c.resolveLiteral(e, TypeBool)
	case *ast.IdentExpr:
		return c.checkIdent(n)
	case *ast.MemberExpr:
		return c.checkMember(n)
	case *ast.UnaryExpr:
		return c.checkUnary(n)
	case *ast.BinaryExpr:
		return c.checkBinary(n)
	default:
		return typeInvalid
	}
}

func (c *checker) resolveLiteral(e ast.Expr, t ValueType) ValueType {
	c.prog.Resolved[e] = ResolvedExpr{Kind: ExprLit, Type: t}
	return t
}

func (c *checker) checkIdent(n *ast.IdentExpr) ValueType {
	local := c.scene + "." + n.Name
	if info, ok := c.prog.Variables[local]; ok {
		c.prog.Resolved[n] = ResolvedExpr{
			Kind:          ExprVar,
			Type:          info.Type,
			QualifiedName: local,
		}
		return info.Type
	}

	matches := make([]string, 0)
	for qualified, info := range c.prog.Variables {
		if info.Name == n.Name && info.Scene != c.scene {
			matches = append(matches, qualified)
		}
	}
	if len(matches) > 0 {
		sort.Strings(matches)
		c.errorAt(n.Pos(), CodeUnqualifiedVar, fmt.Sprintf(
			"la variable %q pertenece a otra escena; escríbala como %q", n.Name, matches[0]))
		c.prog.Resolved[n] = ResolvedExpr{Kind: ExprVar, Type: typeInvalid}
		return typeInvalid
	}

	c.prog.Resolved[n] = ResolvedExpr{
		Kind:    ExprExt,
		Type:    TypeUnknown,
		ExtPath: n.Name,
	}
	return TypeUnknown
}

func flattenMember(e ast.Expr) ([]string, bool) {
	switch n := e.(type) {
	case *ast.IdentExpr:
		return []string{n.Name}, true
	case *ast.MemberExpr:
		segments, ok := flattenMember(n.Object)
		if !ok {
			return nil, false
		}
		return append(segments, n.Property), true
	default:
		return nil, false
	}
}

func (c *checker) checkMember(n *ast.MemberExpr) ValueType {
	segments, ok := flattenMember(n)
	if !ok {
		c.errorAt(n.Pos(), CodeInvalidMember,
			"acceso a miembro inválido: el objeto debe ser una cadena de identificadores")
		c.prog.Resolved[n] = ResolvedExpr{Kind: ExprExt, Type: typeInvalid}
		return typeInvalid
	}

	first := segments[0]

	// Regla 2: una @variable local es primitiva y no tiene miembros.
	if _, isLocalVar := c.prog.Variables[c.scene+"."+first]; isLocalVar {
		c.errorAt(n.Pos(), CodeInvalidMember, fmt.Sprintf(
			"la variable .kat %q es primitiva y no tiene miembros", first))
		c.prog.Resolved[n] = ResolvedExpr{Kind: ExprVar, Type: typeInvalid}
		return typeInvalid
	}

	// Regla 3: el primer segmento es una escena declarada.
	if _, isScene := c.prog.Scenes[first]; isScene {
		key := first + "." + segments[1]
		info, exists := c.prog.Variables[key]
		if len(segments) == 2 {
			if exists {
				c.prog.Resolved[n] = ResolvedExpr{
					Kind:          ExprVar,
					Type:          info.Type,
					QualifiedName: key,
				}
				return info.Type
			}
			c.errorAt(n.Pos(), CodeUnknownVar, fmt.Sprintf(
				"la variable %q no existe en la escena %q", segments[1], first))
			c.prog.Resolved[n] = ResolvedExpr{Kind: ExprVar, Type: typeInvalid}
			return typeInvalid
		}

		if exists {
			c.errorAt(n.Pos(), CodeInvalidMember, fmt.Sprintf(
				"la variable .kat %q es primitiva y no tiene miembros", key))
		} else {
			c.errorAt(n.Pos(), CodeUnknownVar, fmt.Sprintf(
				"la variable %q no existe en la escena %q", segments[1], first))
		}
		c.prog.Resolved[n] = ResolvedExpr{Kind: ExprVar, Type: typeInvalid}
		return typeInvalid
	}

	// Regla 4: referencia externa hacia TypeScript.
	extPath := strings.Join(segments, ".")
	c.prog.Resolved[n] = ResolvedExpr{
		Kind:    ExprExt,
		Type:    TypeUnknown,
		ExtPath: extPath,
	}
	return TypeUnknown
}

func (c *checker) checkUnary(n *ast.UnaryExpr) ValueType {
	right := c.checkExpr(n.Right)
	if right == typeInvalid {
		c.prog.Resolved[n] = ResolvedExpr{Kind: ExprUnary, Type: typeInvalid}
		return typeInvalid
	}

	result := typeInvalid
	switch n.Op {
	case "!":
		if right == TypeBool || right == TypeUnknown {
			result = TypeBool
		} else {
			c.errorAt(n.Pos(), CodeTypeMismatch, fmt.Sprintf(
				"el operador '!' exige un operando bool y se encontró %s", right))
		}
	case "-":
		switch right {
		case TypeInt, TypeFloat, TypeUnknown:
			result = right
		default:
			c.errorAt(n.Pos(), CodeTypeMismatch, fmt.Sprintf(
				"el operador unario '-' exige un operando numérico y se encontró %s", right))
		}
	}

	c.prog.Resolved[n] = ResolvedExpr{Kind: ExprUnary, Type: result}
	return result
}

func (c *checker) checkBinary(n *ast.BinaryExpr) ValueType {
	left := c.checkExpr(n.Left)
	right := c.checkExpr(n.Right)
	if left == typeInvalid || right == typeInvalid {
		// Propagar sin emitir un error adicional en el nodo padre.
		c.prog.Resolved[n] = ResolvedExpr{Kind: ExprBinary, Type: typeInvalid}
		return typeInvalid
	}

	result := binaryType(n.Op, left, right)
	if result == typeInvalid {
		c.errorAt(n.Pos(), CodeTypeMismatch, fmt.Sprintf(
			"la operación %q no es válida entre %s y %s", n.Op, left, right))
	}
	c.prog.Resolved[n] = ResolvedExpr{Kind: ExprBinary, Type: result}
	return result
}

func isNumeric(t ValueType) bool {
	return t == TypeInt || t == TypeFloat
}

func isBoolOrUnknown(t ValueType) bool {
	return t == TypeBool || t == TypeUnknown
}

func binaryType(op string, l, r ValueType) ValueType {
	switch op {
	case "&&", "||":
		if isBoolOrUnknown(l) && isBoolOrUnknown(r) {
			return TypeBool
		}
	case "==", "!=":
		if l == r || (isNumeric(l) && isNumeric(r)) || l == TypeUnknown || r == TypeUnknown {
			return TypeBool
		}
	case "<", "<=", ">", ">=":
		if (isNumeric(l) || l == TypeUnknown) && (isNumeric(r) || r == TypeUnknown) {
			return TypeBool
		}
	case "+":
		if isNumeric(l) && isNumeric(r) {
			if l == TypeFloat || r == TypeFloat {
				return TypeFloat
			}
			return TypeInt
		}
		if l == TypeString && r == TypeString {
			return TypeString
		}
		if l == TypeUnknown || r == TypeUnknown {
			return TypeUnknown
		}
	case "-", "*", "%":
		if isNumeric(l) && isNumeric(r) {
			if l == TypeFloat || r == TypeFloat {
				return TypeFloat
			}
			return TypeInt
		}
		if l == TypeUnknown || r == TypeUnknown {
			return TypeUnknown
		}
	case "/":
		if isNumeric(l) && isNumeric(r) {
			return TypeFloat
		}
		if l == TypeUnknown || r == TypeUnknown {
			return TypeUnknown
		}
	}
	return typeInvalid
}
