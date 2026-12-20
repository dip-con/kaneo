import { timingSafeEqual } from "node:crypto";
import * as v from "valibot";
import { getIntegrationWithProject } from "../github/services/task-service";
import type { GitlabConfig } from "./config";
import { syncGitlabIssue } from "./sync-main-task";

const issueHookSchema = v.object({
  object_kind: v.literal("issue"),
  project: v.object({ path_with_namespace: v.string() }),
  object_attributes: v.object({
    iid: v.number(),
    title: v.string(),
    description: v.optional(v.nullable(v.string())),
    state: v.string(),
    url: v.string(),
    updated_at: v.optional(v.string()),
  }),
});

export type GitlabWebhookResult = {
  status: 200 | 400 | 401 | 404;
  message: string;
};

export function verifyGitlabToken(
  provided: string | undefined,
  secret: string | undefined,
): boolean {
  if (!provided || !secret) {
    return false;
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleGitlabWebhookRequest(
  integrationId: string,
  rawBody: string,
  tokenHeader: string | undefined,
  eventHeader: string | undefined,
): Promise<GitlabWebhookResult> {
  const integration = await getIntegrationWithProject(integrationId);
  if (integration?.type !== "gitlab") {
    return { status: 404, message: "GitLab integration not found" };
  }

  let config: Partial<GitlabConfig>;
  try {
    config = JSON.parse(integration.config) as Partial<GitlabConfig>;
  } catch {
    return { status: 400, message: "Invalid integration config" };
  }

  if (!verifyGitlabToken(tokenHeader, config.webhookSecret)) {
    return { status: 401, message: "Invalid webhook token" };
  }

  if (!integration.isActive || eventHeader !== "Issue Hook") {
    return { status: 200, message: "ignored" };
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { status: 400, message: "Invalid JSON payload" };
  }

  const parsed = v.safeParse(issueHookSchema, body);
  if (!parsed.success) {
    return { status: 400, message: "Invalid issue payload" };
  }

  const payloadPath = parsed.output.project.path_with_namespace.toLowerCase();
  if (payloadPath !== config.projectPath?.toLowerCase()) {
    console.warn(
      `[GitLab Webhook] Ignoring ${payloadPath} for integration ${integration.id} (expects ${config.projectPath})`,
    );
    return { status: 200, message: "ignored" };
  }

  await syncGitlabIssue(
    integration,
    integration.project.slug,
    parsed.output.object_attributes,
  );
  return { status: 200, message: "success" };
}
