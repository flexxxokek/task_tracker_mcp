export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export type LogSink = (line: string) => void;

export function createLogger(level: LogLevel = 'info', sink?: LogSink): Logger {
  const threshold = LEVEL_RANK[level] ?? LEVEL_RANK.info;
  const write = (lvl: LogLevel, message: string, fields?: Record<string, unknown>): void => {
    if (LEVEL_RANK[lvl] < threshold) return;
    const time = new Date().toISOString();
    let line = `[${time}] ${lvl.toUpperCase().padEnd(5)} ${message}`;
    if (fields && Object.keys(fields).length > 0) {
      try {
        line += ` ${JSON.stringify(fields)}`;
      } catch {
        line += ' [unserializable fields]';
      }
    }
    if (sink) sink(line);
    else if (lvl === 'error' || lvl === 'warn') console.error(line);
    else console.log(line);
  };
  return {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
  };
}

export const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};
