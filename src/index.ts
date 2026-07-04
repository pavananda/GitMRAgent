import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig } from "./config/config.js";
import { createLogger } from "./logger/logger.js";
import { createGitLabClient } from "./gitlab/client.js";
import { createScheduler } from "./scheduler/scheduler.js";
import { listMergeRequests } from "./tools/list-merge-requests.js";
import { checkConflicts } from "./tools/check-conflicts.js";
import { triggerRebaseCycle } from "./tools/trigger-rebase-cycle.js";
import { rebaseSingleMr } from "./tools/rebase-single-mr.js";
import { getStatus } from "./tools/get-status.js";
import { getMrDiff } from "./tools/get-mr-diff.js";
import { getMrDiffSummary } from "./tools/get-mr-diff-summary.js";
import { postMrInlineComment } from "./tools/post-mr-inline-comment.js";
import { postMrComment } from "./tools/post-mr-comment.js";
import { getMrDiscussions } from "./tools/get-mr-discussions.js";
import { replyToMrDiscussion } from "./tools/reply-to-mr-discussion.js";
import { resolveMrDiscussion } from "./tools/resolve-mr-discussion.js";

async function main(): Promise<void> {
  const logger = createLogger("startup");

  // Load configuration
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error("Failed to load configuration", { error: message });
    process.exit(1);
  }

  // Create GitLab client
  const client = createGitLabClient(config, logger);

  // Validate GitLab connectivity
  logger.info("Validating GitLab connection...");
  const connected = await client.validateConnection();
  if (!connected) {
    logger.error("Failed to connect to GitLab. Check GITLAB_URL and GITLAB_TOKEN.");
    process.exit(1);
  }
  logger.info("GitLab connection validated successfully");

  // Create scheduler
  const scheduler = createScheduler(client, logger, config.pollIntervalSeconds);

  // Create MCP server
  const server = new McpServer({
    name: "auto-rebase-agent",
    version: "1.0.0",
  });

  // Register tools
  server.tool(
    "list_merge_requests",
    "Returns all open Merge Requests with their conflict status",
    {},
    async () => {
      try {
        const output = await listMergeRequests(client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "check_conflicts",
    "Evaluates pairwise conflicts for all open Merge Requests and returns the analysis",
    {},
    async () => {
      try {
        const output = await checkConflicts(client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "trigger_rebase_cycle",
    "Manually initiates a full check-and-rebase cycle",
    {},
    async () => {
      try {
        const output = await triggerRebaseCycle(scheduler, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "rebase_single_mr",
    "Accepts a Merge Request IID and rebases it if non-conflicting",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request to rebase") },
    async ({ mrIid }) => {
      try {
        const output = await rebaseSingleMr({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "get_status",
    "Returns the current agent state (last cycle time, next scheduled cycle, active operations)",
    {},
    async () => {
      try {
        const output = getStatus(scheduler, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  // ============================================================
  // MR Review & Comments tools
  // ============================================================

  server.tool(
    "get_mr_diff",
    "Returns the full diff content for a Merge Request",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request") },
    async ({ mrIid }) => {
      try {
        const output = await getMrDiff({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "get_mr_diff_summary",
    "Returns a summary of changed files in a Merge Request with line counts",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request") },
    async ({ mrIid }) => {
      try {
        const output = await getMrDiffSummary({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "post_mr_inline_comment",
    "Posts an inline comment on a specific file and line in a Merge Request diff",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      filePath: z.string().min(1).describe("The file path to comment on"),
      line: z.number().int().positive().describe("The line number to comment on"),
      lineType: z.enum(["new", "old"]).describe("Whether the line is in the new or old version"),
      body: z.string().min(1).max(1_000_000).describe("The comment body (supports Markdown)"),
    },
    async ({ mrIid, filePath, line, lineType, body }) => {
      try {
        const output = await postMrInlineComment({ mrIid, filePath, line, lineType, body }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "post_mr_comment",
    "Posts a general discussion comment on a Merge Request",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      body: z.string().min(1).max(1_000_000).describe("The comment body (supports Markdown)"),
    },
    async ({ mrIid, body }) => {
      try {
        const output = await postMrComment({ mrIid, body }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "get_mr_discussions",
    "Fetches all existing discussions on a Merge Request",
    { mrIid: z.number().int().positive().describe("The IID of the Merge Request") },
    async ({ mrIid }) => {
      try {
        const output = await getMrDiscussions({ mrIid }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "reply_to_mr_discussion",
    "Replies to an existing discussion thread on a Merge Request",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      discussionId: z.string().min(1).describe("The ID of the discussion to reply to"),
      body: z.string().min(1).max(1_000_000).describe("The reply body (supports Markdown)"),
    },
    async ({ mrIid, discussionId, body }) => {
      try {
        const output = await replyToMrDiscussion({ mrIid, discussionId, body }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  server.tool(
    "resolve_mr_discussion",
    "Resolves or unresolves a discussion thread on a Merge Request",
    {
      mrIid: z.number().int().positive().describe("The IID of the Merge Request"),
      discussionId: z.string().min(1).describe("The ID of the discussion"),
      resolved: z.boolean().describe("true to resolve, false to unresolve"),
    },
    async ({ mrIid, discussionId, resolved }) => {
      try {
        const output = await resolveMrDiscussion({ mrIid, discussionId, resolved }, client, logger);
        return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
      }
    }
  );

  // Manual mode only — no auto-scheduling. Use trigger_rebase_cycle tool to run manually.

  // Connect MCP server via stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);

  logger.info("MCP server started (manual mode)", {
    gitlabUrl: config.gitlabUrl,
    projectPath: config.gitlabProjectPath,
  });
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
