import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugifyTitle } from './core/slug.js';

export interface WorkspaceConfig {
  id: string;
  name: string;
  projectDir: string;
  tasksDir: string;
  itemsPrivateMode: boolean;
}

export interface TrackerConfig {
  /** All configured workspaces (at least one). */
  workspaces: WorkspaceConfig[];
  defaultWorkspace: string;
  /** Persistent UI/MCP state: active workspace, recent history, workspaces added from the UI. */
  stateFile: string;
  /** DeepSeek Harness workspace storage, used only for the "add from DSH" suggestions. */
  dshWorkspacesFile: string;
  /**
   * @deprecated legacy mirrors of the default workspace, kept for callers that
   * still read the single-workspace fields.
   */
  projectDir: string;
  tasksDir: string;
  itemsPrivateMode: boolean;
  host: string;
  port: number;
  agentToken: string | null;
  snapshotMaxAgeHours: number;
  similarityThreshold: number;
  maxAttachmentBytes: number;
  allowedOrigins: string[];
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  webDistDir: string;
  configPath: string;
}

export class ConfigError extends Error {}

const WORKSPACE_ID = /^[a-z0-9][a-z0-9_-]*$/;

function parseBool(value: unknown, key: string): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off', ''].includes(v)) return false;
  }
  if (typeof value === 'number') return value !== 0;
  throw new ConfigError(`Некорректное логическое значение ${key}: ${String(value)}`);
}

function parseNumber(value: unknown, key: string): number {
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) throw new ConfigError(`Некорректное число ${key}: ${String(value)}`);
  return n;
}

function parseStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

function parseWorkspaceEntries(
  raw: unknown,
  baseDir: string,
  globalPrivate: boolean,
): WorkspaceConfig[] {
  if (!Array.isArray(raw)) {
    throw new ConfigError(
      'WORKSPACES должен быть массивом объектов { id?, name?, projectDir, tasksDir? }',
    );
  }
  const taken = new Set<string>();
  const result: WorkspaceConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ConfigError('Каждый элемент WORKSPACES должен быть объектом');
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.projectDir !== 'string' || entry.projectDir.trim() === '') {
      throw new ConfigError('У workspace в WORKSPACES обязателен projectDir (строка с путём)');
    }
    const projectDir = path.resolve(baseDir, entry.projectDir);
    const explicitId = entry.id !== undefined && entry.id !== null && String(entry.id) !== '';
    let id: string;
    if (explicitId) {
      id = String(entry.id);
      if (!WORKSPACE_ID.test(id)) {
        throw new ConfigError(
          `Некорректный id workspace «${id}»: используйте латиницу в нижнем регистре, цифры, «-» и «_»`,
        );
      }
      if (taken.has(id)) throw new ConfigError(`Повторяющийся id workspace: ${id}`);
    } else {
      const source =
        typeof entry.name === 'string' && entry.name.trim() !== ''
          ? entry.name
          : path.basename(projectDir) || 'workspace';
      const base = slugifyTitle(source, 40) || 'workspace';
      id = base;
      let n = 2;
      while (taken.has(id)) {
        id = `${base}-${n}`;
        n += 1;
      }
    }
    taken.add(id);
    const name =
      typeof entry.name === 'string' && entry.name.trim() !== ''
        ? entry.name.trim()
        : path.basename(projectDir) || id;
    const tasksDir =
      typeof entry.tasksDir === 'string' && entry.tasksDir.trim() !== ''
        ? path.resolve(baseDir, entry.tasksDir)
        : path.join(projectDir, 'tasks');
    const itemsPrivateMode =
      entry.itemsPrivateMode !== undefined
        ? parseBool(entry.itemsPrivateMode, `WORKSPACES[${id}].itemsPrivateMode`)
        : globalPrivate;
    result.push({ id, name, projectDir, tasksDir, itemsPrivateMode });
  }
  if (result.length === 0) {
    throw new ConfigError('WORKSPACES не должен быть пустым массивом');
  }
  return result;
}

export interface LoadConfigOptions {
  /** Directory that contains tracker.config.json and web/dist by default. */
  rootDir?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/**
 * Load configuration from tracker.config.json and environment variables.
 * Environment variables win over the file.
 */
export function loadConfig(options: LoadConfigOptions = {}): TrackerConfig {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const rootDir = options.rootDir ?? cwd;
  const configPath = env.TRACKER_CONFIG
    ? path.resolve(cwd, env.TRACKER_CONFIG)
    : path.join(rootDir, 'tracker.config.json');
  const configDir = path.dirname(configPath);

  let fileConfig: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        fileConfig = parsed as Record<string, unknown>;
      } else {
        throw new ConfigError('tracker.config.json должен содержать JSON-объект');
      }
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(
        `Не удалось прочитать ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const pick = (key: string): { value: unknown; fromEnv: boolean } | undefined => {
    if (env[key] !== undefined && env[key] !== '') return { value: env[key], fromEnv: true };
    if (fileConfig[key] !== undefined) return { value: fileConfig[key], fromEnv: false };
    return undefined;
  };

  const host = String(pick('HOST')?.value ?? '127.0.0.1');
  const port = parseNumber(pick('PORT')?.value ?? 4317, 'PORT');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError(`PORT вне диапазона: ${port}`);
  }
  const snapshotMaxAgeHours = parseNumber(
    pick('SNAPSHOT_MAX_AGE_HOURS')?.value ?? 30,
    'SNAPSHOT_MAX_AGE_HOURS',
  );
  if (snapshotMaxAgeHours <= 0)
    throw new ConfigError('SNAPSHOT_MAX_AGE_HOURS должен быть больше 0');
  const similarityThreshold = parseNumber(
    pick('SIMILARITY_THRESHOLD')?.value ?? 0.6,
    'SIMILARITY_THRESHOLD',
  );
  if (similarityThreshold < 0 || similarityThreshold > 1) {
    throw new ConfigError('SIMILARITY_THRESHOLD должен быть в диапазоне 0..1');
  }
  const itemsPrivateMode = parseBool(
    pick('ITEMS_PRIVATE_MODE')?.value ?? false,
    'ITEMS_PRIVATE_MODE',
  );
  const maxAttachmentMb = parseNumber(pick('MAX_ATTACHMENT_MB')?.value ?? 10, 'MAX_ATTACHMENT_MB');
  if (maxAttachmentMb <= 0) throw new ConfigError('MAX_ATTACHMENT_MB должен быть больше 0');
  const logLevelRaw = String(pick('LOG_LEVEL')?.value ?? 'info').toLowerCase();
  const logLevels = ['debug', 'info', 'warn', 'error'] as const;
  const logLevel = (logLevels as readonly string[]).includes(logLevelRaw)
    ? (logLevelRaw as TrackerConfig['logLevel'])
    : 'info';
  const agentTokenRaw = pick('AGENT_TOKEN')?.value;
  const agentToken =
    agentTokenRaw === undefined || agentTokenRaw === null || String(agentTokenRaw) === ''
      ? null
      : String(agentTokenRaw);
  const allowedOrigins = parseStringList(pick('ALLOWED_ORIGINS')?.value ?? []);
  const webDistPick = pick('WEB_DIST_DIR');
  const webDistDir = webDistPick
    ? path.resolve(webDistPick.fromEnv ? cwd : configDir, String(webDistPick.value))
    : path.join(rootDir, 'web', 'dist');

  // ── workspaces ───────────────────────────────────────────────────────────
  let rawWorkspaces: unknown;
  let workspacesBaseDir = configDir;
  const workspacesFilePick = pick('WORKSPACES_FILE');
  if (workspacesFilePick) {
    const wsFile = path.resolve(
      workspacesFilePick.fromEnv ? cwd : configDir,
      String(workspacesFilePick.value),
    );
    workspacesBaseDir = path.dirname(wsFile);
    try {
      const parsedFile: unknown = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
      rawWorkspaces =
        parsedFile && typeof parsedFile === 'object' && !Array.isArray(parsedFile)
          ? (parsedFile as Record<string, unknown>).workspaces
          : parsedFile;
    } catch (error) {
      throw new ConfigError(
        `Не удалось прочитать WORKSPACES_FILE ${wsFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    const wsPick = pick('WORKSPACES');
    if (wsPick) {
      if (wsPick.fromEnv && typeof wsPick.value === 'string') {
        try {
          rawWorkspaces = JSON.parse(wsPick.value);
        } catch (error) {
          throw new ConfigError(
            `WORKSPACES (env) должен быть корректным JSON: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      } else {
        rawWorkspaces = wsPick.value;
      }
      if (wsPick.fromEnv) workspacesBaseDir = cwd;
    }
  }

  let workspaces: WorkspaceConfig[];
  if (rawWorkspaces !== undefined) {
    workspaces = parseWorkspaceEntries(rawWorkspaces, workspacesBaseDir, itemsPrivateMode);
  } else {
    const projectPick = pick('PROJECT_DIR');
    const projectRaw = projectPick ? String(projectPick.value) : './example';
    const projectDir = path.resolve(projectPick?.fromEnv ? cwd : configDir, projectRaw);
    const tasksPick = pick('TASKS_DIR');
    const tasksDir = tasksPick
      ? path.resolve(tasksPick.fromEnv ? cwd : configDir, String(tasksPick.value))
      : path.join(projectDir, 'tasks');
    workspaces = [
      {
        id: 'default',
        name: path.basename(projectDir) || 'default',
        projectDir,
        tasksDir,
        itemsPrivateMode,
      },
    ];
  }

  const defaultPick = pick('DEFAULT_WORKSPACE');
  let defaultWorkspace: string;
  if (defaultPick !== undefined) {
    defaultWorkspace = String(defaultPick.value);
    if (!workspaces.some((w) => w.id === defaultWorkspace)) {
      throw new ConfigError(
        `DEFAULT_WORKSPACE «${defaultWorkspace}» не найден. Доступные: ${workspaces.map((w) => w.id).join(', ')}`,
      );
    }
  } else {
    defaultWorkspace = workspaces[0].id;
  }

  const statePick = pick('STATE_FILE');
  const stateFile = statePick
    ? path.resolve(statePick.fromEnv ? cwd : configDir, String(statePick.value))
    : path.join(configDir, '.task-tracker-state.json');

  const dshPick = pick('DSH_WORKSPACES_FILE');
  const dshWorkspacesFile = dshPick
    ? path.resolve(dshPick.fromEnv ? cwd : configDir, String(dshPick.value))
    : path.join(os.homedir(), '.dsh', 'storages', 'workspace.json');

  const primary = workspaces.find((w) => w.id === defaultWorkspace) ?? workspaces[0];

  return {
    workspaces,
    defaultWorkspace,
    stateFile,
    dshWorkspacesFile,
    projectDir: primary.projectDir,
    tasksDir: primary.tasksDir,
    itemsPrivateMode: primary.itemsPrivateMode,
    host,
    port,
    agentToken,
    snapshotMaxAgeHours,
    similarityThreshold,
    maxAttachmentBytes: Math.floor(maxAttachmentMb * 1024 * 1024),
    allowedOrigins,
    logLevel,
    webDistDir,
    configPath,
  };
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}
