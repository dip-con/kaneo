import { publishEvent } from "../../events";
import { resolveTargetStatus } from "../gitea/utils/resolve-column";
import {
  createExternalLink,
  deleteExternalLink,
  findExternalLink,
  findExternalLinksByTask,
  updateExternalLink,
} from "../github/services/link-manager";
import {
  findTaskById,
  findTaskByNumber,
  isTaskInFinalState,
  updateTaskStatus,
} from "../github/services/task-service";

export type GitlabIssue = {
  iid: number;
  title: string;
  description?: string | null;
  state: string;
  url: string;
  updated_at?: string;
};

type LinkState = "opened" | "closed";

const TEST_STATUS_FALLBACK = "테스트";
const REOPEN_STATUS_FALLBACK = "in-progress";
const RESOLVE_OPTIONS = {
  integrationType: "gitlab",
  fallbackToFirstColumn: false,
};

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseFlowTaskNumber(
  text: string | null | undefined,
  projectSlug: string,
): number | null {
  if (!text || !projectSlug) {
    return null;
  }
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(projectSlug)}-(\\d+)(?!\\d)`,
    "iu",
  );
  const match = text.match(pattern);
  return match ? Number(match[1]) : null;
}

export function findFlowTaskNumber(
  issue: Pick<GitlabIssue, "title" | "description">,
  projectSlug: string,
): number | null {
  return (
    parseFlowTaskNumber(issue.title, projectSlug) ??
    parseFlowTaskNumber(issue.description, projectSlug)
  );
}

export function decideMainTransition({
  linkStates,
  isFinal,
  currentStatus,
  testStatus,
}: {
  linkStates: LinkState[];
  isFinal: boolean;
  currentStatus: string;
  testStatus: string;
}): "test" | "reopen" | null {
  if (linkStates.length === 0 || isFinal) {
    return null;
  }
  const allClosed = linkStates.every((state) => state === "closed");
  if (allClosed) {
    return currentStatus === testStatus ? null : "test";
  }
  return currentStatus === testStatus ? "reopen" : null;
}

function linkState(metadata: string | null): LinkState {
  if (!metadata) {
    return "opened";
  }
  try {
    const parsed = JSON.parse(metadata) as { state?: unknown };
    return parsed.state === "closed" ? "closed" : "opened";
  } catch {
    return "opened";
  }
}

export async function evaluateMainTask(taskId: string, integrationId: string) {
  const task = await findTaskById(taskId);
  if (!task) {
    return;
  }

  const links = (await findExternalLinksByTask(taskId)).filter(
    (link) =>
      link.integrationId === integrationId && link.resourceType === "issue",
  );
  if (links.length === 0) {
    return;
  }

  const testStatus = await resolveTargetStatus(
    task.projectId,
    "all_issues_closed",
    TEST_STATUS_FALLBACK,
    RESOLVE_OPTIONS,
  );
  const transition = decideMainTransition({
    linkStates: links.map((link) => linkState(link.metadata)),
    isFinal: await isTaskInFinalState(task),
    currentStatus: task.status,
    testStatus,
  });
  if (!transition) {
    return;
  }

  const targetStatus =
    transition === "test"
      ? testStatus
      : await resolveTargetStatus(
          task.projectId,
          "issue_reopened",
          REOPEN_STATUS_FALLBACK,
          RESOLVE_OPTIONS,
        );

  const result = await updateTaskStatus(task.id, targetStatus, task.status);
  if (result.applied && result.before.status !== result.after.status) {
    await publishEvent("task.status_changed", {
      taskId: result.after.id,
      projectId: result.after.projectId,
      userId: null,
      oldStatus: result.before.status,
      newStatus: result.after.status,
      title: result.after.title,
      assigneeId: result.after.userId,
      type: "status_changed",
    });
  }
}

export async function syncGitlabIssue(
  integration: { id: string; projectId: string },
  projectSlug: string,
  issue: GitlabIssue,
) {
  const externalId = String(issue.iid);
  const taskNumber = findFlowTaskNumber(issue, projectSlug);
  const task = taskNumber
    ? await findTaskByNumber(integration.projectId, taskNumber)
    : undefined;
  const existing = await findExternalLink(integration.id, "issue", externalId);
  const affectedTaskIds = new Set<string>();

  if (existing && existing.taskId !== task?.id) {
    await deleteExternalLink(existing.id);
    affectedTaskIds.add(existing.taskId);
  }

  if (task) {
    const fields = {
      title: issue.title,
      url: issue.url,
      metadata: {
        state: issue.state === "closed" ? "closed" : "opened",
        updatedAt: issue.updated_at ?? null,
      },
    };
    if (existing && existing.taskId === task.id) {
      await updateExternalLink(existing.id, fields);
    } else {
      await createExternalLink({
        ...fields,
        taskId: task.id,
        integrationId: integration.id,
        resourceType: "issue",
        externalId,
      });
    }
    affectedTaskIds.add(task.id);
  }

  for (const taskId of affectedTaskIds) {
    await evaluateMainTask(taskId, integration.id);
  }
}
