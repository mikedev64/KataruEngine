package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/checker"
	"kataru-compiler/internal/diagnostic"
	"kataru-compiler/internal/emit"
	"kataru-compiler/internal/parser"
)

func main() {
	root := flag.String("root", "", "directorio raíz para validar los @asset en disco")
	entry := flag.String("entry", "", "sceneId de entrada para story-manifest.json")
	out := flag.String("out", "", "directorio opcional para escribir .katc, manifest y .d.ts")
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

	if len(allDiags) > 0 {
		encoded, _ := json.MarshalIndent(allDiags, "", "  ")
		fmt.Printf("Diagnósticos (%d):\n%s\n", len(allDiags), encoded)
		os.Exit(2)
	}

	scenes, err := emit.EmitScenes(prog)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	fmt.Println("Escenas .katc:")
	for _, scene := range scenes {
		data, err := emit.MarshalKatc(scene)
		if err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		fmt.Printf("%s: %s\n", scene.SceneID, data)
		if *out != "" {
			path := filepath.Join(*out, "history", scene.SceneID+".katc")
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				fmt.Fprintln(os.Stderr, "error:", err)
				os.Exit(1)
			}
			if err := os.WriteFile(path, data, 0o644); err != nil {
				fmt.Fprintln(os.Stderr, "error:", err)
				os.Exit(1)
			}
		}
	}

	manifest, err := emit.EmitManifest(prog, *entry)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
	manifestData, err := emit.MarshalManifest(manifest)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
	fmt.Printf("\nstory-manifest.json:\n%s\n", manifestData)

	types := emit.EmitTypes(prog)
	fmt.Printf("\ntypes/kataru.types.d.ts:\n%s\n", types)

	if *out != "" {
		if err := os.WriteFile(filepath.Join(*out, "story-manifest.json"), manifestData, 0o644); err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		typesPath := filepath.Join(*out, "types", "kataru.types.d.ts")
		if err := os.MkdirAll(filepath.Dir(typesPath), 0o755); err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		if err := os.WriteFile(typesPath, []byte(types), 0o644); err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
	}
}
