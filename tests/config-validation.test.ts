import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fc from "fast-check";
import { loadConfig } from "../src/config/config.js";
import { REQUIRED_CONFIG_KEYS, ConfigError } from "../src/config/schema.js";

/**
 * Property 6: Configuration Validation Completeness
 * **Validates: Requirements 8.4**
 *
 * For any subset of required configuration keys that is missing at least one key,
 * the configuration loader returns an error listing all missing keys.
 */
describe("Property 6: Configuration Validation Completeness", () => {
  const allRequiredKeys = [...REQUIRED_CONFIG_KEYS];

  // Save original env vars to restore after each test
  let originalEnv: Record<string, string | undefined>;

  beforeEach(() => {
    originalEnv = {};
    for (const key of allRequiredKeys) {
      originalEnv[key] = process.env[key];
    }
    originalEnv["CONFIG_FILE_PATH"] = process.env["CONFIG_FILE_PATH"];
    originalEnv["POLL_INTERVAL_SECONDS"] = process.env["POLL_INTERVAL_SECONDS"];
  });

  afterEach(() => {
    // Restore original env vars
    for (const key of allRequiredKeys) {
      if (originalEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalEnv[key];
      }
    }
    if (originalEnv["CONFIG_FILE_PATH"] === undefined) {
      delete process.env["CONFIG_FILE_PATH"];
    } else {
      process.env["CONFIG_FILE_PATH"] = originalEnv["CONFIG_FILE_PATH"];
    }
    if (originalEnv["POLL_INTERVAL_SECONDS"] === undefined) {
      delete process.env["POLL_INTERVAL_SECONDS"];
    } else {
      process.env["POLL_INTERVAL_SECONDS"] = originalEnv["POLL_INTERVAL_SECONDS"];
    }
  });

  it("should return ConfigError listing all missing keys for any subset missing at least one required key", () => {
    fc.assert(
      fc.property(
        // Generate a subset of required keys (the keys that WILL be present)
        fc.subarray(allRequiredKeys, { minLength: 0, maxLength: allRequiredKeys.length - 1 }),
        (presentKeys) => {
          // Clear all config-related env vars
          for (const key of allRequiredKeys) {
            delete process.env[key];
          }
          delete process.env["CONFIG_FILE_PATH"];
          delete process.env["POLL_INTERVAL_SECONDS"];

          // Only set env vars for keys that are present in the subset
          for (const key of presentKeys) {
            process.env[key] = `test-value-for-${key}`;
          }

          // Determine which keys should be reported as missing
          const expectedMissingKeys = allRequiredKeys.filter(
            (key) => !presentKeys.includes(key)
          );

          // loadConfig() should throw a ConfigError
          let thrownError: unknown;
          try {
            loadConfig();
          } catch (err) {
            thrownError = err;
          }

          // Assert it threw
          expect(thrownError).toBeInstanceOf(ConfigError);

          // Assert the missingKeys match exactly
          const configError = thrownError as ConfigError;
          const actualMissing = [...configError.missingKeys].sort();
          const expectedMissing = [...expectedMissingKeys].sort();

          expect(actualMissing).toEqual(expectedMissing);
        }
      ),
      { numRuns: 100 }
    );
  });
});
