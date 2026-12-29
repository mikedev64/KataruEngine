import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Plugin, ResolvedConfig, ViteDevServer } from "vite";
import {
  formatDiagnostic,
  formatDiagnostics,
  kataruVitePlugin,
  resolveCompilerBinary,
  runCompiler,
  writeFileIfChanged,
} from "./index";
import type { KatDiagnostic, KataruPluginOptions } from "./types";

const currentDir = path.dirname(
  decodeURIComponent(new URL(import.meta.url).pathname),
);
const repoRoot = path.resolve(currentDir, "../../../..");
const compilerSourceDir = path.join(repoRoot, "libraries", "kataru-compiler");
const fixtureDir = path.join(repoRoot, "tests", "fixtures", "basic");

let compilerBinary = "";

beforeAll(async () => {
  compilerBinary = await resolveCompilerBinary(
    { compilerSourceDir },
    repoRoot,
  );
}, 120_000);

const tempDirs: string[] = [];

async function makeTempDir(prefix = "kataru-plugin-test-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function setupProject(): Promise<{
  root: string;
  scriptsDir: string;
  typesOut: string;
}> {
  const root = await makeTempDir();
  const scriptsDir = path.join(root, "src", "scripts");
  await fs.mkdir(scriptsDir, { recursive: true });
  await fs.copyFile(
    path.join(fixtureDir, "intro.kat"),
    path.join(scriptsDir, "intro.kat"),
  );
  await fs.copyFile(
    path.join(fixtureDir, "creditos.kat"),
    path.join(scriptsDir, "creditos.kat"),
  );
  const assetPath = path.join(root, "assets", "bg", "estudio.webp");
  await fs.mkdir(path.dirname(assetPath), { recursive: true });
  await fs.writeFile(assetPath, "fake webp", "utf8");
  return {
    root,
    scriptsDir,
    typesOut: path.join(root, "types", "kataru.types.d.ts"),
  };
}

type WsSend = { type: string; event?: string; data?: unknown };

type Middleware = (
  req: { method?: string; url?: string },
  res: {
    statusCode: number;
    setHeader: (name: string, value: string) => void;
    end: (chunk?: string) => void;
  },
  next: () => void,
) => void;

function makeMockServer(root: string, base = "/") {
  const sends: WsSend[] = [];
  const loggerError = vi.fn();
  const loggerInfo = vi.fn();
  const loggerWarn = vi.fn();
  const watcherHandlers = new Map<string, Array<(file: string) => void>>();
  const watcherAdd = vi.fn();
  const watcher = { add: watcherAdd, on: vi.fn() };
  watcher.on = vi.fn((event: string, handler: (file: string) => void) => {
    const list = watcherHandlers.get(event) ?? [];
    list.push(handler);
    watcherHandlers.set(event, list);
    return watcher;
  });
  let middleware: Middleware | undefined;
  const middlewaresUse = vi.fn((handler: Middleware) => {
    middleware = handler;
  });
  const server = {
    config: {
      command: "serve",
      base,
      root,
      logger: { error: loggerError, info: loggerInfo, warn: loggerWarn },
    },
    ws: {
      send: vi.fn((payload: WsSend) => {
        sends.push(payload);
      }),
    },
    watcher,
    middlewares: { use: middlewaresUse },
  };
  return {
    server,
    sends,
    loggerError,
    loggerInfo,
    loggerWarn,
    watcherAdd,
    watcherOn: watcher.on,
    watcherHandlers,
    middlewaresUse,
    getMiddleware: () => middleware,
  };
}

type HookMap = Record<string, (...args: any[]) => any>;

function getHooks(plugin: Plugin): HookMap {
  return plugin as unknown as HookMap;
}

async function initDevPlugin(
  root: string,
  base = "/",
  options: KataruPluginOptions = {},
) {
  const plugin = kataruVitePlugin({ compilerPath: compilerBinary, ...options });
  const hooks = getHooks(plugin);
  hooks.configResolved!({
    command: "serve",
    base,
    root,
  } as unknown as ResolvedConfig);
  const mock = makeMockServer(root, base);
  await hooks.configureServer!.call(plugin, mock.server as unknown as ViteDevServer);
  // La compilación inicial emite eventos; los tests de HMR parten de cero.
  mock.sends.length = 0;
  mock.loggerError.mockClear();
  return { plugin, hooks, mock, server: mock.server as unknown as ViteDevServer };
}

function makeReqRes(method: string, url: string) {
  const headers: Record<string, string> = {};
  let body = "";
  const res = {
    statusCode: 0,
    setHeader: vi.fn((name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    }),
    end: vi.fn((chunk?: string) => {
      if (typeof chunk === "string") {
        body += chunk;
      }
    }),
  };
  const req = { method, url };
  const next = vi.fn();
  return { req, res, next, headers, getBody: () => body };
}

async function requestMiddleware(
  middleware: Middleware,
  method: string,
  url: string,
) {
  const { req, res, next, headers, getBody } = makeReqRes(method, url);
  middleware(req, res, next);
  return { res, next, headers, body: getBody() };
}

describe("compiler-bridge y diagnosis", () => {
  it("compila el fixture real, genera katc/manifest/types y writeFileIfChanged evita reescrituras", async () => {
    const { root, scriptsDir, typesOut } = await setupProject();
    const output = await runCompiler({
      options: { compilerPath: compilerBinary, rootDir: root },
      projectRoot: root,
      scriptsDir,
      typesOut,
    });

    expect(output.result.ok).toBe(true);
    expect(output.result.diagnostics).toEqual([]);
    expect(output.result.scenes).toEqual(["creditos", "intro"]);
    expect(Array.from(output.artifacts.keys()).sort()).toEqual([
      "creditos.katc",
      "intro.katc",
      "story-manifest.json",
    ]);

    const introRaw = output.artifacts.get("intro.katc");
    expect(introRaw).toBeDefined();
    const intro = JSON.parse(introRaw!) as {
      sceneId: string;
      strings: string[];
      instructions: unknown[];
    };
    expect(intro.sceneId).toBe("intro");
    expect(intro.strings).toContain("intro.afinidad");
    expect(intro.instructions).toHaveLength(7);
    expect(introRaw).not.toContain("Symbol");
    expect(introRaw).not.toContain("function");

    const manifestRaw = output.artifacts.get("story-manifest.json");
    expect(manifestRaw).toBeDefined();
    const manifest = JSON.parse(manifestRaw!) as {
      entrySceneId: string;
      graph: Record<string, { url: string }>;
    };
    expect(manifest.entrySceneId).toBe("intro");
    expect(manifest.graph.intro?.url).toBe("./history/intro.katc");

    expect(output.typesContent).not.toBeNull();
    expect(output.typesContent).toContain("export {};");
    expect(output.typesContent).toContain("KataruPrimitive");
    expect(output.typesContent).toContain(
      "readonly scene: KataruSceneRegistry;",
    );
    expect(output.typesContent).not.toContain("props.scenes");

    const firstWrite = await writeFileIfChanged(typesOut, output.typesContent!);
    expect(firstWrite).toBe(true);
    const secondWrite = await writeFileIfChanged(typesOut, output.typesContent!);
    expect(secondWrite).toBe(false);
    expect(await fs.readFile(typesOut, "utf8")).toBe(output.typesContent);
  });

  it("parsea E_ASSET_NOT_FOUND desde stdout JSON aunque el proceso salga con código 1", async () => {
    const { root, scriptsDir, typesOut } = await setupProject();
    const emptyRoot = await makeTempDir();
    const output = await runCompiler({
      options: { compilerPath: compilerBinary, rootDir: emptyRoot },
      projectRoot: root,
      scriptsDir,
      typesOut,
    });

    expect(output.result.ok).toBe(false);
    expect(output.result.scenes).toEqual([]);
    const diagnostic = output.result.diagnostics.find(
      (entry) => entry.code === "E_ASSET_NOT_FOUND",
    );
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.severity).toBe("error");
    expect(diagnostic?.file).toContain("intro.kat");
    expect(diagnostic?.line).toBeGreaterThan(0);
    expect(output.artifacts.size).toBe(0);
    expect(output.typesContent).toBeNull();
  });

  it("resolveCompilerBinary valida compilerPath y reutiliza el binario compilado", async () => {
    const missing = path.join(await makeTempDir(), "no-existe");
    await expect(
      resolveCompilerBinary({ compilerPath: missing }, repoRoot),
    ).rejects.toThrow(/no existe/i);

    const again = await resolveCompilerBinary(
      { compilerSourceDir },
      repoRoot,
    );
    expect(again).toBe(compilerBinary);
  });

  it("formatDiagnostic y formatDiagnostics generan salida legible con snippet y hint", () => {
    const diagnostic: KatDiagnostic = {
      file: "src/scripts/intro.kat",
      line: 12,
      column: 5,
      code: "E_UNKNOWN_CHAR",
      message: "El personaje 'marta' no ha sido declarado con @character",
      severity: "error",
      snippet: 'marta: "Hola"',
      hint: "Declara @character marta",
    };
    const formatted = formatDiagnostic(diagnostic);
    expect(formatted).toContain(
      "[Kataru] error [E_UNKNOWN_CHAR] src/scripts/intro.kat:12:5 — El personaje 'marta' no ha sido declarado con @character",
    );
    expect(formatted).toContain('marta: "Hola"');
    expect(formatted).toContain("Declara @character marta");
    expect(formatDiagnostics([diagnostic])).toEqual([formatted]);
    expect(formatDiagnostics([])).toEqual([]);
  });
});

async function initBuildPlugin(
  root: string,
  base = "/",
  options: KataruPluginOptions = {},
) {
  const plugin = kataruVitePlugin({ compilerPath: compilerBinary, ...options });
  const hooks = getHooks(plugin);
  hooks.configResolved!({
    command: "build",
    base,
    root,
  } as unknown as ResolvedConfig);
  const error = vi.fn((message: string) => {
    throw new Error(message);
  });
  await hooks.buildStart!.call({ error });
  return { plugin, hooks, error };
}

describe("plugin de Vite: build", () => {
  it("generateBundle emite los artefactos como assets JSON puros en history/", async () => {
    const { root } = await setupProject();
    const { hooks } = await initBuildPlugin(root);
    const emitFile = vi.fn();
    hooks.generateBundle!.call({ emitFile });

    const emitted = emitFile.mock.calls.map(
      (call) => call[0] as { type: string; fileName: string; source: string },
    );
    expect(emitted.map((asset) => asset.fileName)).toEqual([
      "history/creditos.katc",
      "history/intro.katc",
      "history/story-manifest.json",
    ]);
    for (const asset of emitted) {
      expect(asset.type).toBe("asset");
      expect(() => JSON.parse(asset.source)).not.toThrow();
      expect(asset.source).not.toContain("Symbol");
      expect(asset.source).not.toContain("export ");
    }
  });

  it("buildStart con error semántico aborta vite build con this.error y el código de diagnóstico", async () => {
    const { root, scriptsDir } = await setupProject();
    await fs.writeFile(
      path.join(scriptsDir, "intro.kat"),
      '@scene intro {\n    lucia: "Hola"\n}\n',
      "utf8",
    );

    const plugin = kataruVitePlugin({ compilerPath: compilerBinary });
    const hooks = getHooks(plugin);
    hooks.configResolved!({
      command: "build",
      base: "/",
      root,
    } as unknown as ResolvedConfig);
    const error = vi.fn((message: string) => {
      throw new Error(message);
    });

    await expect(hooks.buildStart!.call({ error })).rejects.toThrow(
      /E_UNKNOWN_CHAR/,
    );
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain(
      "[Kataru] error [E_UNKNOWN_CHAR]",
    );
  });
});

describe("plugin de Vite: dev server y middleware", () => {
  it("sirve artefactos con no-store, ignora query ?t= y bloquea path traversal", async () => {
    const { root } = await setupProject();
    const { mock } = await initDevPlugin(root, "/");

    expect(mock.watcherAdd).toHaveBeenCalledWith(
      path.join(root, "src", "scripts"),
    );
    expect((mock.watcherHandlers.get("add") ?? []).length).toBeGreaterThan(0);
    expect((mock.watcherHandlers.get("unlink") ?? []).length).toBeGreaterThan(0);
    const middleware = mock.getMiddleware();
    expect(middleware).toBeDefined();

    const ok = await requestMiddleware(
      middleware!,
      "GET",
      "/history/intro.katc?t=12345",
    );
    expect(ok.next).not.toHaveBeenCalled();
    expect(ok.res.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect((JSON.parse(ok.body) as { sceneId: string }).sceneId).toBe("intro");

    const head = await requestMiddleware(
      middleware!,
      "HEAD",
      "/history/story-manifest.json",
    );
    expect(head.next).not.toHaveBeenCalled();
    expect(head.res.statusCode).toBe(200);
    expect(head.body).toBe("");

    const foreign = await requestMiddleware(
      middleware!,
      "GET",
      "/other/intro.katc",
    );
    expect(foreign.next).toHaveBeenCalledTimes(1);

    const traversal = await requestMiddleware(
      middleware!,
      "GET",
      "/history/../package.json",
    );
    expect(traversal.next).toHaveBeenCalledTimes(1);
    expect(traversal.res.end).not.toHaveBeenCalled();

    const encodedTraversal = await requestMiddleware(
      middleware!,
      "GET",
      "/history/%2e%2e/package.json",
    );
    expect(encodedTraversal.next).toHaveBeenCalledTimes(1);

    const missing = await requestMiddleware(
      middleware!,
      "GET",
      "/history/noExiste.katc",
    );
    expect(missing.next).toHaveBeenCalledTimes(1);

    const post = await requestMiddleware(
      middleware!,
      "POST",
      "/history/intro.katc",
    );
    expect(post.next).toHaveBeenCalledTimes(1);
  });

  it("respeta config.base = '/mi-juego/' en el middleware", async () => {
    const { root } = await setupProject();
    const { mock } = await initDevPlugin(root, "/mi-juego/");
    const middleware = mock.getMiddleware()!;

    const ok = await requestMiddleware(
      middleware,
      "GET",
      "/mi-juego/history/intro.katc?t=1",
    );
    expect(ok.next).not.toHaveBeenCalled();
    expect(ok.res.statusCode).toBe(200);

    const withoutBase = await requestMiddleware(
      middleware,
      "GET",
      "/history/intro.katc",
    );
    expect(withoutBase.next).toHaveBeenCalledTimes(1);
  });
});

describe("plugin de Vite: handleHotUpdate", () => {
  it("ignora .ts, actualiza artefactos en éxito, conserva anteriores ante error y limpia diagnósticos al corregir", async () => {
    const { root, scriptsDir } = await setupProject();
    const { hooks, mock, plugin } = await initDevPlugin(root, "/");
    const introFile = path.join(scriptsDir, "intro.kat");
    const creditosFile = path.join(scriptsDir, "creditos.kat");
    const server = mock.server as unknown as ViteDevServer;
    const middleware = mock.getMiddleware()!;

    // Archivos no .kat: Vite sigue su flujo normal.
    const tsResult = await hooks.handleHotUpdate!.call(plugin, {
      file: path.join(root, "src", "main.ts"),
      server,
    });
    expect(tsResult).toBeUndefined();
    expect(mock.sends).toEqual([]);

    // .kat fuera de scriptsDir: también se ignora.
    const outsideResult = await hooks.handleHotUpdate!.call(plugin, {
      file: path.join(root, "otro.kat"),
      server,
    });
    expect(outsideResult).toBeUndefined();

    // Cambio válido: retorna [] y emite kataru:update con scenes ['intro'].
    const original = await fs.readFile(introFile, "utf8");
    await fs.writeFile(
      introFile,
      original.replace("Hola, mundo.", "Hola, editado."),
      "utf8",
    );
    const updateResult = await hooks.handleHotUpdate!.call(plugin, {
      file: introFile,
      server,
    });
    expect(updateResult).toEqual([]);
    expect(mock.loggerError).not.toHaveBeenCalled();
    const updateEvents = mock.sends.filter(
      (event) => event.event === "kataru:update",
    );
    expect(updateEvents).toHaveLength(1);
    const updatePayload = updateEvents[0]!.data as {
      scenes: string[];
      manifestChanged: boolean;
      timestamp: number;
    };
    expect(updatePayload.scenes).toEqual(["intro"]);
    expect(updatePayload.manifestChanged).toBe(false);
    expect(typeof updatePayload.timestamp).toBe("number");
    const servedAfterEdit = await requestMiddleware(
      middleware,
      "GET",
      "/history/intro.katc?t=99",
    );
    expect(servedAfterEdit.body).toContain("Hola, editado.");

    // Error: conserva el intro.katc válido anterior, loguea y envía diagnósticos.
    mock.sends.length = 0;
    mock.loggerError.mockClear();
    await fs.writeFile(
      introFile,
      '@scene intro {\n    lucia: "Hola"\n}\n',
      "utf8",
    );
    const errorResult = await hooks.handleHotUpdate!.call(plugin, {
      file: introFile,
      server,
    });
    expect(errorResult).toEqual([]);
    expect(mock.loggerError).toHaveBeenCalledTimes(1);
    const diagnosticsEvent = mock.sends.find(
      (event) => event.event === "kataru:diagnostics",
    );
    expect(diagnosticsEvent).toBeDefined();
    const diagnosticsPayload = diagnosticsEvent!.data as {
      diagnostics: KatDiagnostic[];
      formatted: string[];
    };
    expect(diagnosticsPayload.diagnostics.length).toBeGreaterThan(0);
    expect(diagnosticsPayload.formatted.length).toBeGreaterThan(0);
    expect(diagnosticsPayload.diagnostics[0]?.code).toBe("E_UNKNOWN_CHAR");
    expect(
      mock.sends.some((event) => event.event === "kataru:update"),
    ).toBe(false);
    const stillValid = await requestMiddleware(
      middleware,
      "GET",
      "/history/intro.katc?t=100",
    );
    expect(stillValid.res.statusCode).toBe(200);
    expect(stillValid.body).toContain("Hola, editado.");

    // Corrección: limpia diagnósticos y vuelve a emitir kataru:update.
    mock.sends.length = 0;
    mock.loggerError.mockClear();
    await fs.writeFile(
      introFile,
      original.replace("Hola, mundo.", "Hola, corregido."),
      "utf8",
    );
    const fixedResult = await hooks.handleHotUpdate!.call(plugin, {
      file: introFile,
      server,
    });
    expect(fixedResult).toEqual([]);
    expect(mock.loggerError).not.toHaveBeenCalled();
    const clearedEvent = mock.sends.find(
      (event) => event.event === "kataru:diagnostics",
    );
    expect(clearedEvent).toBeDefined();
    expect(clearedEvent!.data).toEqual({ diagnostics: [], formatted: [] });
    const fixedUpdate = mock.sends.find(
      (event) => event.event === "kataru:update",
    );
    expect(fixedUpdate).toBeDefined();
    expect((fixedUpdate!.data as { scenes: string[] }).scenes).toEqual([
      "intro",
    ]);
    const servedAfterFix = await requestMiddleware(
      middleware,
      "GET",
      "/history/intro.katc",
    );
    expect(servedAfterFix.body).toContain("Hola, corregido.");

    // Modificar creditos.kat marca solo creditos.
    mock.sends.length = 0;
    const creditos = await fs.readFile(creditosFile, "utf8");
    await fs.writeFile(
      creditosFile,
      creditos.replace("Fin.", "Fin editado."),
      "utf8",
    );
    const creditosResult = await hooks.handleHotUpdate!.call(plugin, {
      file: creditosFile,
      server,
    });
    expect(creditosResult).toEqual([]);
    const creditosUpdate = mock.sends.find(
      (event) => event.event === "kataru:update",
    );
    expect(creditosUpdate).toBeDefined();
    expect(
      (creditosUpdate!.data as { scenes: string[] }).scenes,
    ).toEqual(["creditos"]);
  });
});
