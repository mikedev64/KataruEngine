import * as path from "node:path";
import type { HmrContext, Plugin, ResolvedConfig, ViteDevServer } from "vite";
import { runCompiler, writeFileIfChanged } from "./compiler-bridge.js";
import { formatDiagnostics } from "./diagnostics.js";
import type {
  KatDiagnostic,
  KataruDiagnosticsPayload,
  KataruPluginOptions,
  KataruUpdatePayload,
} from "./types.js";

type CompileMode = "dev" | "build";

type CompileOutcome = {
  ok: boolean;
  diagnostics: KatDiagnostic[];
  formatted: string[];
};

function normalizeHistoryDir(dir: string): string {
  return dir.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function normalizeBase(base: string): string {
  if (base === "" || base === "/") {
    return "";
  }
  const withLeading = base.startsWith("/") ? base : `/${base}`;
  return withLeading.replace(/\/+$/, "");
}

function isInsideDirectory(filePath: string, directory: string): boolean {
  const relative = path.relative(
    path.resolve(directory),
    path.resolve(filePath),
  );
  return (
    relative.length > 0 &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative)
  );
}

export function kataruVitePlugin(userOptions: KataruPluginOptions = {}): Plugin {
  const scriptsDirOption = userOptions.scriptsDir ?? "src/scripts";
  const typesOutOption = userOptions.typesOut ?? "types/kataru.types.d.ts";
  const historyDirOption = userOptions.historyDir ?? "history";
  const normalizedHistoryDir = normalizeHistoryDir(historyDirOption);

  const artifacts = new Map<string, string>();
  let lastDiagnostics: KatDiagnostic[] = [];
  let isBuild = false;
  let base = "/";
  let projectRoot = process.cwd();

  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task, task);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const resolvePaths = (): { absScriptsDir: string; typesOutAbs: string } => {
    const absScriptsDir = path.resolve(projectRoot, scriptsDirOption);
    const typesOutTrim = typesOutOption.trim();
    const typesOutAbs =
      typesOutTrim.length > 0 ? path.resolve(projectRoot, typesOutTrim) : "";
    return { absScriptsDir, typesOutAbs };
  };

  const sendDiagnostics = (
    server: ViteDevServer,
    diagnostics: KatDiagnostic[],
    formatted: string[],
  ): void => {
    const payload: KataruDiagnosticsPayload = { diagnostics, formatted };
    server.ws.send({
      type: "custom",
      event: "kataru:diagnostics",
      data: payload,
    });
  };

  const sendUpdate = (
    server: ViteDevServer,
    payload: KataruUpdatePayload,
  ): void => {
    server.ws.send({ type: "custom", event: "kataru:update", data: payload });
  };

  const doCompile = async (
    mode: CompileMode,
    server?: ViteDevServer,
  ): Promise<CompileOutcome> => {
    const { absScriptsDir, typesOutAbs } = resolvePaths();
    const run = await runCompiler({
      options: userOptions,
      projectRoot,
      scriptsDir: absScriptsDir,
      typesOut: typesOutAbs,
    });

    if (!run.result.ok) {
      lastDiagnostics = run.result.diagnostics;
      const formatted = formatDiagnostics(lastDiagnostics);
      if (mode === "dev" && server !== undefined) {
        if (formatted.length > 0) {
          server.config.logger.error(formatted.join("\n"));
        }
        sendDiagnostics(server, lastDiagnostics, formatted);
      }
      return { ok: false, diagnostics: lastDiagnostics, formatted };
    }

    const previous = new Map(artifacts);
    const changedScenes = new Set<string>();
    for (const [fileName, content] of run.artifacts) {
      if (content === previous.get(fileName)) {
        continue;
      }
      if (fileName.endsWith(".katc")) {
        changedScenes.add(fileName.slice(0, -".katc".length));
      }
    }
    for (const fileName of previous.keys()) {
      if (!run.artifacts.has(fileName) && fileName.endsWith(".katc")) {
        changedScenes.add(fileName.slice(0, -".katc".length));
      }
    }
    const manifestChanged =
      previous.get("story-manifest.json") !==
      run.artifacts.get("story-manifest.json");
    const scenes = Array.from(changedScenes).sort();

    artifacts.clear();
    for (const [fileName, content] of run.artifacts) {
      artifacts.set(fileName, content);
    }

    if (typesOutAbs.length > 0 && run.typesContent !== null) {
      await writeFileIfChanged(typesOutAbs, run.typesContent);
    }

    const hadDiagnostics = lastDiagnostics.length > 0;
    lastDiagnostics = [];

    if (mode === "dev" && server !== undefined) {
      if (hadDiagnostics) {
        sendDiagnostics(server, [], []);
      }
      sendUpdate(server, {
        scenes,
        manifestChanged,
        timestamp: Date.now(),
      });
    }

    return { ok: true, diagnostics: [], formatted: [] };
  };

  const compileAndSync = (
    mode: CompileMode,
    server?: ViteDevServer,
  ): Promise<CompileOutcome> => enqueue(() => doCompile(mode, server));

  return {
    name: "kataru",
    configResolved(config: ResolvedConfig) {
      isBuild = config.command === "build";
      base = config.base || "/";
      projectRoot = config.root;
    },
    async configureServer(server: ViteDevServer) {
      const { absScriptsDir } = resolvePaths();
      const basePrefix = normalizeBase(base);
      const historyPrefix = `${basePrefix}/${normalizedHistoryDir}/`;

      server.middlewares.use((req, res, next) => {
        const method = req.method ?? "";
        if (method !== "GET" && method !== "HEAD") {
          next();
          return;
        }
        const rawUrl = req.url ?? "";
        const queryIndex = rawUrl.indexOf("?");
        const pathname =
          queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
        if (!pathname.startsWith(historyPrefix)) {
          next();
          return;
        }
        const fileName = pathname.slice(historyPrefix.length);
        if (
          fileName.length === 0 ||
          fileName.includes("/") ||
          fileName.includes("\\")
        ) {
          next();
          return;
        }
        const content = artifacts.get(fileName);
        if (content === undefined) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        if (method === "HEAD") {
          res.end();
        } else {
          res.end(content);
        }
      });

      server.watcher.add(absScriptsDir);
      const onKatFileEvent = (file: string): void => {
        if (
          !file.endsWith(".kat") ||
          !isInsideDirectory(file, absScriptsDir)
        ) {
          return;
        }
        void compileAndSync("dev", server).catch((error: unknown) => {
          server.config.logger.error(
            `Error al compilar Kataru tras cambio de archivo .kat: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      };
      server.watcher.on("add", onKatFileEvent);
      server.watcher.on("unlink", onKatFileEvent);

      try {
        await compileAndSync("dev", server);
      } catch (error) {
        server.config.logger.error(
          `Error en la compilación inicial de Kataru: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    async handleHotUpdate(ctx: HmrContext) {
      if (!ctx.file.endsWith(".kat")) {
        return undefined;
      }
      const { absScriptsDir } = resolvePaths();
      if (!isInsideDirectory(ctx.file, absScriptsDir)) {
        return undefined;
      }
      try {
        await compileAndSync("dev", ctx.server);
      } catch (error) {
        ctx.server.config.logger.error(
          `Error al compilar Kataru en HMR: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return [];
    },
    async buildStart() {
      if (!isBuild) {
        return;
      }
      const outcome = await compileAndSync("build");
      if (!outcome.ok) {
        this.error(outcome.formatted.join("\n"));
      }
    },
    generateBundle() {
      if (!isBuild) {
        return;
      }
      const entries = Array.from(artifacts.entries()).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      for (const [fileName, source] of entries) {
        this.emitFile({
          type: "asset",
          fileName: `${normalizedHistoryDir}/${fileName}`,
          source,
        });
      }
    },
  };
}
