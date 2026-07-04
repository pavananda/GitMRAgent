// MCP tools module - barrel file

// Existing tools
export { listMergeRequests } from "./list-merge-requests.js";
export type { MergeRequestWithStatus, ListMergeRequestsOutput } from "./list-merge-requests.js";
export { checkConflicts } from "./check-conflicts.js";
export type { CheckConflictsOutput } from "./check-conflicts.js";
export { triggerRebaseCycle } from "./trigger-rebase-cycle.js";
export type { TriggerRebaseCycleOutput } from "./trigger-rebase-cycle.js";
export { rebaseSingleMr } from "./rebase-single-mr.js";
export type { RebaseSingleMrInput, RebaseSingleMrOutput } from "./rebase-single-mr.js";
export { getStatus } from "./get-status.js";
export type { GetStatusOutput } from "./get-status.js";

// MR Review & Comments tools
export { getMrDiff } from "./get-mr-diff.js";
export type { GetMrDiffInput, GetMrDiffOutput } from "./get-mr-diff.js";
export { getMrDiffSummary, countDiffLines } from "./get-mr-diff-summary.js";
export type { GetMrDiffSummaryInput, GetMrDiffSummaryOutput } from "./get-mr-diff-summary.js";
export { postMrInlineComment } from "./post-mr-inline-comment.js";
export type { PostMrInlineCommentInput, PostMrInlineCommentOutput } from "./post-mr-inline-comment.js";
export { postMrComment } from "./post-mr-comment.js";
export type { PostMrCommentInput, PostMrCommentOutput } from "./post-mr-comment.js";
export { getMrDiscussions } from "./get-mr-discussions.js";
export type { GetMrDiscussionsInput, GetMrDiscussionsOutput } from "./get-mr-discussions.js";
export { replyToMrDiscussion } from "./reply-to-mr-discussion.js";
export type { ReplyToMrDiscussionInput, ReplyToMrDiscussionOutput } from "./reply-to-mr-discussion.js";
export { resolveMrDiscussion } from "./resolve-mr-discussion.js";
export type { ResolveMrDiscussionInput, ResolveMrDiscussionOutput } from "./resolve-mr-discussion.js";
