import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(scriptDir, "..");
const sourcePath = path.join(packageDir, "src", "shaders", "sprites.wgsl");
const targetPath = path.join(packageDir, "src", "shaders", "sprites-wgsl.ts");

const shaderSource = fs.readFileSync(sourcePath, "utf8");

const generated = [
  "// Archivo autogenerado por scripts/build-shader.mjs a partir de sprites.wgsl.",
  "// No editar a mano: modifica src/shaders/sprites.wgsl y ejecuta npm run build.",
  `export const SPRITES_WGSL: string = ${JSON.stringify(shaderSource)};`,
  "",
].join("\n");

fs.writeFileSync(targetPath, generated, "utf8");
