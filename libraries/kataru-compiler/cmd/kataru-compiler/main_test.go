package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"kataru-compiler/internal/diagnostic"
)

const fixtureDir = "../../../../tests/fixtures/basic"

type cliResult struct {
	OK          bool                    `json:"ok"`
	Diagnostics []diagnostic.Diagnostic `json:"diagnostics"`
	Scenes      []string                `json:"scenes"`
}

func runCLI(args ...string) (int, string, string) {
	var stdout, stderr bytes.Buffer
	code := run(args, &stdout, &stderr)
	return code, stdout.String(), stderr.String()
}

func decodeJSON(t *testing.T, stdout string) cliResult {
	t.Helper()
	if strings.TrimSpace(stdout) == "" {
		t.Fatal("stdout vacío: se esperaba JSON válido")
	}
	var res cliResult
	if err := json.Unmarshal([]byte(stdout), &res); err != nil {
		t.Fatalf("stdout no es JSON válido: %v\nsalida: %s", err, stdout)
	}
	return res
}

func hasCode(diags []diagnostic.Diagnostic, code string) bool {
	for _, d := range diags {
		if d.Code == code {
			return true
		}
	}
	return false
}

func copyFixtures(t *testing.T, dir string) {
	t.Helper()
	for _, name := range []string{"intro.kat", "creditos.kat"} {
		data, err := os.ReadFile(filepath.Join(fixtureDir, name))
		if err != nil {
			t.Fatalf("leer fixture %s: %v", name, err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			t.Fatalf("copiar fixture %s: %v", name, err)
		}
	}
}

func TestGoldenEndToEnd(t *testing.T) {
	outDir := filepath.Join(t.TempDir(), "out")
	typesFile := filepath.Join(t.TempDir(), "types", "kataru.types.d.ts")

	code, stdout, stderr := runCLI("--in", fixtureDir, "--out", outDir, "--types", typesFile, "--json")
	if code != 0 {
		t.Fatalf("código = %d, quiero 0; stderr=%q stdout=%s", code, stderr, stdout)
	}
	if stderr != "" {
		t.Fatalf("stderr debe estar vacío en éxito, fue %q", stderr)
	}

	res := decodeJSON(t, stdout)
	if !res.OK {
		t.Fatalf("ok = false; diagnostics = %+v", res.Diagnostics)
	}
	if res.Diagnostics == nil || len(res.Diagnostics) != 0 {
		t.Fatalf("diagnostics = %#v, quiero [] no nulo", res.Diagnostics)
	}
	if res.Scenes == nil {
		t.Fatal("scenes no debe ser null")
	}
	if !reflect.DeepEqual(res.Scenes, []string{"creditos", "intro"}) {
		t.Fatalf("scenes = %v, quiero [creditos intro]", res.Scenes)
	}

	want, err := os.ReadFile(filepath.Join(fixtureDir, "intro.katc"))
	if err != nil {
		t.Fatalf("leer fixture intro.katc: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(outDir, "intro.katc"))
	if err != nil {
		t.Fatalf("leer intro.katc generado: %v", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("intro.katc no coincide con el fixture dorado\n got: %s\nwant: %s", got, want)
	}

	creditosData, err := os.ReadFile(filepath.Join(outDir, "creditos.katc"))
	if err != nil {
		t.Fatalf("leer creditos.katc: %v", err)
	}
	var creditos struct {
		SceneID      string   `json:"sceneId"`
		Strings      []string `json:"strings"`
		Instructions []any    `json:"instructions"`
	}
	if err := json.Unmarshal(creditosData, &creditos); err != nil {
		t.Fatalf("creditos.katc no es JSON válido: %v", err)
	}
	if creditos.SceneID != "creditos" {
		t.Fatalf("creditos.katc sceneId = %q, quiero creditos", creditos.SceneID)
	}
	if creditos.Strings == nil || creditos.Instructions == nil {
		t.Fatalf("creditos.katc tiene slices nulos: %s", creditosData)
	}

	manifestData, err := os.ReadFile(filepath.Join(outDir, "story-manifest.json"))
	if err != nil {
		t.Fatalf("leer story-manifest.json: %v", err)
	}
	var manifest map[string]any
	if err := json.Unmarshal(manifestData, &manifest); err != nil {
		t.Fatalf("story-manifest.json no es JSON válido: %v", err)
	}
	if manifest["entrySceneId"] != "intro" {
		t.Fatalf("entrySceneId = %v, quiero intro", manifest["entrySceneId"])
	}
	graph, ok := manifest["graph"].(map[string]any)
	if !ok {
		t.Fatalf("manifest.graph inválido: %#v", manifest["graph"])
	}
	if graph["intro"] == nil || graph["creditos"] == nil {
		t.Fatalf("manifest.graph debe incluir intro y creditos: %#v", graph)
	}

	dtsData, err := os.ReadFile(typesFile)
	if err != nil {
		t.Fatalf("leer kataru.types.d.ts: %v", err)
	}
	dts := string(dtsData)
	for _, token := range []string{"export {};", "readonly scene: KataruSceneRegistry;"} {
		if !strings.Contains(dts, token) {
			t.Fatalf("kataru.types.d.ts debe contener %q", token)
		}
	}
	if strings.Contains(dts, "props.scenes") || strings.Contains(dts, "readonly scenes") {
		t.Fatal("kataru.types.d.ts no debe usar props.scenes")
	}
}

func TestRootFlagAssetValidation(t *testing.T) {
	t.Run("asset existente", func(t *testing.T) {
		root := t.TempDir()
		copyFixtures(t, root)
		assetPath := filepath.Join(root, "assets", "bg", "estudio.webp")
		if err := os.MkdirAll(filepath.Dir(assetPath), 0o755); err != nil {
			t.Fatalf("crear directorio de asset: %v", err)
		}
		if err := os.WriteFile(assetPath, []byte("fake-webp"), 0o644); err != nil {
			t.Fatalf("crear asset: %v", err)
		}

		outDir := filepath.Join(t.TempDir(), "out")
		typesFile := filepath.Join(t.TempDir(), "types", "kataru.types.d.ts")
		code, stdout, stderr := runCLI("--in", root, "--root", root, "--out", outDir, "--types", typesFile, "--json")
		if code != 0 {
			t.Fatalf("código = %d, quiero 0; stderr=%q stdout=%s", code, stderr, stdout)
		}
		res := decodeJSON(t, stdout)
		if !res.OK {
			t.Fatalf("ok = false; diagnostics = %+v", res.Diagnostics)
		}
		if _, err := os.Stat(filepath.Join(outDir, "intro.katc")); err != nil {
			t.Fatalf("intro.katc no escrito: %v", err)
		}
		if _, err := os.Stat(typesFile); err != nil {
			t.Fatalf("kataru.types.d.ts no escrito: %v", err)
		}
	})

	t.Run("asset faltante", func(t *testing.T) {
		root := t.TempDir()
		copyFixtures(t, root)
		outDir := filepath.Join(t.TempDir(), "out")
		typesFile := filepath.Join(t.TempDir(), "types", "kataru.types.d.ts")

		code, stdout, stderr := runCLI("--in", root, "--root", root, "--out", outDir, "--types", typesFile, "--json")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1; stderr=%q stdout=%s", code, stderr, stdout)
		}
		res := decodeJSON(t, stdout)
		if res.OK {
			t.Fatal("ok = true, quiero false")
		}
		if res.Scenes == nil || len(res.Scenes) != 0 {
			t.Fatalf("scenes = %#v, quiero [] no nulo", res.Scenes)
		}
		if !hasCode(res.Diagnostics, "E_ASSET_NOT_FOUND") {
			t.Fatalf("diagnostics = %+v, quiero E_ASSET_NOT_FOUND", res.Diagnostics)
		}
		if _, err := os.Stat(outDir); !os.IsNotExist(err) {
			t.Fatalf("--out no debe crearse tras error semántico: err=%v", err)
		}
		if _, err := os.Stat(typesFile); !os.IsNotExist(err) {
			t.Fatalf("--types no debe crearse tras error semántico: err=%v", err)
		}
	})
}

func TestEntryFlag(t *testing.T) {
	t.Run("entrada creditos", func(t *testing.T) {
		outDir := filepath.Join(t.TempDir(), "out")
		code, stdout, stderr := runCLI("--in", fixtureDir, "--out", outDir, "--entry", "creditos", "--json")
		if code != 0 {
			t.Fatalf("código = %d, quiero 0; stderr=%q stdout=%s", code, stderr, stdout)
		}
		res := decodeJSON(t, stdout)
		if !res.OK {
			t.Fatalf("ok = false; diagnostics = %+v", res.Diagnostics)
		}
		data, err := os.ReadFile(filepath.Join(outDir, "story-manifest.json"))
		if err != nil {
			t.Fatalf("leer manifest: %v", err)
		}
		var manifest map[string]any
		if err := json.Unmarshal(data, &manifest); err != nil {
			t.Fatalf("manifest inválido: %v", err)
		}
		if manifest["entrySceneId"] != "creditos" {
			t.Fatalf("entrySceneId = %v, quiero creditos", manifest["entrySceneId"])
		}
	})

	t.Run("entrada inexistente", func(t *testing.T) {
		outDir := filepath.Join(t.TempDir(), "out")
		typesFile := filepath.Join(t.TempDir(), "types", "kataru.types.d.ts")
		code, stdout, stderr := runCLI("--in", fixtureDir, "--out", outDir, "--types", typesFile, "--entry", "no_existe", "--json")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1; stderr=%q stdout=%s", code, stderr, stdout)
		}
		res := decodeJSON(t, stdout)
		if res.OK {
			t.Fatal("ok = true, quiero false")
		}
		if res.Scenes == nil || len(res.Scenes) != 0 {
			t.Fatalf("scenes = %#v, quiero [] no nulo", res.Scenes)
		}
		if !hasCode(res.Diagnostics, codeEmitError) {
			t.Fatalf("diagnostics = %+v, quiero %s", res.Diagnostics, codeEmitError)
		}
		if _, err := os.Stat(outDir); !os.IsNotExist(err) {
			t.Fatalf("--out no debe crearse si falla el emisor: err=%v", err)
		}
		if _, err := os.Stat(typesFile); !os.IsNotExist(err) {
			t.Fatalf("--types no debe crearse si falla el emisor: err=%v", err)
		}
	})
}

func TestParseErrorSkipsCheckerAndWrites(t *testing.T) {
	tmp := t.TempDir()
	src := "@scene rota {\n    lucia: \"Hola\"\n" // sin '}' de cierre
	if err := os.WriteFile(filepath.Join(tmp, "rota.kat"), []byte(src), 0o644); err != nil {
		t.Fatalf("escribir .kat: %v", err)
	}

	outDir := filepath.Join(tmp, "out")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatalf("crear out: %v", err)
	}
	sentinel := filepath.Join(outDir, "viejo.katc")
	if err := os.WriteFile(sentinel, []byte("OLD"), 0o644); err != nil {
		t.Fatalf("crear sentinel: %v", err)
	}
	typesFile := filepath.Join(tmp, "types", "kataru.types.d.ts")

	code, stdout, stderr := runCLI("--in", tmp, "--out", outDir, "--types", typesFile, "--json")
	if code != 1 {
		t.Fatalf("código = %d, quiero 1; stderr=%q stdout=%s", code, stderr, stdout)
	}
	res := decodeJSON(t, stdout)
	if res.OK {
		t.Fatal("ok = true, quiero false")
	}
	if res.Scenes == nil || len(res.Scenes) != 0 {
		t.Fatalf("scenes = %#v, quiero [] no nulo", res.Scenes)
	}
	if len(res.Diagnostics) == 0 {
		t.Fatal("se esperaban diagnósticos de parseo")
	}
	for _, d := range res.Diagnostics {
		if d.Code == "E_UNKNOWN_CHAR" {
			t.Fatalf("el checker no debe ejecutarse tras un error de parseo: %+v", res.Diagnostics)
		}
		if d.Line <= 0 || d.Column <= 0 {
			t.Fatalf("diagnóstico sin línea/columna: %+v", d)
		}
		if strings.Contains(d.File, "\\") {
			t.Fatalf("File debe normalizarse con ToSlash: %q", d.File)
		}
	}

	gotOld, err := os.ReadFile(sentinel)
	if err != nil {
		t.Fatalf("leer sentinel: %v", err)
	}
	if string(gotOld) != "OLD" {
		t.Fatalf("la salida previa fue modificada: %q", gotOld)
	}
	entries, err := os.ReadDir(outDir)
	if err != nil {
		t.Fatalf("leer out: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("no deben escribirse salidas nuevas; entradas = %d", len(entries))
	}
	if _, err := os.Stat(typesFile); !os.IsNotExist(err) {
		t.Fatalf("--types no debe crearse tras error de parseo: err=%v", err)
	}
}

func TestSemanticError(t *testing.T) {
	tmp := t.TempDir()
	src := "@scene rota {\n    lucia: \"Hola\"\n}\n"
	if err := os.WriteFile(filepath.Join(tmp, "rota.kat"), []byte(src), 0o644); err != nil {
		t.Fatalf("escribir .kat: %v", err)
	}
	outDir := filepath.Join(tmp, "out")
	typesFile := filepath.Join(tmp, "types", "kataru.types.d.ts")

	code, stdout, stderr := runCLI("--in", tmp, "--out", outDir, "--types", typesFile, "--json")
	if code != 1 {
		t.Fatalf("código = %d, quiero 1; stderr=%q stdout=%s", code, stderr, stdout)
	}
	res := decodeJSON(t, stdout)
	if res.OK {
		t.Fatal("ok = true, quiero false")
	}
	if res.Scenes == nil || len(res.Scenes) != 0 {
		t.Fatalf("scenes = %#v, quiero [] no nulo", res.Scenes)
	}
	if len(res.Diagnostics) == 0 {
		t.Fatal("se esperaban diagnósticos semánticos")
	}
	d := res.Diagnostics[0]
	if d.Code != "E_UNKNOWN_CHAR" {
		t.Fatalf("code = %q, quiero E_UNKNOWN_CHAR", d.Code)
	}
	if d.Line != 2 || d.Column <= 0 {
		t.Fatalf("posición inesperada: line=%d column=%d", d.Line, d.Column)
	}
	if strings.Contains(stdout, "null") && strings.Contains(stdout, `"scenes":null`) {
		t.Fatalf("scenes no debe ser null: %s", stdout)
	}
	if _, err := os.Stat(outDir); !os.IsNotExist(err) {
		t.Fatalf("--out no debe crearse tras error semántico: err=%v", err)
	}
	if _, err := os.Stat(typesFile); !os.IsNotExist(err) {
		t.Fatalf("--types no debe crearse tras error semántico: err=%v", err)
	}
}

func TestCLIEdgeCases(t *testing.T) {
	t.Run("falta --in", func(t *testing.T) {
		code, stdout, stderr := runCLI("--json")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1", code)
		}
		if stderr != "" {
			t.Fatalf("stderr debe estar vacío con --json, fue %q", stderr)
		}
		if !strings.Contains(stdout, `"scenes":[]`) {
			t.Fatalf("scenes debe serializarse como [] y no null: %s", stdout)
		}
		res := decodeJSON(t, stdout)
		if res.OK || res.Diagnostics == nil || res.Scenes == nil {
			t.Fatalf("json inválido: %s", stdout)
		}
		if len(res.Scenes) != 0 || !hasCode(res.Diagnostics, codeIOError) {
			t.Fatalf("se esperaba E_IO_ERROR y scenes vacío: %+v", res)
		}
	})

	t.Run("directorio inexistente", func(t *testing.T) {
		missing := filepath.Join(t.TempDir(), "no-existe")
		code, stdout, stderr := runCLI("--in", missing, "--json")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1; stderr=%q", code, stderr)
		}
		res := decodeJSON(t, stdout)
		if res.OK || !hasCode(res.Diagnostics, codeIOError) {
			t.Fatalf("se esperaba E_IO_ERROR: %+v", res)
		}
		if res.Scenes == nil || len(res.Scenes) != 0 {
			t.Fatalf("scenes = %#v, quiero [] no nulo", res.Scenes)
		}
	})

	t.Run("directorio sin kat", func(t *testing.T) {
		empty := t.TempDir()
		code, stdout, stderr := runCLI("--in", empty, "--json")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1; stderr=%q", code, stderr)
		}
		res := decodeJSON(t, stdout)
		if res.OK || !hasCode(res.Diagnostics, codeNoInputFiles) {
			t.Fatalf("se esperaba %s: %+v", codeNoInputFiles, res)
		}
		if res.Scenes == nil || len(res.Scenes) != 0 {
			t.Fatalf("scenes = %#v, quiero [] no nulo", res.Scenes)
		}
	})

	t.Run("flag inválido con --json", func(t *testing.T) {
		code, stdout, stderr := runCLI("--json", "--flag-invalido")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1", code)
		}
		if stderr != "" {
			t.Fatalf("stderr debe estar vacío con --json, fue %q", stderr)
		}
		res := decodeJSON(t, stdout)
		if res.OK || res.Diagnostics == nil || res.Scenes == nil {
			t.Fatalf("json inválido: %s", stdout)
		}
		if len(res.Scenes) != 0 || len(res.Diagnostics) == 0 {
			t.Fatalf("se esperaba diagnóstico y scenes vacío: %+v", res)
		}
	})

	t.Run("flag inválido antes de --json", func(t *testing.T) {
		code, stdout, _ := runCLI("--flag-invalido", "--json")
		if code != 1 {
			t.Fatalf("código = %d, quiero 1", code)
		}
		res := decodeJSON(t, stdout)
		if res.OK || res.Scenes == nil || len(res.Scenes) != 0 || len(res.Diagnostics) == 0 {
			t.Fatalf("se esperaba JSON válido con error: %+v", res)
		}
	})

	t.Run("modo texto errores por stderr", func(t *testing.T) {
		code, stdout, stderr := runCLI()
		if code != 1 {
			t.Fatalf("código = %d, quiero 1", code)
		}
		if stdout != "" {
			t.Fatalf("stdout debe estar vacío en modo texto, fue %q", stdout)
		}
		if !strings.Contains(stderr, "[E_IO_ERROR]") || !strings.Contains(stderr, ":1:1 ") {
			t.Fatalf("stderr inesperado: %q", stderr)
		}
	})

	t.Run("modo texto error de parseo", func(t *testing.T) {
		tmp := t.TempDir()
		src := "@scene rota {\n    lucia: \"Hola\"\n"
		if err := os.WriteFile(filepath.Join(tmp, "rota.kat"), []byte(src), 0o644); err != nil {
			t.Fatalf("escribir .kat: %v", err)
		}
		code, stdout, stderr := runCLI("--in", tmp)
		if code != 1 {
			t.Fatalf("código = %d, quiero 1", code)
		}
		if stdout != "" {
			t.Fatalf("stdout debe estar vacío en modo texto, fue %q", stdout)
		}
		if !strings.Contains(stderr, "[E_SYNTAX]") {
			t.Fatalf("stderr debe mostrar el diagnóstico de parseo, fue %q", stderr)
		}
		if !strings.Contains(stderr, "rota.kat:") {
			t.Fatalf("stderr debe incluir file:line:col, fue %q", stderr)
		}
	})
}

func TestRecursiveWalk(t *testing.T) {
	tmp := t.TempDir()
	files := map[string]string{
		"sub/uno.kat":      "@scene uno {\n}\n",
		"sub/deep/dos.kat": "@scene dos {\n}\n",
	}
	for rel, content := range files {
		path := filepath.Join(tmp, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatalf("crear directorio: %v", err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatalf("escribir %s: %v", rel, err)
		}
	}

	code, stdout, stderr := runCLI("--in", tmp, "--json")
	if code != 0 {
		t.Fatalf("código = %d, quiero 0; stderr=%q stdout=%s", code, stderr, stdout)
	}
	res := decodeJSON(t, stdout)
	if !res.OK {
		t.Fatalf("ok = false; diagnostics = %+v", res.Diagnostics)
	}
	if !reflect.DeepEqual(res.Scenes, []string{"dos", "uno"}) {
		t.Fatalf("scenes = %v, quiero [dos uno]", res.Scenes)
	}
}
