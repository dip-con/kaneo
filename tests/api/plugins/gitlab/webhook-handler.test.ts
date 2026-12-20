import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleGitlabWebhookRequest,
  verifyGitlabToken,
} from "../../../../apps/api/src/plugins/gitlab/webhook-handler";

const mocks = vi.hoisted(() => ({
  getIntegrationWithProject: vi.fn(),
  syncGitlabIssue: vi.fn(),
}));

vi.mock(
  "../../../../apps/api/src/plugins/github/services/task-service",
  () => ({ getIntegrationWithProject: mocks.getIntegrationWithProject }),
);

vi.mock("../../../../apps/api/src/plugins/gitlab/sync-main-task", () => ({
  syncGitlabIssue: mocks.syncGitlabIssue,
}));

const secret = "s3cret-token-0123456789";
const body = JSON.stringify({
  object_kind: "issue",
  project: { path_with_namespace: "BizcoreLab/NextChamp" },
  object_attributes: {
    iid: 5,
    title: "sub",
    description: "FLOW: NC-1",
    state: "closed",
    url: "https://gitlab.example.com/bizcorelab/nextchamp/-/issues/5",
  },
});

describe("verifyGitlabToken", () => {
  it("accepts only the exact secret", () => {
    expect(verifyGitlabToken(secret, secret)).toBe(true);
    expect(verifyGitlabToken(`${secret}x`, secret)).toBe(false);
    expect(verifyGitlabToken(undefined, secret)).toBe(false);
    expect(verifyGitlabToken(secret, undefined)).toBe(false);
  });
});

describe("handleGitlabWebhookRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getIntegrationWithProject.mockResolvedValue({
      id: "int-1",
      projectId: "proj-1",
      type: "gitlab",
      isActive: true,
      config: JSON.stringify({
        projectPath: "bizcorelab/nextchamp",
        webhookSecret: secret,
      }),
      project: { slug: "nc" },
    });
  });

  it("rejects a wrong token before reading the payload", async () => {
    const result = await handleGitlabWebhookRequest(
      "int-1",
      body,
      "wrong",
      "Issue Hook",
    );
    expect(result.status).toBe(401);
    expect(mocks.syncGitlabIssue).not.toHaveBeenCalled();
  });

  it("returns 404 for a non-gitlab integration", async () => {
    mocks.getIntegrationWithProject.mockResolvedValue({ type: "gitea" });
    const result = await handleGitlabWebhookRequest(
      "int-1",
      body,
      secret,
      "Issue Hook",
    );
    expect(result.status).toBe(404);
  });

  it("syncs a valid issue hook for the configured repository", async () => {
    const result = await handleGitlabWebhookRequest(
      "int-1",
      body,
      secret,
      "Issue Hook",
    );
    expect(result.status).toBe(200);
    expect(mocks.syncGitlabIssue).toHaveBeenCalledWith(
      expect.objectContaining({ id: "int-1", projectId: "proj-1" }),
      "nc",
      expect.objectContaining({ iid: 5, state: "closed" }),
    );
  });

  it("ignores other repositories and other event types", async () => {
    const otherRepo = body.replace("BizcoreLab/NextChamp", "evil/repo");
    expect(
      (
        await handleGitlabWebhookRequest(
          "int-1",
          otherRepo,
          secret,
          "Issue Hook",
        )
      ).status,
    ).toBe(200);
    expect(
      (await handleGitlabWebhookRequest("int-1", body, secret, "Push Hook"))
        .status,
    ).toBe(200);
    expect(mocks.syncGitlabIssue).not.toHaveBeenCalled();
  });

  it("rejects a malformed issue payload", async () => {
    const result = await handleGitlabWebhookRequest(
      "int-1",
      JSON.stringify({ object_kind: "issue" }),
      secret,
      "Issue Hook",
    );
    expect(result.status).toBe(400);
  });
});
