import { and, eq } from "drizzle-orm";
import db from "../../database";
import {
  projectTable,
  taskTable,
  userTable,
  workspaceTable,
} from "../../database/schema";
import type {
  PluginContext,
  TaskCommentCreatedEvent,
  TaskCreatedEvent,
  TaskDescriptionChangedEvent,
  TaskPriorityChangedEvent,
  TaskStatusChangedEvent,
  TaskTitleChangedEvent,
} from "../types";
import { postToMattermost } from "./client";
import type { MattermostConfig, MattermostEventKey } from "./config";
import { normalizeMattermostConfig } from "./config";

export type MattermostEventData = {
  taskTitle: string;
  taskNumber: number | null;
  projectName: string;
  taskUrl: string | null;
  actorName: string | null;
  status: string | null;
  priority: string | null;
};

const statusLabels: Record<string, string> = {
  "to-do": "할 일",
  "in-progress": "진행 중",
  "in-review": "검토 중",
  done: "완료",
  planned: "계획됨",
  archived: "보관됨",
};

const priorityLabels: Record<string, string> = {
  "no-priority": "없음",
  low: "낮음",
  medium: "보통",
  high: "높음",
  urgent: "긴급",
};

function isEnabled(config: MattermostConfig, key: MattermostEventKey): boolean {
  return config.events?.[key] ?? false;
}

// Titles and comments are user-written and land in a customer-facing channel,
// so channel-wide mentions must not fire from them.
function sanitize(text: string): string {
  return text.replace(/@(channel|all|here)\b/gi, "@\u200b$1");
}

function label(value: string | null, labels: Record<string, string>): string {
  if (!value) return "알 수 없음";
  return labels[value] ?? value;
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 1)}…`;
}

export function formatMattermostText(
  title: string,
  body: string,
  data: MattermostEventData,
): string {
  const issueKey = data.taskNumber !== null ? `#${data.taskNumber} ` : "";
  const taskTitle = sanitize(`${issueKey}${data.taskTitle}`);
  const taskLabel = data.taskUrl
    ? `[${taskTitle}](${data.taskUrl})`
    : taskTitle;

  return [
    `**${title}** · ${sanitize(data.projectName)}`,
    taskLabel,
    sanitize(body),
    `상태: ${label(data.status, statusLabels)} · 우선순위: ${label(data.priority, priorityLabels)}${data.actorName ? ` · 작업자: ${sanitize(data.actorName)}` : ""}`,
  ].join("\n");
}

async function getMattermostEventData(
  taskId: string,
  projectId: string,
  userId: string | null,
): Promise<MattermostEventData | null> {
  const [taskRow] = await db
    .select({
      title: taskTable.title,
      number: taskTable.number,
      status: taskTable.status,
      priority: taskTable.priority,
      projectName: projectTable.name,
      projectId: projectTable.id,
      workspaceId: workspaceTable.id,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
    .innerJoin(workspaceTable, eq(projectTable.workspaceId, workspaceTable.id))
    .where(and(eq(taskTable.id, taskId), eq(projectTable.id, projectId)))
    .limit(1);

  if (!taskRow) {
    return null;
  }

  const [user] = userId
    ? await db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, userId))
        .limit(1)
    : [];

  const clientUrl = process.env.KANEO_CLIENT_URL || "http://localhost:5173";
  const taskUrl = `${clientUrl}/dashboard/workspace/${taskRow.workspaceId}/project/${taskRow.projectId}/task/${taskId}`;

  return {
    taskTitle: taskRow.title,
    taskNumber: taskRow.number,
    projectName: taskRow.projectName,
    taskUrl,
    actorName: user?.name ?? null,
    status: taskRow.status,
    priority: taskRow.priority,
  };
}

async function sendMattermostMessage(
  config: MattermostConfig,
  title: string,
  body: string,
  data: MattermostEventData,
): Promise<void> {
  const clientUrl = process.env.KANEO_CLIENT_URL || "http://localhost:5173";

  await postToMattermost(config.webhookUrl, {
    text: formatMattermostText(title, body, data),
    username: "bizcore FLOW",
    icon_url: `${clientUrl}/web-app-manifest-192x192.png`,
  });
}

export async function handleTaskCreated(
  event: TaskCreatedEvent,
  context: PluginContext,
): Promise<void> {
  const config = normalizeMattermostConfig(context.config as MattermostConfig);
  if (!isEnabled(config, "taskCreated")) return;

  const data = await getMattermostEventData(
    event.taskId,
    event.projectId,
    event.userId,
  );
  if (!data) return;

  await sendMattermostMessage(
    config,
    "새 작업 등록",
    `새 작업이 추가되었습니다: **${event.title}**`,
    data,
  );
}

export async function handleTaskStatusChanged(
  event: TaskStatusChangedEvent,
  context: PluginContext,
): Promise<void> {
  const config = normalizeMattermostConfig(context.config as MattermostConfig);
  if (!isEnabled(config, "taskStatusChanged")) return;

  const data = await getMattermostEventData(
    event.taskId,
    event.projectId,
    event.userId,
  );
  if (!data) return;

  await sendMattermostMessage(
    config,
    "작업 상태 변경",
    `**${label(event.oldStatus, statusLabels)}** → **${label(event.newStatus, statusLabels)}**`,
    data,
  );
}

export async function handleTaskPriorityChanged(
  event: TaskPriorityChangedEvent,
  context: PluginContext,
): Promise<void> {
  const config = normalizeMattermostConfig(context.config as MattermostConfig);
  if (!isEnabled(config, "taskPriorityChanged")) return;

  const data = await getMattermostEventData(
    event.taskId,
    event.projectId,
    event.userId,
  );
  if (!data) return;

  await sendMattermostMessage(
    config,
    "작업 우선순위 변경",
    `**${label(event.oldPriority, priorityLabels)}** → **${label(event.newPriority, priorityLabels)}**`,
    data,
  );
}

export async function handleTaskTitleChanged(
  event: TaskTitleChangedEvent,
  context: PluginContext,
): Promise<void> {
  const config = normalizeMattermostConfig(context.config as MattermostConfig);
  if (!isEnabled(config, "taskTitleChanged")) return;

  const data = await getMattermostEventData(
    event.taskId,
    event.projectId,
    event.userId,
  );
  if (!data) return;

  await sendMattermostMessage(
    config,
    "작업 제목 변경",
    `**${truncate(event.oldTitle, 120)}** → **${truncate(event.newTitle, 120)}**`,
    data,
  );
}

export async function handleTaskDescriptionChanged(
  event: TaskDescriptionChangedEvent,
  context: PluginContext,
): Promise<void> {
  const config = normalizeMattermostConfig(context.config as MattermostConfig);
  if (!isEnabled(config, "taskDescriptionChanged")) return;

  const data = await getMattermostEventData(
    event.taskId,
    event.projectId,
    event.userId,
  );
  if (!data) return;

  await sendMattermostMessage(
    config,
    "작업 설명 변경",
    `작업 설명이 수정되었습니다${event.newDescription ? `: ${truncate(event.newDescription.replace(/\s+/g, " "), 160)}` : "."}`,
    data,
  );
}

export async function handleTaskCommentCreated(
  event: TaskCommentCreatedEvent,
  context: PluginContext,
): Promise<void> {
  const config = normalizeMattermostConfig(context.config as MattermostConfig);
  if (!isEnabled(config, "taskCommentCreated")) return;

  const data = await getMattermostEventData(
    event.taskId,
    event.projectId,
    event.userId,
  );
  if (!data) return;

  await sendMattermostMessage(
    config,
    "새 댓글",
    truncate(event.comment.replace(/\s+/g, " "), 200),
    data,
  );
}
