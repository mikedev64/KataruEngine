// Tipos alineados con cmd/kataru-compiler (main.go) e internal/diagnostic (diagnostic.go).

export type KatDiagnostic = {
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
  severity: string;
  snippet?: string;
  hint?: string;
};

export type CompilerCliResult = {
  ok: boolean;
  diagnostics: KatDiagnostic[];
  scenes: string[];
};

export type KataruPluginOptions = {
  scriptsDir?: string;
  typesOut?: string;
  historyDir?: string;
  rootDir?: string;
  entryScene?: string;
  compilerPath?: string;
  compilerSourceDir?: string;
};

export type KataruUpdatePayload = {
  scenes: string[];
  manifestChanged: boolean;
  timestamp: number;
};

export type KataruDiagnosticsPayload = {
  diagnostics: KatDiagnostic[];
  formatted: string[];
};
