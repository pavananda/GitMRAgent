import { describe, it, afterEach } from "vitest";
import { writeFileSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import fc from "fast-check";
import { loadConfig } from "../src/config/config.js";

/**
 * **Validates: Requirements 8.3**
 *
 * Property 5: Configuration Precedence
 * For any configuration key present in both environment variables and config file,
 * the resolved value equals the environment variable value.
 */
describe("Property 5: Configuration Precedence", () => {
  const ENV_KEYS = ["GITLAB_URL", "GITLAB_TOKEN", "GITLAB_PROJECT_PATH"] as const;
  let tempFilePath: string | undefined;

  afterEach(() => {
    // Clean up env vars
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
    delete process.env.POLL_INTERVAL_SECONDS;
    delete process.env.CONFIG_FILE_PATH;

    // Clean up temp file
    if (tempFilePath && existsSync(tempFilePath)) {
      unlinkSync(tempFilePath);
      tempFilePath = undefined;
    }
  });

  it("env vars always take precedence over config file values", { timeout: 30000 }, () => {
    // Use a simple URL-like arbitrary to avoid slow webUrl generation
    const urlArb = fc.string({ minLength: 1, maxLength: 50 }).map((s) => `https://${s.replace(/[^a-z0-9]/gi, "a")}.example.com`);

    fc.assert(
      fc.property(
        // Generate distinct env var values and file values for each config key
        fc.record({
          envGitlabUrl: urlArb,
          envGitlabToken: fc.string({ minLength: 1, maxLength: 50 }),
          envGitlabProjectPath: fc.string({ minLength: 1, maxLength: 50 }),
          fileGitlabUrl: urlArb,
          fileGitlabToken: fc.string({ minLength: 1, maxLength: 50 }),
          fileGitlabProjectPath: fc.string({ minLength: 1, maxLength: 50 }),
        }),
        (values) => {
          // Write a temp config file with file values
          tempFilePath = join(tmpdir(), `config-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
          const fileConfig: Record<string, string> = {
            GITLAB_URL: values.fileGitlabUrl,
            GITLAB_TOKEN: values.fileGitlabToken,
            GITLAB_PROJECT_PATH: values.fileGitlabProjectPath,
          };
          writeFileSync(tempFilePath, JSON.stringify(fileConfig), "utf-8");

          // Set env vars with env values
          process.env.GITLAB_URL = values.envGitlabUrl;
          process.env.GITLAB_TOKEN = values.envGitlabToken;
          process.env.GITLAB_PROJECT_PATH = values.envGitlabProjectPath;
          process.env.CONFIG_FILE_PATH = tempFilePath;

          // Load config
          const config = loadConfig();

          // Assert env var values take precedence
          if (config.gitlabUrl !== values.envGitlabUrl) return false;
          if (config.gitlabToken !== values.envGitlabToken) return false;
          if (config.gitlabProjectPath !== values.envGitlabProjectPath) return false;

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  it("env var POLL_INTERVAL_SECONDS takes precedence over config file value", { timeout: 30000 }, () => {
    const urlArb = fc.string({ minLength: 1, maxLength: 50 }).map((s) => `https://${s.replace(/[^a-z0-9]/gi, "a")}.example.com`);

    fc.assert(
      fc.property(
        fc.record({
          envGitlabUrl: urlArb,
          envGitlabToken: fc.string({ minLength: 1, maxLength: 50 }),
          envGitlabProjectPath: fc.string({ minLength: 1, maxLength: 50 }),
          envPollInterval: fc.integer({ min: 1, max: 86400 }),
          filePollInterval: fc.integer({ min: 1, max: 86400 }),
        }),
        (values) => {
          // Write a temp config file with a different poll interval
          tempFilePath = join(tmpdir(), `config-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
          const fileConfig: Record<string, string> = {
            GITLAB_URL: values.envGitlabUrl,
            GITLAB_TOKEN: values.envGitlabToken,
            GITLAB_PROJECT_PATH: values.envGitlabProjectPath,
            POLL_INTERVAL_SECONDS: String(values.filePollInterval),
          };
          writeFileSync(tempFilePath, JSON.stringify(fileConfig), "utf-8");

          // Set env vars — including POLL_INTERVAL_SECONDS
          process.env.GITLAB_URL = values.envGitlabUrl;
          process.env.GITLAB_TOKEN = values.envGitlabToken;
          process.env.GITLAB_PROJECT_PATH = values.envGitlabProjectPath;
          process.env.POLL_INTERVAL_SECONDS = String(values.envPollInterval);
          process.env.CONFIG_FILE_PATH = tempFilePath;

          // Load config
          const config = loadConfig();

          // Assert env var poll interval takes precedence
          return config.pollIntervalSeconds === values.envPollInterval;
        }
      ),
      { numRuns: 100 }
    );
  });
});
