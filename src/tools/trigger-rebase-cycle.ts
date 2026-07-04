import { Logger } from "../logger/logger.js";
import { CycleResult } from "../types/index.js";
import { Scheduler } from "../scheduler/scheduler.js";

export interface TriggerRebaseCycleOutput {
  result: CycleResult;
}

/**
 * Tool: trigger_rebase_cycle
 * Manually initiates a full check-and-rebase cycle.
 */
export async function triggerRebaseCycle(
  scheduler: Scheduler,
  logger: Logger
): Promise<TriggerRebaseCycleOutput> {
  logger.info("Tool invoked: trigger_rebase_cycle");

  const result = await scheduler.triggerNow();

  logger.info("trigger_rebase_cycle complete", {
    correlationId: result.correlationId,
    rebased: result.rebased,
    failed: result.failed,
  });

  return { result };
}
