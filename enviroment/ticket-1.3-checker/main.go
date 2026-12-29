package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"sort"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/checker"
	"kataru-compiler/internal/diagnostic"
	"kataru-compiler/internal/parser"
)

func main() {
	root := flag.String("root", "", "directorio raíz para validar los @asset en disco")
	flag.Parse()

	files := flag.Args()
	if len(files) == 0 {
		files = []string{"sample-intro.kat", "sample-creditos.kat"}
	}

	astFiles := make([]*ast.File, 0, len(files))
	allDiags := make([]diagnostic.Diagnostic, 0)
	for _, path := range files {
		data, err := os.ReadFile(path)
		if err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		rootNode, parseDiags := parser.Parse(path, string(data))
		astFiles = append(astFiles, rootNode)
		allDiags = append(allDiags, parseDiags...)
	}

	prog, checkDiags := checker.Check(astFiles, checker.Options{Root: *root})
	allDiags = append(allDiags, checkDiags...)

	fmt.Printf("Archivos: %d\n", len(files))
	if *root != "" {
		fmt.Printf("Root: %s\n", *root)
	}

	if len(allDiags) > 0 {
		fmt.Printf("\nDiagnósticos (%d):\n", len(allDiags))
		encoded, _ := json.MarshalIndent(allDiags, "", "  ")
		fmt.Println(string(encoded))
		for _, d := range allDiags {
			fmt.Println(" ", d.Error())
		}
	} else {
		fmt.Println("Diagnósticos: 0")
	}

	fmt.Println("\nPrograma:")
	printProgram(prog)

	if len(allDiags) > 0 {
		os.Exit(2)
	}
}

func printProgram(prog *checker.Program) {
	fmt.Println("Assets:")
	for _, name := range sortedKeys(prog.Assets) {
		a := prog.Assets[name]
		fmt.Printf("  %s (%s) -> %s\n", a.Name, a.AssetType, a.Path)
	}

	fmt.Println("Characters:")
	for _, name := range sortedKeys(prog.Characters) {
		c := prog.Characters[name]
		fmt.Printf("  %s = %q\n", c.Name, c.DisplayName)
	}

	fmt.Println("Variables:")
	for _, q := range sortedVarKeys(prog.Variables) {
		v := prog.Variables[q]
		fmt.Printf("  %s : %s (escena %s)\n", v.QualifiedName, v.Type, v.Scene)
	}

	fmt.Println("Scenes:")
	for _, name := range sortedSceneKeys(prog.Scenes) {
		s := prog.Scenes[name]
		fmt.Printf("  %s (%s) -> next: %v\n", s.Name, s.File, s.NextScenes)
	}

	refs := make(map[string]bool)
	for _, res := range prog.Resolved {
		switch res.Kind {
		case checker.ExprVar:
			if res.QualifiedName != "" {
				refs[fmt.Sprintf("var %s : %s", res.QualifiedName, res.Type)] = true
			}
		case checker.ExprExt:
			if res.ExtPath != "" {
				refs[fmt.Sprintf("ext %s : %s", res.ExtPath, res.Type)] = true
			}
		}
	}
	refList := make([]string, 0, len(refs))
	for ref := range refs {
		refList = append(refList, ref)
	}
	sort.Strings(refList)
	fmt.Println("Referencias resueltas (var/ext):")
	for _, ref := range refList {
		fmt.Printf("  %s\n", ref)
	}
	fmt.Printf("Expresiones resueltas: %d\n", len(prog.Resolved))
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func sortedVarKeys(m map[string]*checker.VarInfo) []string {
	return sortedKeys(m)
}

func sortedSceneKeys(m map[string]*checker.SceneInfo) []string {
	return sortedKeys(m)
}
