/**
 * Host half of the @local/task-tracker bundle.
 *
 * Starts the tracker server with `npm start` in this repository when DeepSeek
 * Harness boots and the server is not already running, and stops the server it
 * started when the plugin is disposed / Harness exits. A server that was
 * already running before (for example started manually in a terminal) is left
 * untouched.
 *
 * Config (row `task-tracker` in cordis.patch.yml, all optional):
 *   autoStart: boolean       default true; false disables the lifecycle entirely
 *   projectDir: string       default: repository root inferred from this file
 *   url: string              default: read HOST/PORT from tracker.config.json
 *   command / args:          default: `npm` + `['start']`
 *   startTimeoutMs: number   default 60000 (the `npm start` prestart build is included)
 *   stateFile / logFile:     default: os.tmpdir()/task-tracker-autostart-<hash>.*
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_DIR = path.resolve(PLUGIN_DIR, '..', '..');
const TAG = '[task-tracker]';

const exitStoppers = new Set();
let exitHookInstalled = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message, fields) {
  if (fields === undefined) console.log(`${TAG} ${message}`);
  else console.log(`${TAG} ${message} ${JSON.stringify(fields)}`);
}

function warn(message, fields) {
  if (fields === undefined) console.warn(`${TAG} ${message}`);
  else console.warn(`${TAG} ${message} ${JSON.stringify(fields)}`);
}

/** One process-level hook covers plugin reloads without piling up exit listeners. */
function ensureExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once('exit', () => {
    for (const stopper of exitStoppers) {
      try {
        stopper();
      } catch {
        // best effort on process exit
      }
    }
  });
}

function findExecutable(name, extraDirs = []) {
  if (name.includes('/') || name.includes('\\')) {
    try {
      if (fs.existsSync(name)) return name;
    } catch {
      // fall through
    }
    return name;
  }
  const extensions = process.platform === 'win32' ? ['.cmd', '.exe', ''] : [''];
  const dirs = [...(process.env.PATH || '').split(path.delimiter).filter(Boolean), ...extraDirs];
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, `${name}${ext}`);
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        // keep looking
      }
    }
  }
  return name;
}

function locateNpm() {
  if (process.platform === 'win32') return findExecutable('npm', []);
  return findExecutable('npm', ['/usr/sbin', '/usr/local/bin', '/usr/bin']);
}

/** DSH may be launched from a desktop environment with a minimal PATH. */
function childEnv() {
  const env = { ...process.env };
  if (process.platform !== 'win32') {
    const parts = (env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of ['/usr/sbin', '/usr/local/bin', '/usr/bin', '/bin']) {
      if (!parts.includes(dir)) parts.push(dir);
    }
    env.PATH = parts.join(path.delimiter);
  }
  return env;
}

function resolveTrackerUrl(explicit, projectDir) {
  if (typeof explicit === 'string' && explicit.trim() !== '') {
    return explicit.trim().replace(/\/+$/, '');
  }
  let host = '127.0.0.1';
  let port = 4317;
  try {
    const file = JSON.parse(fs.readFileSync(path.join(projectDir, 'tracker.config.json'), 'utf8'));
    if (typeof file.PORT === 'number' && Number.isInteger(file.PORT) && file.PORT > 0) {
      port = file.PORT;
    }
    if (
      typeof file.HOST === 'string' &&
      file.HOST.trim() !== '' &&
      file.HOST !== '0.0.0.0' &&
      file.HOST !== '::'
    ) {
      host = file.HOST;
    }
  } catch {
    // default host/port
  }
  return `http://${host}:${port}`;
}

function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const projectDir = path.resolve(
    String(input.projectDir || process.env.TASK_TRACKER_PROJECT_DIR || DEFAULT_PROJECT_DIR),
  );
  const url = resolveTrackerUrl(input.url, projectDir);
  const key = crypto.createHash('sha1').update(projectDir).digest('hex').slice(0, 10);
  const stateFile =
    typeof input.stateFile === 'string' && input.stateFile.trim() !== ''
      ? path.resolve(input.stateFile)
      : path.join(os.tmpdir(), `task-tracker-autostart-${key}.json`);
  const logFile =
    typeof input.logFile === 'string' && input.logFile.trim() !== ''
      ? path.resolve(input.logFile)
      : path.join(os.tmpdir(), `task-tracker-autostart-${key}.log`);
  const explicitCommand =
    typeof input.command === 'string' && input.command.trim() !== '' ? input.command.trim() : null;
  const command = explicitCommand
    ? findExecutable(explicitCommand, ['/usr/sbin', '/usr/local/bin', '/usr/bin'])
    : locateNpm();
  const args = Array.isArray(input.args) ? input.args.map(String) : ['start'];
  const timeout = Number(input.startTimeoutMs);
  const startTimeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : 60000;
  return {
    autoStart: input.autoStart !== false,
    projectDir,
    url,
    healthUrl: `${url}/api/health`,
    stateFile,
    logFile,
    command,
    args,
    startTimeoutMs,
  };
}

function readState(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (
      data &&
      Number.isInteger(data.pid) &&
      data.pid > 0 &&
      typeof data.projectDir === 'string' &&
      typeof data.url === 'string'
    ) {
      return data;
    }
  } catch {
    // missing or invalid state
  }
  return null;
}

function writeState(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  } catch (error) {
    warn('failed to write autostart state file', {
      file,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function removeState(file) {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // ignore
  }
}

function targetOf(state) {
  return {
    pid: state.pid,
    groupPid:
      process.platform !== 'win32' && Number.isInteger(state.groupPid) ? state.groupPid : null,
  };
}

function targetAlive(target) {
  if (!target || !target.pid) return false;
  if (process.platform === 'win32' || !target.groupPid) {
    try {
      process.kill(target.pid, 0);
      return true;
    } catch (error) {
      return Boolean(error && error.code === 'EPERM');
    }
  }
  try {
    process.kill(-target.groupPid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === 'EPERM');
  }
}

function killTarget(target, signal) {
  if (!target || !target.pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(target.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      // ignore
    }
    return;
  }
  if (target.groupPid) {
    try {
      process.kill(-target.groupPid, signal);
      return;
    } catch {
      // group already gone; fall back to the leader pid
    }
  }
  try {
    process.kill(target.pid, signal);
  } catch {
    // already gone
  }
}

async function isHealthy(healthUrl, timeoutMs = 1200) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(healthUrl, { signal: controller.signal });
      if (!response.ok) return false;
      try {
        await response.arrayBuffer();
      } catch {
        // ignore body errors
      }
      return true;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

function waitForHealth(healthUrl, timeoutMs, aborted) {
  const deadline = Date.now() + timeoutMs;
  return (async () => {
    while (Date.now() < deadline) {
      if (aborted && aborted()) return false;
      if (await isHealthy(healthUrl)) return true;
      await sleep(350);
    }
    return false;
  })();
}

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig);
  if (!config.autoStart) return;

  const state = {
    disposed: false,
    owned: false,
    target: null,
    child: null,
  };

  /** Synchronously signals the owned process group, then waits for it to leave. */
  const stopOwned = () => {
    if (!state.owned || !state.target) return Promise.resolve();
    const target = state.target;
    state.owned = false;
    state.target = null;
    log('stopping tracker started by DeepSeek Harness', { pid: target.pid });
    killTarget(target, 'SIGTERM');
    return (async () => {
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline && targetAlive(target)) await sleep(120);
      if (targetAlive(target)) {
        killTarget(target, 'SIGKILL');
        const killDeadline = Date.now() + 1000;
        while (Date.now() < killDeadline && targetAlive(target)) await sleep(100);
      }
      removeState(config.stateFile);
      log('tracker stopped', { pid: target.pid });
    })().catch((error) => {
      warn('failed to stop tracker', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  };

  const cleanup = () => {
    state.disposed = true;
    if (state.stopper) exitStoppers.delete(state.stopper);
    return stopOwned();
  };

  const ensureStarted = async () => {
    try {
      const existing = readState(config.stateFile);
      if (await isHealthy(config.healthUrl)) {
        if (
          existing &&
          existing.projectDir === config.projectDir &&
          existing.url === config.url &&
          targetAlive(targetOf(existing))
        ) {
          state.owned = true;
          state.target = targetOf(existing);
          log('tracker is already running from a previous DSH start; taking ownership', {
            url: config.url,
            pid: state.target.pid,
          });
          return;
        }
        if (existing) removeState(config.stateFile);
        log('tracker is already running outside DeepSeek Harness; leaving it untouched', {
          url: config.url,
        });
        return;
      }

      if (existing) {
        const previous = targetOf(existing);
        const matches = existing.projectDir === config.projectDir && existing.url === config.url;
        if (matches && targetAlive(previous)) {
          state.owned = true;
          state.target = previous;
          log('waiting for previously started tracker process to become healthy', {
            url: config.url,
            pid: previous.pid,
          });
          const ok = await waitForHealth(
            config.healthUrl,
            config.startTimeoutMs,
            () => state.disposed,
          );
          if (ok) return;
          if (state.disposed) return;
          log('previously started tracker did not become healthy; stopping it');
          await stopOwned();
          if (state.disposed) return;
        } else {
          removeState(config.stateFile);
        }
      }

      if (state.disposed) return;

      let logFd = 'ignore';
      try {
        fs.mkdirSync(path.dirname(config.logFile), { recursive: true });
        logFd = fs.openSync(config.logFile, 'a');
      } catch {
        logFd = 'ignore';
      }
      const childProcess = spawn(config.command, config.args, {
        cwd: config.projectDir,
        env: childEnv(),
        detached: process.platform !== 'win32',
        stdio: ['ignore', logFd, logFd],
        shell: process.platform === 'win32',
        windowsHide: true,
      });
      if (typeof logFd === 'number') {
        try {
          fs.closeSync(logFd);
        } catch {
          // ignore
        }
      }

      let spawnFailed = false;
      let childExited = false;
      childProcess.once('error', (error) => {
        spawnFailed = true;
        warn('failed to start tracker process', {
          command: config.command,
          error: error.message,
        });
        if (state.child === childProcess) {
          state.owned = false;
          state.target = null;
          state.child = null;
        }
        removeState(config.stateFile);
      });
      childProcess.once('exit', (code, signal) => {
        childExited = true;
        log('tracker process exited', { code, signal });
        if (state.owned && state.child === childProcess) {
          state.owned = false;
          state.target = null;
          state.child = null;
          removeState(config.stateFile);
        }
      });

      if (!childProcess.pid) {
        await sleep(100);
        log('tracker process could not be spawned', {
          command: config.command,
          error: spawnFailed ? 'spawn error' : 'no pid',
        });
        return;
      }

      state.owned = true;
      state.child = childProcess;
      state.target = {
        pid: childProcess.pid,
        groupPid: process.platform !== 'win32' ? childProcess.pid : null,
      };
      writeState(config.stateFile, {
        pid: childProcess.pid,
        groupPid: process.platform !== 'win32' ? childProcess.pid : null,
        projectDir: config.projectDir,
        url: config.url,
        startedAt: new Date().toISOString(),
        command: config.command,
        args: config.args,
      });
      log('starting tracker (npm start)', {
        projectDir: config.projectDir,
        pid: childProcess.pid,
        url: config.url,
        logFile: config.logFile,
      });

      const ok = await waitForHealth(config.healthUrl, config.startTimeoutMs, () => {
        return state.disposed || spawnFailed || childExited || state.child !== childProcess;
      });
      if (ok) {
        log('tracker is ready', { url: config.url });
      } else if (!state.disposed) {
        warn('tracker did not become healthy in time; stopping started process', {
          url: config.url,
          logFile: config.logFile,
        });
        await stopOwned();
      }
    } catch (error) {
      warn('autostart failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  ensureExitHook();
  state.stopper = () => {
    if (state.owned && state.target) {
      killTarget(state.target, 'SIGTERM');
      removeState(config.stateFile);
    }
  };
  exitStoppers.add(state.stopper);

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      void ensureStarted();
      return cleanup;
    }, 'task-tracker: autostart');
  } else if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      void cleanup();
    });
    void ensureStarted();
  } else {
    void ensureStarted();
  }
}

/** Exposed for tests; production code only uses apply(). */
export const __internals = { normalizeConfig, resolveTrackerUrl, locateNpm };
