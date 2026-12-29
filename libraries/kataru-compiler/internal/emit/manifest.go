package emit

import (
	"fmt"
	"sort"

	"kataru-compiler/internal/ast"
	"kataru-compiler/internal/checker"
)

// StoryManifest es el contenido de story-manifest.json.
type StoryManifest struct {
	EntrySceneID     string                    `json:"entrySceneId"`
	DefaultVariables map[string]map[string]any `json:"defaultVariables"`
	Characters       map[string]CharacterEntry `json:"characters"`
	Assets           map[string]AssetEntry     `json:"assets"`
	Graph            map[string]GraphEntry     `json:"graph"`
}

// CharacterEntry describe un personaje en el manifest.
type CharacterEntry struct {
	Name  string         `json:"name"`
	Props map[string]any `json:"props"`
}

// AssetEntry describe un asset en el manifest.
type AssetEntry struct {
	Type string `json:"type"`
	Path string `json:"path"`
}

// GraphEntry describe el nodo de una escena en el grafo de historia.
type GraphEntry struct {
	URL        string   `json:"url"`
	NextScenes []string `json:"nextScenes"`
}

func literalValue(lit ast.Literal) (any, error) {
	switch n := lit.(type) {
	case *ast.IntLit:
		return n.Value, nil
	case *ast.FloatLit:
		return n.Value, nil
	case *ast.StringLit:
		return n.Value, nil
	case *ast.BoolLit:
		return n.Value, nil
	case nil:
		return nil, fmt.Errorf("literal nil")
	default:
		return nil, fmt.Errorf("literal no soportado %T", lit)
	}
}

// EmitManifest construye story-manifest.json a partir del programa resuelto.
func EmitManifest(prog *checker.Program, entryScene string) (*StoryManifest, error) {
	if prog == nil {
		return nil, fmt.Errorf("programa nil al emitir manifest")
	}

	sceneNames := make([]string, 0, len(prog.Scenes))
	for name := range prog.Scenes {
		sceneNames = append(sceneNames, name)
	}
	sort.Strings(sceneNames)

	entry := entryScene
	if entry != "" {
		if _, ok := prog.Scenes[entry]; !ok {
			return nil, fmt.Errorf("la escena de entrada %q no existe en el programa", entry)
		}
	} else if _, ok := prog.Scenes["intro"]; ok {
		entry = "intro"
	} else if len(sceneNames) > 0 {
		entry = sceneNames[0]
	} else {
		return nil, fmt.Errorf("no hay escenas para elegir entrySceneId")
	}

	m := &StoryManifest{
		EntrySceneID:     entry,
		DefaultVariables: make(map[string]map[string]any),
		Characters:       make(map[string]CharacterEntry, len(prog.Characters)),
		Assets:           make(map[string]AssetEntry, len(prog.Assets)),
		Graph:            make(map[string]GraphEntry, len(prog.Scenes)),
	}

	// defaultVariables: solo escenas con al menos una @variable.
	qnames := make([]string, 0, len(prog.Variables))
	for q := range prog.Variables {
		qnames = append(qnames, q)
	}
	sort.Strings(qnames)
	for _, q := range qnames {
		info := prog.Variables[q]
		if info == nil {
			continue
		}
		var val any
		if info.Decl != nil {
			v, err := literalValue(info.Decl.Value)
			if err != nil {
				return nil, fmt.Errorf("variable %q: %w", q, err)
			}
			val = v
		}
		vars := m.DefaultVariables[info.Scene]
		if vars == nil {
			vars = make(map[string]any)
			m.DefaultVariables[info.Scene] = vars
		}
		vars[info.Name] = val
	}

	// characters
	charNames := make([]string, 0, len(prog.Characters))
	for name := range prog.Characters {
		charNames = append(charNames, name)
	}
	sort.Strings(charNames)
	for _, name := range charNames {
		c := prog.Characters[name]
		entry := CharacterEntry{Props: make(map[string]any)}
		if c != nil {
			entry.Name = c.DisplayName
			for _, prop := range c.Props {
				v, err := literalValue(prop.Value)
				if err != nil {
					return nil, fmt.Errorf("personaje %q, propiedad %q: %w", name, prop.Key, err)
				}
				entry.Props[prop.Key] = v
			}
		}
		m.Characters[name] = entry
	}

	// assets
	assetNames := make([]string, 0, len(prog.Assets))
	for name := range prog.Assets {
		assetNames = append(assetNames, name)
	}
	sort.Strings(assetNames)
	for _, name := range assetNames {
		a := prog.Assets[name]
		entry := AssetEntry{}
		if a != nil {
			entry.Type = a.AssetType
			entry.Path = a.Path
		}
		m.Assets[name] = entry
	}

	// graph
	for _, name := range sceneNames {
		info := prog.Scenes[name]
		next := make([]string, 0)
		if info != nil {
			next = append(next, info.NextScenes...)
			sort.Strings(next)
		}
		m.Graph[name] = GraphEntry{
			URL:        "./history/" + name + ".katc",
			NextScenes: next,
		}
	}

	return m, nil
}

// MarshalManifest serializa el manifest con indentación de 2 espacios y sin escape HTML.
func MarshalManifest(m *StoryManifest) ([]byte, error) {
	if m == nil {
		return nil, fmt.Errorf("manifest nil al serializar")
	}
	out := *m
	if out.DefaultVariables == nil {
		out.DefaultVariables = make(map[string]map[string]any)
	}
	if out.Assets == nil {
		out.Assets = make(map[string]AssetEntry)
	}
	if out.Graph == nil {
		out.Graph = make(map[string]GraphEntry)
	}

	chars := make(map[string]CharacterEntry, len(out.Characters))
	for k, c := range out.Characters {
		if c.Props == nil {
			c.Props = make(map[string]any)
		}
		chars[k] = c
	}
	out.Characters = chars

	graph := make(map[string]GraphEntry, len(out.Graph))
	for k, g := range out.Graph {
		if g.NextScenes == nil {
			g.NextScenes = make([]string, 0)
		}
		graph[k] = g
	}
	out.Graph = graph

	return marshalJSON(out, true)
}
