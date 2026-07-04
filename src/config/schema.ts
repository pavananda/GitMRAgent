export interface AppConfig {
  gitlabUrl: string;          // e.g. "https://git.entaingroup.com"
  gitlabToken: string;        // Personal or Project Access Token
  gitlabProjectPath: string;  // e.g. "entain/trading/tradingtools/apps/USSportsTC"
  pollIntervalSeconds: number; // default: 300
  autoSchedule: boolean;      // true = auto-rebase on schedule, false = manual only
}

export const REQUIRED_CONFIG_KEYS = ["GITLAB_URL", "GITLAB_TOKEN", "GITLAB_PROJECT_PATH"] as const;

export const DEFAULT_POLL_INTERVAL_SECONDS = 300;

export class ConfigError extends Error {
  constructor(public readonly missingKeys: string[]) {
    super(`Missing required configuration: ${missingKeys.join(", ")}`);
    this.name = "ConfigError";
  }
}
