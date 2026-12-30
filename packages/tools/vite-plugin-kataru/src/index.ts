export { kataruVitePlugin } from "./plugin.js";
export { formatDiagnostic, formatDiagnostics } from "./diagnostics.js";
export {
  resolveCompilerBinary,
  runCompiler,
  writeFileIfChanged,
} from "./compiler-bridge.js";
export type { RunCompilerParams, RunCompilerOutput } from "./compiler-bridge.js";
export type {
  CompilerCliResult,
  KatDiagnostic,
  KataruDiagnosticsPayload,
  KataruPluginOptions,
  KataruUpdatePayload,
} from "./types.js";
