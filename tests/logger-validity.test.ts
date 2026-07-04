import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { createLogger } from "../src/logger/logger.js";

/**
 * **Validates: Requirements 9.1**
 *
 * Property 8: Structured Log Validity
 * Every log entry emitted by the logger is valid JSON and contains required fields
 * (timestamp, level, message, correlationId).
 */
describe("Property 8: Structured Log Validity", () => {
  const logLevelArb = fc.constantFrom("info", "warn", "error") as fc.Arbitrary<
    "info" | "warn" | "error"
  >;

  const contextArb = fc.oneof(
    fc.constant(undefined),
    fc.dictionary(fc.string({ minLength: 1, maxLength: 20 }), fc.jsonValue())
  );

  function captureStdout(fn: () => void): string {
    let captured = "";
    const originalWrite = process.stdout.write;
    process.stdout.write = ((chunk: string | Uint8Array) => {
      captured += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      fn();
    } finally {
      process.stdout.write = originalWrite;
    }
    return captured;
  }

  it("every log entry is valid JSON containing timestamp, level, message, and correlationId", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 200 }),
        fc.string({ minLength: 1, maxLength: 100 }),
        logLevelArb,
        contextArb,
        (message, correlationId, level, context) => {
          const logger = createLogger(correlationId);

          const output = captureStdout(() => {
            logger[level](message, context);
          });

          // Output should be parseable as JSON
          const lines = output.trim().split("\n");
          expect(lines.length).toBe(1);

          const parsed = JSON.parse(lines[0]);

          // Required fields exist
          expect(parsed).toHaveProperty("timestamp");
          expect(parsed).toHaveProperty("level");
          expect(parsed).toHaveProperty("message");
          expect(parsed).toHaveProperty("correlationId");

          // timestamp is a valid ISO date
          const date = new Date(parsed.timestamp);
          expect(date.toISOString()).toBe(parsed.timestamp);

          // level is one of INFO, WARN, ERROR
          expect(["INFO", "WARN", "ERROR"]).toContain(parsed.level);

          // level matches the method called
          expect(parsed.level).toBe(level.toUpperCase());

          // message matches input
          expect(parsed.message).toBe(message);

          // correlationId matches input
          expect(parsed.correlationId).toBe(correlationId);

          // If context was provided, it appears in the output
          // Compare via JSON round-trip since JSON.stringify normalizes values like -0 to 0
          if (context !== undefined) {
            expect(parsed).toHaveProperty("context");
            expect(parsed.context).toEqual(JSON.parse(JSON.stringify(context)));
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it("withCorrelationId produces logs with the new correlationId", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 200 }),
        fc.string({ minLength: 1, maxLength: 100 }),
        fc.string({ minLength: 1, maxLength: 100 }),
        logLevelArb,
        (message, originalId, newId, level) => {
          const logger = createLogger(originalId).withCorrelationId(newId);

          const output = captureStdout(() => {
            logger[level](message);
          });

          const parsed = JSON.parse(output.trim());

          // correlationId should be the new one
          expect(parsed.correlationId).toBe(newId);
          expect(parsed.message).toBe(message);
          expect(parsed.level).toBe(level.toUpperCase());
        }
      ),
      { numRuns: 100 }
    );
  });
});
