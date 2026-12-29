package diagnostic

import "fmt"

// Códigos de diagnóstico usados por el lexer y el parser.
const (
	CodeLexical           = "E_LEXICAL"
	CodeSyntax            = "E_SYNTAX"
	CodeInvalidAssetType  = "E_INVALID_ASSET_TYPE"
	CodeUnsupportedSyntax = "E_UNSUPPORTED_SYNTAX"
	SeverityError         = "error"
)

// Diagnostic representa un error o advertencia con ubicación exacta.
// Sus tags JSON coinciden con el formato KatDiagnostic del contrato v0.2.
type Diagnostic struct {
	File     string `json:"file"`
	Line     int    `json:"line"`
	Column   int    `json:"column"`
	Code     string `json:"code"`
	Message  string `json:"message"`
	Severity string `json:"severity"`
}

// Error implementa la interfaz error.
func (d *Diagnostic) Error() string {
	return fmt.Sprintf("%s:%d:%d: %s: %s", d.File, d.Line, d.Column, d.Code, d.Message)
}

// NewError crea un diagnóstico de severidad "error".
func NewError(file string, line, col int, code, msg string) Diagnostic {
	return Diagnostic{
		File:     file,
		Line:     line,
		Column:   col,
		Code:     code,
		Message:  msg,
		Severity: SeverityError,
	}
}
