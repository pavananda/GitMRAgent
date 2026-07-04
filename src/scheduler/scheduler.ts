import { GitLabClient } from "../gitlab/client.js";
import { Logger } from "../logger/logger.js";
import { CycleResult, AgentStatus } from "../types/index.js";
import { runCycle } from "../workflow/engine.js";

export interface Scheduler {
  start(): void;
  stop(): void;
  triggerNow(): Promise<CycleResult>;
  isRunning(): boolean;
  getStatus(): AgentStatus;
}

export function createScheduler(
  client: GitLabClient,
  logger: Logger,
  pollIntervalSeconds: number
): Scheduler {
  let intervalHandle: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let cycleInProgress = false;
  let lastCycleTime: string | null = null;
  let nextScheduledCycle: string | null = null;

  function computeNextCycleTime(): string {
    return new Date(Date.now() + pollIntervalSeconds * 1000).toISOString();
  }

  async function executeCycle(): Promise<CycleResult | null> {
    if (cycleInProgress) {
      logger.warn("Skipping scheduled cycle — previous cycle still in progress");
      return null;
    }

    cycleInProgress = true;
    try {
      const result = await runCycle(client, logger);
      lastCycleTime = new Date().toISOString();
      nextScheduledCycle = running ? computeNextCycleTime() : null;
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("Cycle execution failed", { error: message });
      lastCycleTime = new Date().toISOString();
      nextScheduledCycle = running ? computeNextCycleTime() : null;
      return null;
    } finally {
      cycleInProgress = false;
    }
  }

  const scheduler: Scheduler = {
    start() {
      if (running) {
        logger.warn("Scheduler already running");
        return;
      }

      running = true;
      nextScheduledCycle = computeNextCycleTime();
      logger.info("Scheduler started", { pollIntervalSeconds });

      intervalHandle = setInterval(() => {
        executeCycle().catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          logger.error("Unhandled error in scheduled cycle", { error: message });
        });
      }, pollIntervalSeconds * 1000);
    },

    stop() {
      if (!running) {
        logger.warn("Scheduler not running");
        return;
      }

      running = false;
      nextScheduledCycle = null;

      if (intervalHandle !== null) {
        clearInterval(intervalHandle);
        intervalHandle = null;
      }

      logger.info("Scheduler stopped");
    },

    async triggerNow(): Promise<CycleResult> {
      logger.info("Manual cycle trigger requested");

      if (cycleInProgress) {
        throw new Error("A cycle is already in progress. Please wait for it to complete.");
      }

      const result = await executeCycle();
      if (!result) {
        throw new Error("Cycle execution failed");
      }
      return result;
    },

    isRunning() {
      return running;
    },

    getStatus(): AgentStatus {
      return {
        lastCycleTime,
        nextScheduledCycle,
        isRunning: running,
        cycleInProgress,
      };
    },
  };

  return scheduler;
}
