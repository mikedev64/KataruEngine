package main

import (
	"fmt"
	"io"
	"os"

	"kataru-compiler/internal/lexer"
)

const defaultFile = "sample.kat"

func main() {
	input, file, err := readInput(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	l := lexer.New(input, file)
	illegalCount := 0
	count := 0
	fmt.Printf("Archivo: %s\n\n", file)
	fmt.Printf("%-8s %-10s %s\n", "POSICIÓN", "TIPO", "LITERAL")
	for {
		tok := l.NextToken()
		count++
		pos := fmt.Sprintf("%d:%d", tok.Line, tok.Column)
		fmt.Printf("%-8s %-10s %s\n", pos, tok.Type, formatLiteral(tok.Literal))
		if tok.Type == lexer.ILLEGAL {
			illegalCount++
		}
		if tok.Type == lexer.EOF {
			break
		}
	}
	fmt.Printf("\nTokens: %d | Errores léxicos: %d\n", count, illegalCount)
	if illegalCount > 0 {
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

func formatLiteral(lit string) string {
	if lit == "" {
		return `""`
	}
	// Quoting muestra escapes y saltos de línea para inspeccionar el token.
	return fmt.Sprintf("%q", lit)
}
