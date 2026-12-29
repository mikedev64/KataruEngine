package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/checker"
	"kataru-compiler/internal/diagnostic"
	"kataru-compiler/internal/emit"
	"kataru-compiler/internal/parser"
)

// Códigos de diagnóstico propios de la CLI.
const (
	codeIOError      = "E_IO_ERROR"
	codeNoInputFiles = "E_NO_INPUT_FILES"
	codeEmitError    = "E_EMIT_ERROR"
)

// jsonResult es el contrato de salida con --json.
type jsonResult struct {
	OK          bool                    `json:"ok"`
	Diagnostics []diagnostic.Diagnostic `json:"diagnostics"`
	Scenes      []string                `json:"scenes"`
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// wantsJSON detecta el modo máquina antes de parsear flags, para garantizar que
// incluso un flag inválido responda con JSON válido.
func wantsJSON(args []string) bool {
	for _, a := range args {
		if a == "--json" || a == "-json" {
			return true
		}
		if strings.HasPrefix(a, "--json=") && a != "--json=false" {
			return true
		}
		if strings.HasPrefix(a, "-json=") && a != "-json=false" {
			return true
		}
	}
	return false
}

func run(args []string, stdout, stderr io.Writer) int {
	jsonMode := wantsJSON(args)

	fs := flag.NewFlagSet("kataru-compiler", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	var (
		inDir     = fs.String("in", "", "directorio con guiones .kat")
		outDir    = fs.String("out", "", "directorio de salida (.katc y story-manifest.json)")
		typesFile = fs.String("types", "", "archivo de salida kataru.types.d.ts")
		rootDir   = fs.String("root", "", "directorio raíz para validar @asset en disco")
		entry     = fs.String("entry", "", "escena de entrada para story-manifest.json")
		jsonFlag  = fs.Bool("json", false, "salida JSON por stdout")
	)

	if err := fs.Parse(args); err != nil {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			cliError(codeIOError, fmt.Sprintf("argumentos inválidos: %v", err)),
		}, nil)
	}
	jsonMode = jsonMode || *jsonFlag

	if *inDir == "" {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			cliError(codeIOError, "falta el flag obligatorio --in <dir>"),
		}, nil)
	}

	info, err := os.Stat(*inDir)
	if err != nil {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			fileError(*inDir, codeIOError, fmt.Sprintf("no se puede acceder al directorio --in %q: %v", *inDir, err)),
		}, nil)
	}
	if !info.IsDir() {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			fileError(*inDir, codeIOError, fmt.Sprintf("--in %q no es un directorio", *inDir)),
		}, nil)
	}

	files, err := collectKatFiles(*inDir)
	if err != nil {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			fileError(*inDir, codeIOError, fmt.Sprintf("error al recorrer %q: %v", *inDir, err)),
		}, nil)
	}
	if len(files) == 0 {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			fileError(*inDir, codeNoInputFiles, fmt.Sprintf("no se encontraron archivos .kat en %q", *inDir)),
		}, nil)
	}

	parsed := make([]*ast.File, 0, len(files))
	parseDiags := make([]diagnostic.Diagnostic, 0)
	for _, path := range files {
		slashPath := filepath.ToSlash(path)
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			parseDiags = append(parseDiags, diagnostic.NewError(
				slashPath, 1, 1, codeIOError,
				fmt.Sprintf("no se puede leer el archivo: %v", readErr)))
			continue
		}
		file, diags := parser.Parse(slashPath, string(data))
		parsed = append(parsed, file)
		parseDiags = append(parseDiags, diags...)
	}
	if len(parseDiags) > 0 {
		// No ejecutar el checker con AST parciales ni escribir salidas.
		return finish(stdout, stderr, jsonMode, parseDiags, nil)
	}

	prog, checkDiags := checker.Check(parsed, checker.Options{Root: *rootDir})
	if len(checkDiags) > 0 {
		return finish(stdout, stderr, jsonMode, checkDiags, nil)
	}

	// Emitir todo en memoria antes de escribir en disco.
	katcScenes, err := emit.EmitScenes(prog)
	if err != nil {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			cliError(codeEmitError, fmt.Sprintf("error al emitir .katc: %v", err)),
		}, nil)
	}
	katcData := make([][]byte, len(katcScenes))
	sceneIDs := make([]string, 0, len(katcScenes))
	for i, scene := range katcScenes {
		data, err := emit.MarshalKatc(scene)
		if err != nil {
			return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
				cliError(codeEmitError, fmt.Sprintf("error al serializar la escena %q: %v", scene.SceneID, err)),
			}, nil)
		}
		katcData[i] = data
		sceneIDs = append(sceneIDs, scene.SceneID)
	}
	sort.Strings(sceneIDs)

	manifest, err := emit.EmitManifest(prog, *entry)
	if err != nil {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			cliError(codeEmitError, err.Error()),
		}, nil)
	}
	manifestData, err := emit.MarshalManifest(manifest)
	if err != nil {
		return finish(stdout, stderr, jsonMode, []diagnostic.Diagnostic{
			cliError(codeEmitError, fmt.Sprintf("error al serializar story-manifest.json: %v", err)),
		}, nil)
	}
	typesContent := emit.EmitTypes(prog)

	writeDiags := make([]diagnostic.Diagnostic, 0)

	if *outDir != "" {
		if err := os.MkdirAll(*outDir, 0o755); err != nil {
			writeDiags = append(writeDiags, fileError(*outDir, codeIOError,
				fmt.Sprintf("no se puede crear el directorio --out %q: %v", *outDir, err)))
		} else {
			for i, scene := range katcScenes {
				target := filepath.Join(*outDir, scene.SceneID+".katc")
				if err := os.WriteFile(target, katcData[i], 0o644); err != nil {
					writeDiags = append(writeDiags, fileError(target, codeIOError,
						fmt.Sprintf("no se puede escribir %q: %v", target, err)))
				}
			}
			manifestPath := filepath.Join(*outDir, "story-manifest.json")
			if err := os.WriteFile(manifestPath, manifestData, 0o644); err != nil {
				writeDiags = append(writeDiags, fileError(manifestPath, codeIOError,
					fmt.Sprintf("no se puede escribir %q: %v", manifestPath, err)))
			}
		}
	}

	if *typesFile != "" {
		parent := filepath.Dir(*typesFile)
		if err := os.MkdirAll(parent, 0o755); err != nil {
			writeDiags = append(writeDiags, fileError(*typesFile, codeIOError,
				fmt.Sprintf("no se puede crear el directorio de --types %q: %v", parent, err)))
		} else if err := os.WriteFile(*typesFile, []byte(typesContent), 0o644); err != nil {
			writeDiags = append(writeDiags, fileError(*typesFile, codeIOError,
				fmt.Sprintf("no se puede escribir %q: %v", *typesFile, err)))
		}
	}

	if len(writeDiags) > 0 {
		return finish(stdout, stderr, jsonMode, writeDiags, nil)
	}
	return finish(stdout, stderr, jsonMode, nil, sceneIDs)
}

// collectKatFiles recorre dir de forma recursiva y devuelve los .kat ordenados.
func collectKatFiles(dir string) ([]string, error) {
	files := make([]string, 0)
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		if filepath.Ext(d.Name()) == ".kat" {
			files = append(files, path)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(files)
	return files, nil
}

// cliError crea un diagnóstico para un error de flags/CLI.
func cliError(code, msg string) diagnostic.Diagnostic {
	return diagnostic.NewError("<cli>", 1, 1, code, msg)
}

// fileError crea un diagnóstico asociado a una ruta.
func fileError(path, code, msg string) diagnostic.Diagnostic {
	file := path
	if file == "" {
		file = "<cli>"
	}
	return diagnostic.NewError(filepath.ToSlash(file), 1, 1, code, msg)
}

func normalizeDiagnostics(diags []diagnostic.Diagnostic) []diagnostic.Diagnostic {
	out := make([]diagnostic.Diagnostic, 0, len(diags))
	for _, d := range diags {
		if d.File != "" {
			d.File = filepath.ToSlash(d.File)
		}
		out = append(out, d)
	}
	return out
}

// finish imprime la salida final y devuelve el código de salida.
func finish(stdout, stderr io.Writer, jsonMode bool, diags []diagnostic.Diagnostic, scenes []string) int {
	diags = normalizeDiagnostics(diags)
	ok := len(diags) == 0
	if !ok {
		scenes = nil
	}
	if scenes == nil {
		scenes = make([]string, 0)
	}
	sort.Strings(scenes)

	if jsonMode {
		res := jsonResult{
			OK:          ok,
			Diagnostics: diags,
			Scenes:      scenes,
		}
		enc := json.NewEncoder(stdout)
		enc.SetEscapeHTML(false)
		if err := enc.Encode(res); err != nil {
			fmt.Fprintf(stderr, "error al serializar la salida JSON: %v\n", err)
			return 1
		}
	} else {
		for _, d := range diags {
			fmt.Fprintf(stderr, "%s:%d:%d [%s] %s\n", d.File, d.Line, d.Column, d.Code, d.Message)
		}
	}

	if ok {
		return 0
	}
	return 1
}
