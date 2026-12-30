import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(scriptDir, "..");
const compilerSourceDir = path.resolve(
  packageDir,
  "..",
  "..",
  "..",
  "libraries",
  "kataru-compiler",
);

const binName =
  process.platform === "win32" ? "kataru-compiler.exe" : "kataru-compiler";
const outDir = path.join(
  packageDir,
  "bin",
  `${process.platform}-${process.arch}`,
);
const outFile = path.join(outDir, binName);

if (!fs.existsSync(compilerSourceDir)) {
  console.error(
    `[kataru] No existe el directorio del compilador Go: ${compilerSourceDir}`,
  );
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

try {
  execFileSync("go", ["build", "-o", outFile, "./cmd/kataru-compiler"], {
    cwd: compilerSourceDir,
    stdio: "inherit",
  });
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(
    `[kataru] No se pudo compilar el binario Go en ${outFile}: ${detail}`,
  );
  process.exit(1);
}

if (process.platform !== "win32") {
  fs.chmodSync(outFile, 0o755);
}

console.log(`[kataru] Binario Go generado en ${outFile}`);
