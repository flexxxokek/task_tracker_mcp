import fs from 'node:fs';
import path from 'node:path';

export interface TrackerConfig {
  projectDir: string;
  tasksDir: string;
  host: string;
  port: number;
  agentToken: string | null;
  snapshotMaxAgeHours: number;
  similarityThreshold: number;
  itemsPrivateMode: boolean;
  maxAttachmentBytes: number;
  allowedOrigins: string[];
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  webDistDir: string;
  configPath: string;
}

export class ConfigError extends Error {}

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

  const projectPick = pick('PROJECT_DIR');
  const projectRaw = projectPick ? String(projectPick.value) : './example';
  const projectDir = path.resolve(projectPick?.fromEnv ? cwd : configDir, projectRaw);

  const tasksPick = pick('TASKS_DIR');
  const tasksDir = tasksPick
    ? path.resolve(tasksPick.fromEnv ? cwd : configDir, String(tasksPick.value))
    : path.join(projectDir, 'tasks');

  const host = pick('HOST')?.value ?? '127.0.0.1';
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

  return {
    projectDir,
    tasksDir,
    host: String(host),
    port,
    agentToken,
    snapshotMaxAgeHours,
    similarityThreshold,
    itemsPrivateMode,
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
