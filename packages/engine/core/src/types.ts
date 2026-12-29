// Tipos compartidos del runtime @kataru/core, alineados con docs/contract.md
// y con los emisores de kataru-compiler (internal/emit).

export type KataruPrimitive = string | number | boolean;

export type KataruVar<T extends KataruPrimitive = KataruPrimitive> = {
  readonly get: () => T;
  readonly set: (newValue: T) => void;
};

export type KatcBinaryOp =
  | "||"
  | "&&"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "+"
  | "-"
  | "*"
  | "/" 
  | "%";

export type KatcExpr =
  | ["lit", number | boolean]
  | ["str", number]
  | ["var", number]
  | ["ext", number]
  | ["un", "!" | "-", KatcExpr]
  | ["bin", KatcBinaryOp, KatcExpr, KatcExpr];

export type KatcChoiceOption = [idxText: number, condExpr: KatcExpr | null, targetIp: number];

export type KatcInstruction =
  | [1, number, number]
  | [2, number, KatcExpr[]]
  | [3, number]
  | [4, KatcExpr, number]
  | [5, KatcChoiceOption[]]
  | [6, number];

export type KatcScene = {
  sceneId: string;
  strings: string[];
  instructions: KatcInstruction[];
};

export type CharacterEntry = {
  name: string;
  props: Record<string, KataruPrimitive>;
};

export type AssetType = "image" | "video" | "audio";

export type AssetEntry = {
  type: AssetType;
  path: string;
};

export type GraphEntry = {
  url: string;
  nextScenes: string[];
};

export type RawStoreState = Record<string, Record<string, KataruPrimitive>>;

export type StoryManifest = {
  entrySceneId: string;
  defaultVariables: RawStoreState;
  characters: Record<string, CharacterEntry>;
  assets: Record<string, AssetEntry>;
  graph: Record<string, GraphEntry>;
};

export type StoreChangeEvent =
  | {
      kind: "set";
      sceneId: string;
      varName: string;
      qualifiedName: string;
      value: KataruPrimitive;
      previousValue: KataruPrimitive;
    }
  | { kind: "reset" };

export type SceneVarsProxy = Readonly<
  Record<string, Readonly<Record<string, KataruVar<KataruPrimitive>>>>
>;
