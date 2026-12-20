import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import db from "../database";
import { integrationTable } from "../database/schema";
import {
  type GitlabConfig,
  validateGitlabConfig,
} from "../plugins/gitlab/config";
import { handleGitlabWebhookRequest } from "../plugins/gitlab/webhook-handler";
import { gitlabIntegrationSchema } from "../schemas";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";

const gitlabIntegration = new Hono<{
  Variables: {
    userId: string;
    workspaceId: string;
    apiKey?: {
      id: string;
      userId: string;
      enabled: boolean;
    };
  };
}>();

async function findGitlabIntegration(projectId: string) {
  return db.query.integrationTable.findFirst({
    where: and(
      eq(integrationTable.projectId, projectId),
      eq(integrationTable.type, "gitlab"),
    ),
  });
}

// The secret is returned because GitLab needs it pasted into its webhook form;
// every route here requires the workspace manage_settings permission.
async function getGitlabIntegration(projectId: string) {
  const integration = await findGitlabIntegration(projectId);
  if (!integration) {
    return null;
  }
  const config = JSON.parse(integration.config) as GitlabConfig;
  return {
    id: integration.id,
    projectId: integration.projectId,
    projectPath: config.projectPath,
    webhookSecret: config.webhookSecret,
    isActive: integration.isActive,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

const gitlabIntegrationRoutes = gitlabIntegration
  .get(
    "/project/:projectId",
    describeRoute({
      operationId: "getGitlabIntegration",
      tags: ["GitLab"],
      description: "Get the GitLab issue webhook integration for a project",
      responses: {
        200: {
          description: "GitLab integration details",
          content: {
            "application/json": {
              schema: resolver(v.nullable(gitlabIntegrationSchema)),
            },
          },
        },
      },
    }),
    validator("param", v.object({ projectId: v.string() })),
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    async (c) => {
      const { projectId } = c.req.valid("param");
      return c.json(await getGitlabIntegration(projectId));
    },
  )
  .post(
    "/project/:projectId",
    describeRoute({
      operationId: "upsertGitlabIntegration",
      tags: ["GitLab"],
      description:
        "Connect a GitLab project, or change its path. A webhook secret is generated on first connect.",
      responses: {
        200: {
          description: "GitLab integration saved",
          content: {
            "application/json": {
              schema: resolver(gitlabIntegrationSchema),
            },
          },
        },
      },
    }),
    validator("param", v.object({ projectId: v.string() })),
    validator("json", v.object({ projectPath: v.string() })),
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    async (c) => {
      const { projectId } = c.req.valid("param");
      const { projectPath } = c.req.valid("json");
      const existing = await findGitlabIntegration(projectId);
      const config: GitlabConfig = {
        projectPath: projectPath.trim(),
        webhookSecret: existing
          ? (JSON.parse(existing.config) as GitlabConfig).webhookSecret
          : randomBytes(24).toString("hex"),
      };

      const validation = await validateGitlabConfig(config);
      if (!validation.valid) {
        throw new HTTPException(400, {
          message: validation.errors?.join(", ") ?? "Invalid config",
        });
      }

      if (existing) {
        await db
          .update(integrationTable)
          .set({
            config: JSON.stringify(config),
            isActive: true,
            updatedAt: new Date(),
          })
          .where(eq(integrationTable.id, existing.id));
      } else {
        await db.insert(integrationTable).values({
          projectId,
          type: "gitlab",
          config: JSON.stringify(config),
          isActive: true,
        });
      }

      return c.json(await getGitlabIntegration(projectId));
    },
  )
  .delete(
    "/project/:projectId",
    describeRoute({
      operationId: "deleteGitlabIntegration",
      tags: ["GitLab"],
      description: "Disconnect the GitLab integration for a project",
      responses: {
        200: {
          description: "GitLab integration deleted",
          content: {
            "application/json": {
              schema: resolver(v.object({ success: v.boolean() })),
            },
          },
        },
      },
    }),
    validator("param", v.object({ projectId: v.string() })),
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    async (c) => {
      const { projectId } = c.req.valid("param");
      const existing = await findGitlabIntegration(projectId);
      if (!existing) {
        throw new HTTPException(404, {
          message: "GitLab integration not found",
        });
      }
      await db
        .delete(integrationTable)
        .where(eq(integrationTable.id, existing.id));
      return c.json({ success: true });
    },
  );

export async function handleGitlabWebhookRoute(c: Context) {
  const integrationId = c.req.param("integrationId");
  if (!integrationId) {
    return c.json({ error: "Missing integration id" }, 400);
  }

  const result = await handleGitlabWebhookRequest(
    integrationId,
    await c.req.text(),
    c.req.header("x-gitlab-token"),
    c.req.header("x-gitlab-event"),
  );

  if (result.status !== 200) {
    return c.json({ error: result.message }, result.status);
  }
  return c.json({ status: result.message });
}

export default gitlabIntegrationRoutes;
