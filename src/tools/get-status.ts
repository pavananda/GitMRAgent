import { Logger } from "../logger/logger.js";
import { AgentStatus } from "../types/index.js";
import { Scheduler } from "../scheduler/scheduler.js";

export interface GetStatusOutput {
  status: AgentStatus;
}

/**
 * Tool: get_status
 * Returns the current agent state (last cycle time, next scheduled cycle, active operations).
 */
export function getStatus(
  scheduler: Scheduler,
  logger: Logger
): GetStatusOutput {
  logger.info("Tool invoked: get_status");

  const status = scheduler.getStatus();

  return { status };
}
