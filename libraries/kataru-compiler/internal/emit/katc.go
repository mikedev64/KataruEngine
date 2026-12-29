package emit

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/checker"
)

// OpCodes del bytecode .katc.
const (
	OpSay         = 1
	OpCall        = 2
	OpJump        = 3
	OpJumpIfFalse = 4
	OpChoice      = 5
	OpJumpIP      = 6
)

// KatcScene es el bytecode emitido para una escena .katc.
type KatcScene struct {
	SceneID      string   `json:"sceneId"`
	Strings      []string `json:"strings"`
	Instructions []any    `json:"instructions"`
}

// marshalJSON serializa v sin escapar HTML (<, >, &) y sin salto de línea final.
func marshalJSON(v any, indent bool) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if indent {
		enc.SetIndent("", "  ")
	}
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}

// EmitScene compila una escena del programa a bytecode .katc.
func EmitScene(prog *checker.Program, sceneName string) (*KatcScene, error) {
	if prog == nil {
		return nil, fmt.Errorf("programa nil al emitir la escena %q", sceneName)
	}
	info, ok := prog.Scenes[sceneName]
	if !ok || info == nil {
		return nil, fmt.Errorf("escena %q no encontrada en el programa", sceneName)
	}
	if info.Decl == nil {
		return nil, fmt.Errorf("escena %q sin declaración AST", sceneName)
	}

	em := &sceneEmitter{
		prog:         prog,
		strings:      make([]string, 0),
		interned:     make(map[string]int),
		instructions: make([]any, 0),
	}
	if err := em.emitStmts(info.Decl.Body); err != nil {
		return nil, fmt.Errorf("escena %q: %w", sceneName, err)
	}
	return &KatcScene{
		SceneID:      sceneName,
		Strings:      em.strings,
		Instructions: em.instructions,
	}, nil
}

// EmitScenes compila todas las escenas del programa en orden alfabético por sceneId.
func EmitScenes(prog *checker.Program) ([]*KatcScene, error) {
	if prog == nil {
		return nil, fmt.Errorf("programa nil al emitir escenas")
	}
	names := make([]string, 0, len(prog.Scenes))
	for name := range prog.Scenes {
		names = append(names, name)
	}
	sort.Strings(names)

	scenes := make([]*KatcScene, 0, len(names))
	for _, name := range names {
		scene, err := EmitScene(prog, name)
		if err != nil {
			return nil, err
		}
		scenes = append(scenes, scene)
	}
	return scenes, nil
}

// MarshalKatc serializa una escena a JSON compacto sin escape HTML.
func MarshalKatc(scene *KatcScene) ([]byte, error) {
	if scene == nil {
		return nil, fmt.Errorf("escena nil al serializar .katc")
	}
	out := *scene
	if out.Strings == nil {
		out.Strings = make([]string, 0)
	}
	if out.Instructions == nil {
		out.Instructions = make([]any, 0)
	}
	return marshalJSON(out, false)
}

type sceneEmitter struct {
	prog         *checker.Program
	strings      []string
	interned     map[string]int
	instructions []any
}

// intern devuelve el índice de s en strings[] preservando la primera aparición.
func (e *sceneEmitter) intern(s string) int {
	if idx, ok := e.interned[s]; ok {
		return idx
	}
	idx := len(e.strings)
	e.strings = append(e.strings, s)
	e.interned[s] = idx
	return idx
}

// patchIfFalse fija el targetIp (índice 2) de una instrucción JUMP_IF_FALSE.
func (e *sceneEmitter) patchIfFalse(ip, target int) {
	if ip < 0 || ip >= len(e.instructions) {
		return
	}
	instr, ok := e.instructions[ip].([]any)
	if !ok || len(instr) < 3 {
		return
	}
	instr[2] = target
}

// patchJumpIP fija el targetIp (índice 1) de una instrucción JUMP_IP.
func (e *sceneEmitter) patchJumpIP(ip, target int) {
	if ip < 0 || ip >= len(e.instructions) {
		return
	}
	instr, ok := e.instructions[ip].([]any)
	if !ok || len(instr) < 2 {
		return
	}
	instr[1] = target
}

func (e *sceneEmitter) emitStmts(stmts []ast.Stmt) error {
	for _, stmt := range stmts {
		if err := e.emitStmt(stmt); err != nil {
			return err
		}
	}
	return nil
}

func (e *sceneEmitter) emitStmt(stmt ast.Stmt) error {
	if stmt == nil {
		return fmt.Errorf("instrucción nil")
	}
	switch n := stmt.(type) {
	case *ast.SayStmt:
		e.instructions = append(e.instructions, []any{OpSay, e.intern(n.Character), e.intern(n.Text)})
	case *ast.CallStmt:
		fnIdx := e.intern(n.FuncName)
		args := make([]any, 0, len(n.Args))
		for _, arg := range n.Args {
			enc, err := e.emitExpr(arg)
			if err != nil {
				return err
			}
			args = append(args, enc)
		}
		e.instructions = append(e.instructions, []any{OpCall, fnIdx, args})
	case *ast.JumpStmt:
		e.instructions = append(e.instructions, []any{OpJump, e.intern(n.Target)})
	case *ast.WhenStmt:
		cond, err := e.emitExpr(n.Condition)
		if err != nil {
			return err
		}
		ipCond := len(e.instructions)
		e.instructions = append(e.instructions, []any{OpJumpIfFalse, cond, 0})
		if err := e.emitStmts(n.Body); err != nil {
			return err
		}
		e.patchIfFalse(ipCond, len(e.instructions))
	case *ast.RepeatStmt:
		if n.Kind != "While" && n.Kind != "Until" {
			return fmt.Errorf("Repeat con tipo desconocido %q", n.Kind)
		}
		cond, err := e.emitExpr(n.Condition)
		if err != nil {
			return err
		}
		if n.Kind == "Until" {
			cond = []any{"un", "!", cond}
		}
		ipStart := len(e.instructions)
		e.instructions = append(e.instructions, []any{OpJumpIfFalse, cond, 0})
		if err := e.emitStmts(n.Body); err != nil {
			return err
		}
		e.instructions = append(e.instructions, []any{OpJumpIP, ipStart})
		e.patchIfFalse(ipStart, len(e.instructions))
	case *ast.ChoiceStmt:
		return e.emitChoice(n)
	default:
		return fmt.Errorf("instrucción no soportada %T", stmt)
	}
	return nil
}

func (e *sceneEmitter) emitChoice(n *ast.ChoiceStmt) error {
	// Paso 1: internar todas las etiquetas antes de cualquier otra cosa.
	labels := make([]int, len(n.Options))
	for i, opt := range n.Options {
		labels[i] = e.intern(opt.Text)
	}

	// Paso 2: codificar condiciones y emitir la instrucción CHOICE.
	entries := make([]any, len(n.Options))
	for i, opt := range n.Options {
		var cond any
		if opt.Condition != nil {
			enc, err := e.emitExpr(opt.Condition)
			if err != nil {
				return err
			}
			cond = enc
		}
		entries[i] = []any{labels[i], cond, 0}
	}
	e.instructions = append(e.instructions, []any{OpChoice, entries})

	// Paso 3: emitir cada rama y parchear destinos.
	backJumps := make([]int, 0, len(n.Options))
	for i, opt := range n.Options {
		entries[i].([]any)[2] = len(e.instructions)
		if err := e.emitStmts(opt.Body); err != nil {
			return err
		}
		if !endsWithJump(opt.Body) {
			backJumps = append(backJumps, len(e.instructions))
			e.instructions = append(e.instructions, []any{OpJumpIP, 0})
		}
	}

	ipAfter := len(e.instructions)
	for _, idx := range backJumps {
		e.patchJumpIP(idx, ipAfter)
	}
	return nil
}

func endsWithJump(body []ast.Stmt) bool {
	if len(body) == 0 {
		return false
	}
	_, ok := body[len(body)-1].(*ast.JumpStmt)
	return ok
}

func (e *sceneEmitter) emitExpr(expr ast.Expr) (any, error) {
	if expr == nil {
		return nil, fmt.Errorf("expresión nil")
	}
	res, ok := e.prog.Resolved[expr]
	if !ok {
		return nil, fmt.Errorf("expresión %T sin entrada en prog.Resolved", expr)
	}

	switch n := expr.(type) {
	case *ast.IntLit:
		return []any{"lit", n.Value}, nil
	case *ast.FloatLit:
		return []any{"lit", n.Value}, nil
	case *ast.BoolLit:
		return []any{"lit", n.Value}, nil
	case *ast.StringLit:
		return []any{"str", e.intern(n.Value)}, nil
	case *ast.IdentExpr, *ast.MemberExpr:
		switch res.Kind {
		case checker.ExprVar:
			return []any{"var", e.intern(res.QualifiedName)}, nil
		case checker.ExprExt:
			return []any{"ext", e.intern(res.ExtPath)}, nil
		default:
			return nil, fmt.Errorf("expresión %T con resolución no soportada %q", expr, res.Kind)
		}
	case *ast.UnaryExpr:
		right, err := e.emitExpr(n.Right)
		if err != nil {
			return nil, err
		}
		return []any{"un", n.Op, right}, nil
	case *ast.BinaryExpr:
		left, err := e.emitExpr(n.Left)
		if err != nil {
			return nil, err
		}
		right, err := e.emitExpr(n.Right)
		if err != nil {
			return nil, err
		}
		return []any{"bin", n.Op, left, right}, nil
	default:
		return nil, fmt.Errorf("expresión no soportada %T", expr)
	}
}
