/**
 * One bot program and the scope it runs in. `debug_execute_javascript`, the
 * script library and background daemons all run through here, so a library
 * script called from a daemon is stopped by that daemon's stop, through the
 * same guarded bot and the same abortable `sleep`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";

export interface ProgramConsole {
  readonly log: (...values: unknown[]) => void;
  readonly info: (...values: unknown[]) => void;
  readonly warn: (...values: unknown[]) => void;
  readonly error: (...values: unknown[]) => void;
  readonly debug: (...values: unknown[]) => void;
  readonly dir: (...values: unknown[]) => void;
}

export interface ScriptSummary {
  readonly name: string;
  readonly dir: string;
  readonly summary: string;
}

export interface ScriptLibrary {
  (name: string, args?: unknown): Promise<unknown>;
  list(): ScriptSummary[];
}

type Sleep = (ms: number) => Promise<void>;
type ProgramAction = (name: string, input?: unknown) => Promise<unknown>;
export type DispatchProgramAction = (name: string, input: unknown, signal: AbortSignal) => Promise<unknown>;
type Program = (
  bot: Bot,
  Vec3Constructor: typeof Vec3,
  console: ProgramConsole,
  args: unknown,
  lib: ScriptLibrary,
  sleep: Sleep,
  act: ProgramAction,
) => Promise<unknown>;
type AsyncFunctionConstructor = new (...argumentsAndBody: string[]) => Program;

// JavaScript does not publish AsyncFunction as a global constructor. This is
// the platform seam that obtains it while keeping the compiled program typed.
const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as AsyncFunctionConstructor;

export interface ProgramScope {
  readonly bot: Bot;
  readonly console: ProgramConsole;
  /** Searched in order, so a bot's own script shadows a shared one of the same name. */
  readonly scriptDirs: readonly string[];
  readonly stop: AbortSignal;
  readonly act: DispatchProgramAction;
}

const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MAX_SCRIPT_DEPTH = 8;
const SUMMARY_MAX_CHARS = 200;

/**
 * The bot a program sees. A JavaScript program cannot be interrupted from
 * outside, so once `stopped` aborts, every method called on this bot throws:
 * a program that loops forever still calls the bot, and its next call ends it.
 */
export function guardedBot(bot: Bot, stopped: AbortSignal): Bot {
  return new Proxy(bot, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        stopped.throwIfAborted();
        return value.apply(target, args);
      };
    },
  });
}

function abortableSleep(stop: AbortSignal): Sleep {
  return (ms) =>
    new Promise<void>((resolve, reject) => {
      if (stop.aborted) return reject(stop.reason);
      const timer = setTimeout(() => {
        stop.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      const cancel = () => {
        clearTimeout(timer);
        reject(stop.reason);
      };
      stop.addEventListener("abort", cancel, { once: true });
    });
}

function scriptName(name: string): string {
  const bare = name.endsWith(".js") ? name.slice(0, -3) : name;
  if (!SCRIPT_NAME.test(bare)) throw new Error(`Script name ${JSON.stringify(name)} must be letters, digits, _ or -.`);
  return bare;
}

function scriptFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((file) => file.endsWith(".js") && SCRIPT_NAME.test(file.slice(0, -3)));
  } catch {
    return [];
  }
}

function summaryOf(file: string): string {
  const lines: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("//")) break;
    lines.push(trimmed.replace(/^\/\/\s?/, ""));
  }
  return lines.join(" ").slice(0, SUMMARY_MAX_CHARS);
}

export function listScripts(dirs: readonly string[]): ScriptSummary[] {
  const seen = new Set<string>();
  const scripts: ScriptSummary[] = [];
  for (const dir of dirs) {
    for (const file of scriptFiles(dir).sort()) {
      const name = file.slice(0, -3);
      if (seen.has(name)) continue;
      seen.add(name);
      scripts.push({ name, dir, summary: summaryOf(path.join(dir, file)) });
    }
  }
  return scripts.sort((left, right) => left.name.localeCompare(right.name));
}

export function readScript(dirs: readonly string[], name: string): { readonly file: string; readonly code: string } {
  const bare = scriptName(name);
  for (const dir of dirs) {
    if (!scriptFiles(dir).includes(`${bare}.js`)) continue;
    const file = path.join(dir, `${bare}.js`);
    return { file, code: readFileSync(file, "utf8") };
  }
  const where = dirs.length > 0 ? dirs.join(", ") : "no script directories are configured";
  throw new Error(`No script named ${bare} (looked in ${where}); lib.list() names the scripts that exist.`);
}

export function runProgram(code: string, sourceName: string, scope: ProgramScope, args?: unknown, depth = 0): Promise<unknown> {
  const lib: ScriptLibrary = Object.assign(
    async (name: string, scriptArgs?: unknown) => {
      scope.stop.throwIfAborted();
      if (depth >= MAX_SCRIPT_DEPTH) throw new Error(`Scripts may call scripts only ${MAX_SCRIPT_DEPTH} deep.`);
      const script = readScript(scope.scriptDirs, name);
      return runProgram(script.code, script.file, scope, scriptArgs, depth + 1);
    },
    { list: () => listScripts(scope.scriptDirs) },
  );
  const program = new AsyncFunction(
    "bot",
    "Vec3",
    "console",
    "args",
    "lib",
    "sleep",
    "act",
    `"use strict";\n${code}\n//# sourceURL=${sourceName}`,
  );
  const act: ProgramAction = async (name, input) => {
    scope.stop.throwIfAborted();
    return scope.act(name, input, scope.stop);
  };
  return program(guardedBot(scope.bot, scope.stop), Vec3, scope.console, args, lib, abortableSleep(scope.stop), act);
}

/**
 * Settle with the program, or reject with the stop reason as soon as `stop`
 * aborts. An abandoned program ends with a throw at its next bot call; that
 * throw has no reader.
 */
export function untilStopped<T>(running: Promise<T>, stop: AbortSignal): Promise<T> {
  running.catch(() => undefined);
  const stopped = new Promise<never>((_resolve, reject) => {
    if (stop.aborted) return reject(stop.reason);
    stop.addEventListener("abort", () => reject(stop.reason), { once: true });
  });
  return Promise.race([running, stopped]);
}
