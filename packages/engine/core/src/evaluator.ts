import type { KataruStore } from "./store";
import type { KatcExpr } from "./types";

const FORBIDDEN_EXT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function resolveExtPath(
  extContext: Record<string, unknown> | undefined,
  path: string,
): unknown {
  if (extContext === undefined || extContext === null) {
    return undefined;
  }
  if (typeof path !== "string" || path.length === 0) {
    return undefined;
  }

  const segments = path.split(".");
  let current: unknown = extContext;
  for (const segment of segments) {
    if (FORBIDDEN_EXT_KEYS.has(segment)) {
      return undefined;
    }
    if (current === null || current === undefined) {
      return undefined;
    }
    if (typeof current !== "object" && typeof current !== "function") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export type EvalContext = {
  strings: readonly string[];
  store: KataruStore;
  extContext?: Record<string, unknown>;
};

function readString(strings: readonly string[], idx: number): string {
  if (!Number.isInteger(idx) || idx < 0 || idx >= strings.length) {
    throw new RangeError(`Índice de string fuera de rango: ${String(idx)}`);
  }
  return strings[idx] as string;
}

function assertNumbers(op: string, left: unknown, right: unknown): [number, number] {
  if (typeof left !== "number" || typeof right !== "number") {
    throw new TypeError(
      `El operador "${op}" requiere operandos numéricos y se recibió (${typeof left}, ${typeof right})`,
    );
  }
  return [left, right];
}

export function evaluateExpr(expr: KatcExpr, ctx: EvalContext): unknown {
  const tag = expr[0];

  if (tag === "lit") {
    return expr[1];
  }
  if (tag === "str") {
    return readString(ctx.strings, expr[1]);
  }
  if (tag === "var") {
    return ctx.store.getByQualified(readString(ctx.strings, expr[1]));
  }
  if (tag === "ext") {
    return resolveExtPath(ctx.extContext, readString(ctx.strings, expr[1]));
  }
  if (tag === "un") {
    if (expr[1] === "!") {
      return !evaluateExpr(expr[2], ctx);
    }
    const value = evaluateExpr(expr[2], ctx);
    if (typeof value !== "number") {
      throw new TypeError(
        `El operador unario "-" requiere un number y se recibió ${typeof value}`,
      );
    }
    return -value;
  }

  // Binario: cortocircuito obligatorio en || y &&.
  const op = expr[1];
  if (op === "||") {
    const left = evaluateExpr(expr[2], ctx);
    if (left) {
      return true;
    }
    return Boolean(evaluateExpr(expr[3], ctx));
  }
  if (op === "&&") {
    const left = evaluateExpr(expr[2], ctx);
    if (!left) {
      return false;
    }
    return Boolean(evaluateExpr(expr[3], ctx));
  }

  const left = evaluateExpr(expr[2], ctx);
  const right = evaluateExpr(expr[3], ctx);

  switch (op) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case "+": {
      if (typeof left === "number" && typeof right === "number") {
        return left + right;
      }
      if (typeof left === "string" && typeof right === "string") {
        return left + right;
      }
      throw new TypeError(
        `El operador "+" requiere (number, number) o (string, string) y se recibió (${typeof left}, ${typeof right})`,
      );
    }
    case "-": {
      const [a, b] = assertNumbers("-", left, right);
      return a - b;
    }
    case "*": {
      const [a, b] = assertNumbers("*", left, right);
      return a * b;
    }
    case "/": {
      const [a, b] = assertNumbers("/", left, right);
      return a / b;
    }
    case "%": {
      const [a, b] = assertNumbers("%", left, right);
      return a % b;
    }
    case "<": {
      const [a, b] = assertNumbers("<", left, right);
      return a < b;
    }
    case "<=": {
      const [a, b] = assertNumbers("<=", left, right);
      return a <= b;
    }
    case ">": {
      const [a, b] = assertNumbers(">", left, right);
      return a > b;
    }
    case ">=": {
      const [a, b] = assertNumbers(">=", left, right);
      return a >= b;
    }
    default: {
      throw new TypeError(`Operador binario desconocido: ${String(op)}`);
    }
  }
}

function resolveInterpolation(
  expr: string,
  sceneId: string,
  store: KataruStore,
  extContext: Record<string, unknown> | undefined,
): string | undefined {
  const key = expr.trim();

  if (!key.includes(".") && store.has(sceneId, key)) {
    return String(store.get(sceneId, key));
  }

  const segments = key.split(".");
  if (segments.length === 2) {
    const sceneKey = segments[0] as string;
    const varKey = segments[1] as string;
    if (store.has(sceneKey, varKey)) {
      return String(store.get(sceneKey, varKey));
    }
  }

  const extValue = resolveExtPath(extContext, key);
  if (extValue !== undefined) {
    return String(extValue);
  }

  return undefined;
}

export function interpolateText(
  template: string,
  ctx: { sceneId: string; store: KataruStore; extContext?: Record<string, unknown> },
): string {
  let result = "";
  let i = 0;

  while (i < template.length) {
    const ch = template[i] as string;

    if (ch === "\\") {
      const next = template[i + 1];
      if (next === "$" && template[i + 2] === "{") {
        // \${...} → literal ${...
        result += "${";
        i += 3;
        continue;
      }
      if (next === "\\") {
        // \\ → una barra literal; si sigue ${...} se interpola en la próxima vuelta.
        result += "\\";
        i += 2;
        continue;
      }
      result += "\\";
      i += 1;
      continue;
    }

    if (ch === "$" && template[i + 1] === "{") {
      const close = template.indexOf("}", i + 2);
      if (close === -1) {
        result += template.slice(i);
        break;
      }
      const expr = template.slice(i + 2, close);
      const resolved = resolveInterpolation(expr, ctx.sceneId, ctx.store, ctx.extContext);
      if (resolved !== undefined) {
        result += resolved;
      } else {
        result += template.slice(i, close + 1);
      }
      i = close + 1;
      continue;
    }

    result += ch;
    i += 1;
  }

  return result;
}
