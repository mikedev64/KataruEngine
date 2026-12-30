import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CompilerCliResult,
  KatDiagnostic,
  KataruPluginOptions,
} from "./types.js";

export type RunCompilerParams = {
  options: KataruPluginOptions;
  projectRoot: string;
  scriptsDir: string;
  typesOut?: string;
};

export type RunCompilerOutput = {
  result: CompilerCliResult;
  artifacts: Map<string, string>;
  typesContent: string | null;
};

type ExecError = Error & {
  code?: string | number | null;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
};

const buildCache = new Map<string, Promise<string>>();

function toText(value: string | Buffer | undefined): string {
  if (value === undefined) {
    return "";
  }
  return typeof value === "string" ? value : value.toString("utf8");
}

function execFileAsync(
  file: string,
  args: readonly string[],
  cwd?: string,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        cwd,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          const enriched = error as unknown as ExecError;
          enriched.stdout = stdout;
          enriched.stderr = stderr;
          reject(enriched);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

async function assertFileExists(filePath: string, label: string): Promise<void> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`${label} no existe: ${filePath}`);
    }
    throw error;
  }
  if (!stat.isFile()) {
    throw new Error(`${label} no es un archivo: ${filePath}`);
  }
}

async function pathExists(candidate: string): Promise<boolean> {
  try {
    await fs.stat(candidate);
    return true;
  } catch {
    return false;
  }
}

async function resolvePackagedBinary(): Promise<string | undefined> {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const binName =
    process.platform === "win32" ? "kataru-compiler.exe" : "kataru-compiler";
  const candidate = path.resolve(
    moduleDir,
    "..",
    "bin",
    `${process.platform}-${process.arch}`,
    binName,
  );
  try {
    const stat = await fs.stat(candidate);
    if (stat.isFile()) {
      return candidate;
    }
  } catch {
    // Sin binario empaquetado para esta plataforma.
  }
  return undefined;
}

async function buildCompiler(sourceDir: string): Promise<string> {
  const binName = `kataru-compiler-${shortHash(sourceDir)}${process.platform === "win32" ? ".exe" : ""}`;
  const binPath = path.join(os.tmpdir(), binName);
  try {
    await execFileAsync(
      "go",
      ["build", "-o", binPath, "./cmd/kataru-compiler"],
      sourceDir,
    );
  } catch (error) {
    const execError = error as ExecError;
    const stderr = toText(execError.stderr).trim();
    const detail = stderr.length > 0 ? stderr : execError.message;
    throw new Error(
      `No se pudo compilar kataru-compiler en "${sourceDir}": ${detail}`,
    );
  }
  return binPath;
}

export async function resolveCompilerBinary(
  options: KataruPluginOptions,
  projectRoot: string,
): Promise<string> {
  const root = path.resolve(projectRoot);

  if (options.compilerPath !== undefined && options.compilerPath.length > 0) {
    const resolved = path.isAbsolute(options.compilerPath)
      ? options.compilerPath
      : path.resolve(root, options.compilerPath);
    await assertFileExists(resolved, "compilerPath");
    return resolved;
  }

  const envPath = process.env.KATARU_COMPILER_PATH;
  if (envPath !== undefined && envPath.length > 0) {
    const resolved = path.isAbsolute(envPath)
      ? envPath
      : path.resolve(root, envPath);
    await assertFileExists(resolved, "KATARU_COMPILER_PATH");
    return resolved;
  }

  const packaged = await resolvePackagedBinary();
  if (packaged !== undefined) {
    return packaged;
  }

  if (
    options.compilerSourceDir !== undefined &&
    options.compilerSourceDir.length > 0
  ) {
    const sourceDir = path.isAbsolute(options.compilerSourceDir)
      ? options.compilerSourceDir
      : path.resolve(root, options.compilerSourceDir);
    if (await pathExists(sourceDir)) {
      const cacheKey = path.resolve(sourceDir);
      let promise = buildCache.get(cacheKey);
      if (promise === undefined) {
        promise = buildCompiler(cacheKey).catch((error: unknown) => {
          buildCache.delete(cacheKey);
          throw error;
        });
        buildCache.set(cacheKey, promise);
      }
      return promise;
    }
  }

  try {
    await execFileAsync("kataru-compiler", ["--json"], root);
  } catch (error) {
    const execError = error as ExecError;
    if (execError.code === "ENOENT") {
      throw new Error(
        "No se encontró el binario kataru-compiler: define compilerPath, KATARU_COMPILER_PATH o compila libraries/kataru-compiler",
      );
    }
  }
  return "kataru-compiler";
}

function isCliResult(value: unknown): value is CompilerCliResult {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as {
    ok?: unknown;
    diagnostics?: unknown;
    scenes?: unknown;
  };
  return (
    typeof candidate.ok === "boolean" &&
    Array.isArray(candidate.diagnostics) &&
    Array.isArray(candidate.scenes)
  );
}

export async function runCompiler(
  params: RunCompilerParams,
): Promise<RunCompilerOutput> {
  const projectRoot = path.resolve(params.projectRoot);
  const inDir = path.isAbsolute(params.scriptsDir)
    ? params.scriptsDir
    : path.resolve(projectRoot, params.scriptsDir);

  const typesRequested =
    params.typesOut !== undefined && params.typesOut.trim().length > 0;

  let rootDir: string | undefined;
  if (
    params.options.rootDir !== undefined &&
    params.options.rootDir.length > 0
  ) {
    rootDir = path.isAbsolute(params.options.rootDir)
      ? params.options.rootDir
      : path.resolve(projectRoot, params.options.rootDir);
  }
  const entryScene =
    params.options.entryScene !== undefined &&
    params.options.entryScene.length > 0
      ? params.options.entryScene
      : undefined;

  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "kataru-build-"));
  try {
    const tmpOut = path.join(tmpBase, "out");
    const tmpTypes = path.join(tmpBase, "types", "kataru.types.d.ts");
    const args = ["--in", inDir, "--out", tmpOut, "--json"];
    if (typesRequested) {
      args.push("--types", tmpTypes);
    }
    if (rootDir !== undefined) {
      args.push("--root", rootDir);
    }
    if (entryScene !== undefined) {
      args.push("--entry", entryScene);
    }

    const compiler = await resolveCompilerBinary(params.options, projectRoot);

    let stdout = "";
    let stderr = "";
    try {
      const executed = await execFileAsync(compiler, args, projectRoot);
      stdout = executed.stdout;
      stderr = executed.stderr;
    } catch (error) {
      const execError = error as ExecError;
      if (execError.code === "ENOENT") {
        throw new Error(
          `No se pudo ejecutar kataru-compiler ("${compiler}"): binario no encontrado (ENOENT)`,
        );
      }
      stdout = toText(execError.stdout);
      stderr = toText(execError.stderr);
      if (stdout.trim().length === 0) {
        throw new Error(
          `kataru-compiler terminó con error (código ${String(execError.code ?? "desconocido")}) sin salida JSON: ${stderr.trim() || execError.message}`,
        );
      }
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout) as unknown;
    } catch (error) {
      throw new Error(
        `Salida JSON inválida de kataru-compiler: ${error instanceof Error ? error.message : String(error)}${stderr.trim().length > 0 ? ` (stderr: ${stderr.trim()})` : ""}`,
      );
    }

    if (!isCliResult(parsed)) {
      throw new Error(
        "Salida JSON de kataru-compiler con forma inesperada (se esperaba { ok, diagnostics, scenes })",
      );
    }

    const result: CompilerCliResult = {
      ok: parsed.ok,
      diagnostics: parsed.diagnostics as KatDiagnostic[],
      scenes: parsed.scenes as string[],
    };

    const artifacts = new Map<string, string>();
    let typesContent: string | null = null;

    if (result.ok) {
      const names = await fs.readdir(tmpOut);
      names.sort();
      for (const name of names) {
        if (name.endsWith(".katc") || name === "story-manifest.json") {
          const content = await fs.readFile(path.join(tmpOut, name), "utf8");
          artifacts.set(name, content);
        }
      }
      if (typesRequested) {
        typesContent = await fs.readFile(tmpTypes, "utf8");
      }
    }

    return { result, artifacts, typesContent };
  } finally {
    await fs.rm(tmpBase, { recursive: true, force: true });
  }
}

export async function writeFileIfChanged(
  targetPath: string,
  content: string,
): Promise<boolean> {
  try {
    const existing = await fs.readFile(targetPath, "utf8");
    if (existing === content) {
      return false;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, content, "utf8");
  return true;
}
