import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  decideMainTransition,
  findFlowTaskNumber,
  parseFlowTaskNumber,
  syncGitlabIssue,
} from "../../../../apps/api/src/plugins/gitlab/sync-main-task";

const mocks = vi.hoisted(() => ({
  findTaskByNumber: vi.fn(),
  findTaskById: vi.fn(),
  isTaskInFinalState: vi.fn(),
  updateTaskStatus: vi.fn(),
  findExternalLink: vi.fn(),
  findExternalLinksByTask: vi.fn(),
  createExternalLink: vi.fn(),
  updateExternalLink: vi.fn(),
  deleteExternalLink: vi.fn(),
  resolveTargetStatus: vi.fn(),
  publishEvent: vi.fn(),
}));

vi.mock("../../../../apps/api/src/events", () => ({
  publishEvent: mocks.publishEvent,
}));

vi.mock(
  "../../../../apps/api/src/plugins/github/services/task-service",
  () => ({
    findTaskByNumber: mocks.findTaskByNumber,
    findTaskById: mocks.findTaskById,
    isTaskInFinalState: mocks.isTaskInFinalState,
    updateTaskStatus: mocks.updateTaskStatus,
  }),
);

vi.mock(
  "../../../../apps/api/src/plugins/github/services/link-manager",
  () => ({
    findExternalLink: mocks.findExternalLink,
    findExternalLinksByTask: mocks.findExternalLinksByTask,
    createExternalLink: mocks.createExternalLink,
    updateExternalLink: mocks.updateExternalLink,
    deleteExternalLink: mocks.deleteExternalLink,
  }),
);

vi.mock("../../../../apps/api/src/plugins/gitea/utils/resolve-column", () => ({
  resolveTargetStatus: mocks.resolveTargetStatus,
}));

const integration = { id: "int-1", projectId: "proj-1" };
const mainTask = {
  id: "task-1",
  projectId: "proj-1",
  number: 12,
  status: "in-progress",
  columnId: "col-progress",
  title: "앱 출시",
  userId: null,
};

function link(externalId: string, state: "opened" | "closed") {
  return {
    id: `link-${externalId}`,
    taskId: "task-1",
    integrationId: "int-1",
    resourceType: "issue",
    externalId,
    metadata: JSON.stringify({ state }),
  };
}

function issue(iid: number, state: string, description = "FLOW: NC-12") {
  return {
    iid,
    title: `sub ${iid}`,
    description,
    state,
    url: `https://gitlab.example.com/g/p/-/issues/${iid}`,
  };
}

describe("parseFlowTaskNumber", () => {
  it("finds the key case-insensitively and ignores other slugs", () => {
    expect(parseFlowTaskNumber("FLOW: nc-12 fix", "nc")).toBe(12);
    expect(parseFlowTaskNumber("[NC-7] crash", "nc")).toBe(7);
    expect(parseFlowTaskNumber("SYNC-12 and ANC-3", "nc")).toBeNull();
    expect(parseFlowTaskNumber("no key", "nc")).toBeNull();
    expect(parseFlowTaskNumber(null, "nc")).toBeNull();
  });

  it("prefers the title over the description", () => {
    expect(
      findFlowTaskNumber({ title: "NC-3 login", description: "NC-9" }, "nc"),
    ).toBe(3);
    expect(
      findFlowTaskNumber({ title: "login", description: "FLOW: NC-9" }, "nc"),
    ).toBe(9);
  });
});

describe("decideMainTransition", () => {
  const base = {
    isFinal: false,
    currentStatus: "in-progress",
    testStatus: "테스트",
  };

  it("moves to test only when every linked issue is closed", () => {
    expect(
      decideMainTransition({ ...base, linkStates: ["closed", "opened"] }),
    ).toBeNull();
    expect(
      decideMainTransition({ ...base, linkStates: ["closed", "closed"] }),
    ).toBe("test");
  });

  it("leaves tasks already in test or final columns alone", () => {
    expect(
      decideMainTransition({
        ...base,
        currentStatus: "테스트",
        linkStates: ["closed"],
      }),
    ).toBeNull();
    expect(
      decideMainTransition({ ...base, isFinal: true, linkStates: ["closed"] }),
    ).toBeNull();
    expect(
      decideMainTransition({ ...base, isFinal: true, linkStates: ["opened"] }),
    ).toBeNull();
  });

  it("reopens a task in test when a linked issue opens again", () => {
    expect(
      decideMainTransition({
        ...base,
        currentStatus: "테스트",
        linkStates: ["closed", "opened"],
      }),
    ).toBe("reopen");
    expect(decideMainTransition({ ...base, linkStates: [] })).toBeNull();
  });
});

describe("syncGitlabIssue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findTaskByNumber.mockResolvedValue(mainTask);
    mocks.findTaskById.mockResolvedValue(mainTask);
    mocks.isTaskInFinalState.mockResolvedValue(false);
    mocks.resolveTargetStatus.mockImplementation(
      async (_projectId: string, eventType: string) =>
        eventType === "all_issues_closed" ? "테스트" : "in-progress",
    );
    mocks.updateTaskStatus.mockImplementation(
      async (_id: string, status: string) => ({
        applied: true,
        before: mainTask,
        after: { ...mainTask, status },
      }),
    );
  });

  it("creates a link scoped to the integration project and keeps the task while a sibling is open", async () => {
    mocks.findExternalLink.mockResolvedValue(undefined);
    mocks.findExternalLinksByTask.mockResolvedValue([
      link("1", "closed"),
      link("2", "opened"),
    ]);

    await syncGitlabIssue(integration, "nc", issue(1, "closed"));

    expect(mocks.findTaskByNumber).toHaveBeenCalledWith("proj-1", 12);
    expect(mocks.createExternalLink).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: "task-1",
        integrationId: "int-1",
        externalId: "1",
        metadata: expect.objectContaining({ state: "closed" }),
      }),
    );
    expect(mocks.updateTaskStatus).not.toHaveBeenCalled();
    expect(mocks.publishEvent).not.toHaveBeenCalled();
  });

  it("moves the main task to test and publishes one status event when the last issue closes", async () => {
    mocks.findExternalLink.mockResolvedValue(link("2", "opened"));
    mocks.findExternalLinksByTask.mockResolvedValue([
      link("1", "closed"),
      link("2", "closed"),
      { ...link("9", "opened"), integrationId: "other-integration" },
    ]);

    await syncGitlabIssue(integration, "nc", issue(2, "closed"));

    expect(mocks.updateExternalLink).toHaveBeenCalledWith(
      "link-2",
      expect.objectContaining({
        metadata: expect.objectContaining({ state: "closed" }),
      }),
    );
    expect(mocks.updateTaskStatus).toHaveBeenCalledWith(
      "task-1",
      "테스트",
      "in-progress",
    );
    expect(mocks.publishEvent).toHaveBeenCalledTimes(1);
    expect(mocks.publishEvent).toHaveBeenCalledWith(
      "task.status_changed",
      expect.objectContaining({
        oldStatus: "in-progress",
        newStatus: "테스트",
        userId: null,
      }),
    );
  });

  it("removes the link and re-evaluates the old task when the key is dropped", async () => {
    mocks.findExternalLink.mockResolvedValue(link("3", "opened"));
    mocks.findExternalLinksByTask.mockResolvedValue([]);

    await syncGitlabIssue(integration, "nc", issue(3, "opened", "no key"));

    expect(mocks.findTaskByNumber).not.toHaveBeenCalled();
    expect(mocks.deleteExternalLink).toHaveBeenCalledWith("link-3");
    expect(mocks.createExternalLink).not.toHaveBeenCalled();
    expect(mocks.findExternalLinksByTask).toHaveBeenCalledWith("task-1");
  });
});
