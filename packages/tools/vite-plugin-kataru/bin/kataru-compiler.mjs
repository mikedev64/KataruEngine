#!/usr/bin/env node
// Wrapper CLI ESM del compilador Go de Kataru.
// Prioridad: KATARU_COMPILER_PATH -> binario empaquetado -> kataru-compiler en PATH.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const binName =
  process.platform === "win32" ? "kataru-compiler.exe" : "kataru-compiler";

function isExecutableFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveBinary() {
  const envPath = process.env.KATARU_COMPILER_PATH;
  if (envPath !== undefined && envPath.length > 0) {
    return envPath;
  }

  const packaged = path.join(
    scriptDir,
    `${process.platform}-${process.arch}`,
    binName,
  );
  if (isExecutableFile(packaged)) {
    return packaged;
  }

  return binName;
}

const binaryPath = resolveBinary();
const result = spawnSync(binaryPath, process.argv.slice(2), {
  stdio: "inherit",
});

if (result.error !== undefined) {
  const code = result.error.code;
  if (code === "ENOENT") {
    console.error(
      `[kataru-compiler] No se encontró el binario para ${process.platform}-${process.arch}. ` +
        `Reinstala @kataru/vite-plugin para tu plataforma o define KATARU_COMPILER_PATH con la ruta al binario.`,
    );
  } else {
    console.error(
      `[kataru-compiler] No se pudo ejecutar el binario: ${result.error.message}`,
    );
  }
  process.exit(1);
}

if (result.signal !== null && result.signal !== undefined) {
  process.kill(process.pid, result.signal);
}

process.exit(result.status ?? 1);
