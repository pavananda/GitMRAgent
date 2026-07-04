import { readFileSync } from "node:fs";
import {
  AppConfig,
  REQUIRED_CONFIG_KEYS,
  DEFAULT_POLL_INTERVAL_SECONDS,
  ConfigError,
} from "./schema.js";

/**
 * Loads configuration from environment variables and an optional JSON config file.
 * Environment variables take precedence over config file values.
 * Throws ConfigError if any required keys are missing from both sources.
 */
export function loadConfig(): AppConfig {
  // 1. Try to load config file if CONFIG_FILE_PATH is set
  let fileConfig: Record<string, string | undefined> = {};
  const configFilePath = process.env.CONFIG_FILE_PATH;

  if (configFilePath) {
    try {
      const raw = readFileSync(configFilePath, "utf-8");
      fileConfig = JSON.parse(raw) as Record<string, string | undefined>;
    } catch (err) {
      throw new Error(
        `Failed to read config file at "${configFilePath}": ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // 2. Merge env vars over file config (env takes precedence)
  const resolve = (key: string): string | undefined =>
    process.env[key] ?? fileConfig[key] ?? undefined;

  const gitlabUrl = resolve("GITLAB_URL");
  const gitlabToken = resolve("GITLAB_TOKEN");
  const gitlabProjectPath = resolve("GITLAB_PROJECT_PATH");
  const pollIntervalRaw = resolve("POLL_INTERVAL_SECONDS");
  const autoScheduleRaw = resolve("AUTO_SCHEDULE");

  // 3. Validate all required keys are present
  const missingKeys: string[] = [];
  for (const key of REQUIRED_CONFIG_KEYS) {
    if (!resolve(key)) {
      missingKeys.push(key);
    }
  }

  if (missingKeys.length > 0) {
    throw new ConfigError(missingKeys);
  }

  // 4. Return AppConfig
  const pollIntervalSeconds = pollIntervalRaw
    ? parseInt(pollIntervalRaw, 10)
    : DEFAULT_POLL_INTERVAL_SECONDS;

  return {
    gitlabUrl: gitlabUrl!,
    gitlabToken: gitlabToken!,
    gitlabProjectPath: gitlabProjectPath!,
    pollIntervalSeconds: Number.isNaN(pollIntervalSeconds)
      ? DEFAULT_POLL_INTERVAL_SECONDS
      : pollIntervalSeconds,
    autoSchedule: autoScheduleRaw?.toLowerCase() === "true",
  };
}
