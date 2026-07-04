import { LogEntry } from "../types/index.js";

export interface Logger {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
  withCorrelationId(id: string): Logger;
}

function writeLog(
  level: LogEntry["level"],
  message: string,
  correlationId: string,
  context?: Record<string, unknown>
): void {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    correlationId,
  };

  if (context !== undefined) {
    entry.context = context;
  }

  process.stderr.write(JSON.stringify(entry) + "\n");
}

export function createLogger(defaultCorrelationId?: string): Logger {
  const correlationId = defaultCorrelationId ?? "default";

  const logger: Logger = {
    info(message: string, context?: Record<string, unknown>): void {
      writeLog("INFO", message, correlationId, context);
    },
    warn(message: string, context?: Record<string, unknown>): void {
      writeLog("WARN", message, correlationId, context);
    },
    error(message: string, context?: Record<string, unknown>): void {
      writeLog("ERROR", message, correlationId, context);
    },
    withCorrelationId(id: string): Logger {
      return createLogger(id);
    },
  };

  return logger;
}
