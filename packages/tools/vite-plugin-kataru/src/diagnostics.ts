import type { KatDiagnostic } from "./types.js";

export function formatDiagnostic(diag: KatDiagnostic): string {
  let output = `[Kataru] ${diag.severity} [${diag.code}] ${diag.file}:${diag.line}:${diag.column} — ${diag.message}`;
  if (diag.snippet !== undefined && diag.snippet.length > 0) {
    const indented = diag.snippet
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    output += `\n${indented}`;
  }
  if (diag.hint !== undefined && diag.hint.length > 0) {
    output += `\n  hint: ${diag.hint}`;
  }
  return output;
}

export function formatDiagnostics(diags: readonly KatDiagnostic[]): string[] {
  return diags.map((diag) => formatDiagnostic(diag));
}
