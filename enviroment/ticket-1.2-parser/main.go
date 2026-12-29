package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/parser"
)

const defaultFile = "sample.kat"

func main() {
	input, file, err := readInput(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	root, diags := parser.Parse(file, input)

	fmt.Printf("Archivo: %s\n", file)
	if len(diags) > 0 {
		fmt.Printf("\nDiagnósticos (%d):\n", len(diags))
		encoded, _ := json.MarshalIndent(diags, "", "  ")
		fmt.Println(string(encoded))
		for _, d := range diags {
			fmt.Println(" ", d.Error())
		}
	} else {
		fmt.Println("Diagnósticos: 0")
	}

	fmt.Println("\nAST:")
	var sb strings.Builder
	dumpFile(&sb, root)
	fmt.Print(sb.String())

	if len(diags) > 0 {
		os.Exit(2)
	}
}

func readInput(args []string) (string, string, error) {
	if len(args) == 0 {
		data, err := os.ReadFile(defaultFile)
		if err != nil {
			return "", "", err
		}
		return string(data), defaultFile, nil
	}

	arg := args[0]
	if arg == "-" {
		data, err := io.ReadAll(os.Stdin)
		if err != nil {
			return "", "", err
		}
		return string(data), "<stdin>", nil
	}

	data, err := os.ReadFile(arg)
	if err != nil {
		return "", "", err
	}
	return string(data), arg, nil
}

func dumpFile(sb *strings.Builder, f *ast.File) {
	if f == nil {
		sb.WriteString("<nil>\n")
		return
	}
	if len(f.Declarations) == 0 {
		sb.WriteString("<sin declaraciones>\n")
	}
	for _, d := range f.Declarations {
		dumpDecl(sb, d, 0)
	}
}

func indent(sb *strings.Builder, level int) {
	sb.WriteString(strings.Repeat("  ", level))
}

func dumpDecl(sb *strings.Builder, d ast.Decl, level int) {
	indent(sb, level)
	switch n := d.(type) {
	case *ast.AssetDecl:
		fmt.Fprintf(sb, "@asset %s %s %q\n", n.AssetType, n.Name, n.Path)
	case *ast.VariableDecl:
		fmt.Fprintf(sb, "@variable %s = %s\n", n.Name, exprString(n.Value))
	case *ast.CharacterDecl:
		fmt.Fprintf(sb, "@character %s %q", n.Name, n.DisplayName)
		if len(n.Props) == 0 {
			sb.WriteString(" {}\n")
			return
		}
		sb.WriteString(" {\n")
		for _, p := range n.Props {
			indent(sb, level+1)
			fmt.Fprintf(sb, "%s = %s\n", p.Key, exprString(p.Value))
		}
		indent(sb, level)
		sb.WriteString("}\n")
	case *ast.SceneDecl:
		fmt.Fprintf(sb, "@scene %s {\n", n.Name)
		dumpStmts(sb, n.Body, level+1)
		indent(sb, level)
		sb.WriteString("}\n")
	default:
		fmt.Fprintf(sb, "<decl desconocida %T>\n", d)
	}
}

func dumpStmts(sb *strings.Builder, stmts []ast.Stmt, level int) {
	for _, s := range stmts {
		dumpStmt(sb, s, level)
	}
}

func dumpStmt(sb *strings.Builder, s ast.Stmt, level int) {
	indent(sb, level)
	switch n := s.(type) {
	case *ast.SayStmt:
		fmt.Fprintf(sb, "Say %s %q\n", n.Character, n.Text)
	case *ast.WhenStmt:
		fmt.Fprintf(sb, "When %s {\n", exprString(n.Condition))
		dumpStmts(sb, n.Body, level+1)
		indent(sb, level)
		sb.WriteString("}\n")
	case *ast.RepeatStmt:
		fmt.Fprintf(sb, "Repeat %s %s {\n", n.Kind, exprString(n.Condition))
		dumpStmts(sb, n.Body, level+1)
		indent(sb, level)
		sb.WriteString("}\n")
	case *ast.ChoiceStmt:
		sb.WriteString("Choice {\n")
		for _, opt := range n.Options {
			indent(sb, level+1)
			fmt.Fprintf(sb, "%q", opt.Text)
			if opt.Condition != nil {
				fmt.Fprintf(sb, " When %s", exprString(opt.Condition))
			}
			sb.WriteString(" {\n")
			dumpStmts(sb, opt.Body, level+2)
			indent(sb, level+1)
			sb.WriteString("}\n")
		}
		indent(sb, level)
		sb.WriteString("}\n")
	case *ast.CallStmt:
		args := make([]string, 0, len(n.Args))
		for _, a := range n.Args {
			args = append(args, exprString(a))
		}
		fmt.Fprintf(sb, "Call %s(%s)\n", n.FuncName, strings.Join(args, ", "))
	case *ast.JumpStmt:
		fmt.Fprintf(sb, "Jump %s\n", n.Target)
	default:
		fmt.Fprintf(sb, "<stmt desconocida %T>\n", s)
	}
}

func exprString(e ast.Expr) string {
	switch n := e.(type) {
	case nil:
		return "<nil>"
	case *ast.IntLit:
		return fmt.Sprintf("Int(%d)", n.Value)
	case *ast.FloatLit:
		return fmt.Sprintf("Float(%g)", n.Value)
	case *ast.StringLit:
		return fmt.Sprintf("String(%q)", n.Value)
	case *ast.BoolLit:
		return fmt.Sprintf("Bool(%t)", n.Value)
	case *ast.IdentExpr:
		return fmt.Sprintf("Ident(%s)", n.Name)
	case *ast.MemberExpr:
		return fmt.Sprintf("Member(%s.%s)", exprString(n.Object), n.Property)
	case *ast.UnaryExpr:
		return fmt.Sprintf("Unary(%s %s)", n.Op, exprString(n.Right))
	case *ast.BinaryExpr:
		return fmt.Sprintf("Binary(%s %s %s)", n.Op, exprString(n.Left), exprString(n.Right))
	default:
		return fmt.Sprintf("<expr desconocida %T>", e)
	}
}
