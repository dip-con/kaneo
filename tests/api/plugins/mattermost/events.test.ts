import { beforeEach, describe, expect, it, vi } from "vitest";
import { postToMattermost } from "../../../../apps/api/src/plugins/mattermost/client";
import {
  formatMattermostText,
  handleTaskStatusChanged,
} from "../../../../apps/api/src/plugins/mattermost/events";

const { selectMock } = vi.hoisted(() => ({
  selectMock: vi.fn(),
}));

vi.mock("../../../../apps/api/src/plugins/mattermost/client", () => ({
  postToMattermost: vi.fn(),
}));

vi.mock("../../../../apps/api/src/database", () => ({
  default: {
    select: selectMock,
  },
}));

function taskSelectChain(rows: unknown[]) {
  const limit = () => Promise.resolve(rows);
  const where = () => ({ limit });
  const join = { innerJoin: () => ({ where }) };
  return {
    from: () => ({ innerJoin: () => join }),
  };
}

function userSelectChain(rows: unknown[]) {
  return {
    from: () => ({
      where: () => ({
        limit: () => Promise.resolve(rows),
      }),
    }),
  };
}

const statusEvent = {
  taskId: "task-1",
  projectId: "project-1",
  userId: "user-1",
  title: "Login page",
  oldStatus: "in-progress",
  newStatus: "done",
};

describe("mattermost event handlers", () => {
  beforeEach(() => {
    vi.mocked(postToMattermost).mockClear();
    selectMock.mockReset();
  });

  it("does not post when status notifications are disabled", async () => {
    await handleTaskStatusChanged(statusEvent, {
      integrationId: "integration-1",
      projectId: "project-1",
      config: {
        webhookUrl: "https://chat.example.com/hooks/abc123",
        events: { taskStatusChanged: false },
      },
    });

    expect(postToMattermost).not.toHaveBeenCalled();
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("posts a Korean status change message to the configured webhook", async () => {
    selectMock
      .mockImplementationOnce(() =>
        taskSelectChain([
          {
            title: "Login page",
            number: 12,
            status: "done",
            priority: "high",
            projectName: "NextChamp",
            projectId: "project-1",
            workspaceId: "workspace-1",
          },
        ]),
      )
      .mockImplementationOnce(() => userSelectChain([{ name: "Descode" }]));

    await handleTaskStatusChanged(statusEvent, {
      integrationId: "integration-1",
      projectId: "project-1",
      config: { webhookUrl: "https://chat.example.com/hooks/abc123" },
    });

    expect(postToMattermost).toHaveBeenCalledTimes(1);
    const [url, message] = vi.mocked(postToMattermost).mock.calls[0] ?? [];
    expect(url).toBe("https://chat.example.com/hooks/abc123");
    expect(message?.username).toBe("bizcore FLOW");
    expect(message?.text).toContain("**작업 상태 변경** · NextChamp");
    expect(message?.text).toContain("**진행 중** → **완료**");
    expect(message?.text).toContain(
      "/dashboard/workspace/workspace-1/project/project-1/task/task-1)",
    );
    expect(message?.text).toContain("작업자: Descode");
  });

  it("keeps user text from triggering channel-wide mentions", () => {
    const text = formatMattermostText("새 댓글", "ping @channel and @here", {
      taskTitle: "@all release",
      taskNumber: null,
      projectName: "NextChamp",
      taskUrl: null,
      actorName: null,
      status: null,
      priority: null,
    });

    expect(text).not.toMatch(/@(channel|all|here)\b/);
  });
});
