/**
 * Background daemons: bot programs that outlive the call that started them.
 * They run through the same program scope as `debug_execute_javascript`, so
 * stopping one ends it at its next bot call or sleep, but they never take the
 * foreground slot, which is what lets a farm loop or a watcher keep going
 * while the model acts.
 */
import { formatWithOptions } from "node:util";
import type { Bot } from "mineflayer";
import { defineAction } from "../action.js";
import { INSPECT_OPTIONS, render, renderError } from "../debug-execute-javascript/debug-execute-javascript.js";
import { readScript, runProgram, untilStopped, type DispatchProgramAction, type ProgramConsole } from "../debug-execute-javascript/program.js";
import {
  DAEMON_LIST,
  DAEMON_LIST_DESCRIPTION,
  DAEMON_LOG_LINES,
  DAEMON_START,
  DAEMON_START_DESCRIPTION,
  DAEMON_STOP,
  DAEMON_STOP_DESCRIPTION,
  daemonListInputSchema,
  daemonResultSchema,
  daemonStartInputSchema,
  daemonStopInputSchema,
  MAX_RUNNING_DAEMONS,
  parseDaemonStartRequest,
  type DaemonResult,
  type DaemonSnapshot,
  type DaemonStartRequest,
} from "./contract.js";

const KEEP_ENDED = 8;
const LOG_LINE_MAX_CHARS = 500;

interface Daemon {
  snapshot: DaemonSnapshot;
  readonly stop: AbortController;
}

export interface Daemons {
  start(request: DaemonStartRequest): DaemonSnapshot;
  stop(name: string): DaemonSnapshot;
  list(): DaemonSnapshot[];
}

function ringConsole(daemon: () => Daemon): ProgramConsole {
  const write = (level: string) => (...values: unknown[]) => {
    const { snapshot } = daemon();
    const line = `[${level}] ${formatWithOptions(INSPECT_OPTIONS, ...values)}`.slice(0, LOG_LINE_MAX_CHARS);
    snapshot.logs = [...snapshot.logs, line].slice(-DAEMON_LOG_LINES);
  };
  return {
    log: write("log"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    debug: write("debug"),
    dir: write("dir"),
  };
}

function logEnd(snapshot: DaemonSnapshot): void {
  process.stdout.write(`[mine-ai-mcp] daemon ${snapshot.name} ${snapshot.status}${snapshot.error ? `: ${snapshot.error.split("\n")[0]}` : ""}\n`);
}

export function createDaemons(
  bot: Bot,
  scriptDirs: readonly string[],
  onEnd: (snapshot: DaemonSnapshot) => void = logEnd,
  host?: {
    readonly act: DispatchProgramAction;
    /** A raw program must not stop another request's dig during daemon cleanup. */
    readonly stopIdleDigging: () => void;
  },
): Daemons {
  const daemons = new Map<string, Daemon>();
  let watchingDisconnect = false;

  const end = (daemon: Daemon, status: DaemonSnapshot["status"], fields: Partial<DaemonSnapshot>) => {
    daemon.snapshot = { ...daemon.snapshot, ...fields, status, endedAt: new Date().toISOString() };
    onEnd(daemon.snapshot);
    const ended = [...daemons.values()].filter((entry) => entry.snapshot.status !== "running");
    for (const old of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) daemons.delete(old.snapshot.name);
  };

  const stop = (name: string, reason: string): DaemonSnapshot => {
    const daemon = daemons.get(name);
    if (!daemon) throw new Error(`No daemon named ${name}.`);
    if (daemon.snapshot.status === "running") daemon.stop.abort(new Error(reason));
    return daemon.snapshot;
  };

  return {
    start(request) {
      const running = [...daemons.values()].filter((entry) => entry.snapshot.status === "running");
      if (running.some((entry) => entry.snapshot.name === request.name)) {
        throw new Error(`A daemon named ${request.name} is already running; stop it first or pick another name.`);
      }
      if (running.length >= MAX_RUNNING_DAEMONS) {
        throw new Error(`${MAX_RUNNING_DAEMONS} daemons are already running; stop one first.`);
      }
      const source = request.script ? readScript(scriptDirs, request.script) : null;
      if (!watchingDisconnect) {
        watchingDisconnect = true;
        bot.once("end", () => {
          for (const daemon of daemons.values()) daemon.stop.abort(new Error("The bot disconnected."));
        });
      }
      const daemon: Daemon = {
        stop: new AbortController(),
        snapshot: {
          name: request.name,
          source: request.script ? `script ${request.script}` : "code",
          status: "running",
          startedAt: new Date().toISOString(),
          endedAt: null,
          value: null,
          error: null,
          logs: [],
        },
      };
      daemons.delete(request.name);
      daemons.set(request.name, daemon);
      const actions = new Set<Promise<unknown>>();
      const act: DispatchProgramAction = async (name, input, signal) => {
        if (!host) return { state: "refused", code: "PROGRAM_ACTION_UNAVAILABLE", error: "No host action dispatcher is configured." };
        const running = host.act(name, input, signal);
        actions.add(running);
        const finished = () => actions.delete(running);
        void running.then(finished, finished);
        return running;
      };
      const settleActions = async () => {
        daemon.stop.abort(new Error("The daemon program ended."));
        await Promise.allSettled(actions);
      };
      const program = runProgram(
        source?.code ?? request.code ?? "",
        source?.file ?? `daemon-${request.name}.js`,
        { bot, console: ringConsole(() => daemon), scriptDirs, stop: daemon.stop.signal, act },
        request.args,
      );
      untilStopped(program, daemon.stop.signal).then(
        async (value) => {
          await settleActions();
          end(daemon, "finished", { value: render(value) });
        },
        async (cause) => {
          const stopped = daemon.stop.signal.aborted;
          if (stopped) {
            if (host) host.stopIdleDigging();
            else bot.stopDigging();
          }
          await settleActions();
          end(daemon, stopped ? "stopped" : "failed", { error: renderError(stopped ? daemon.stop.signal.reason : cause) });
        },
      );
      return daemon.snapshot;
    },
    stop: (name) => stop(name, "Stopped by daemon_stop."),
    list: () => [...daemons.values()].map((daemon) => daemon.snapshot),
  };
}

export function formatDaemonResult(result: DaemonResult): string {
  const lines = result.daemons.length === 0 ? ["No daemons."] : [];
  for (const daemon of result.daemons) {
    const ended = daemon.endedAt ? `, ended ${daemon.endedAt}` : "";
    lines.push(`### ${daemon.name} (${daemon.source}): ${daemon.status}, started ${daemon.startedAt}${ended}`);
    if (daemon.value !== null) lines.push(`Return value: ${daemon.value}`);
    if (daemon.error !== null) lines.push(`Error: ${daemon.error}`);
    if (daemon.logs.length > 0) lines.push("```", ...daemon.logs.slice(-10), "```");
  }
  if (result.status !== "succeeded") lines.push("", `**Observed stop:** ${result.error}`);
  return lines.join("\n");
}

function refused(daemons: Daemons, cause: unknown): DaemonResult {
  return { status: "failed", error: cause instanceof Error ? cause.message : String(cause), daemons: daemons.list() };
}

const annotations = { destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

export function createDaemonStartAction(daemons: Daemons) {
  return defineAction({
    name: DAEMON_START,
    description: DAEMON_START_DESCRIPTION,
    inputSchema: daemonStartInputSchema,
    resultSchema: daemonResultSchema,
    formatResult: formatDaemonResult,
    execution: { kind: "control" },
    annotations: { title: DAEMON_START, ...annotations },
    parse: parseDaemonStartRequest,
    execute: async (request) => {
      try {
        daemons.start(request);
        return { status: "succeeded", daemons: daemons.list() };
      } catch (cause) {
        return refused(daemons, cause);
      }
    },
  });
}

export function createDaemonStopAction(daemons: Daemons) {
  return defineAction({
    name: DAEMON_STOP,
    description: DAEMON_STOP_DESCRIPTION,
    inputSchema: daemonStopInputSchema,
    resultSchema: daemonResultSchema,
    formatResult: formatDaemonResult,
    execution: { kind: "control" },
    annotations: { title: DAEMON_STOP, ...annotations, idempotentHint: true },
    parse: (input: unknown) => daemonStopInputSchema.parse(input ?? {}),
    execute: async (request) => {
      try {
        daemons.stop(request.name);
        return { status: "succeeded", daemons: daemons.list() };
      } catch (cause) {
        return refused(daemons, cause);
      }
    },
  });
}

export function createDaemonListAction(daemons: Daemons) {
  return defineAction({
    name: DAEMON_LIST,
    description: DAEMON_LIST_DESCRIPTION,
    inputSchema: daemonListInputSchema,
    resultSchema: daemonResultSchema,
    formatResult: formatDaemonResult,
    execution: { kind: "information" },
    annotations: { title: DAEMON_LIST, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parse: (input: unknown) => daemonListInputSchema.parse(input ?? {}),
    execute: async () => ({ status: "succeeded", daemons: daemons.list() }),
  });
}
