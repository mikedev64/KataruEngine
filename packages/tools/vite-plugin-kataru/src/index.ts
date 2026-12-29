export { kataruVitePlugin } from "./plugin";
export { formatDiagnostic, formatDiagnostics } from "./diagnostics";
export {
  resolveCompilerBinary,
  runCompiler,
  writeFileIfChanged,
} from "./compiler-bridge";
export type { RunCompilerParams, RunCompilerOutput } from "./compiler-bridge";
export type {
  CompilerCliResult,
  KatDiagnostic,
  KataruDiagnosticsPayload,
  KataruPluginOptions,
  KataruUpdatePayload,
} from "./types";
