import { describe, expect, it } from "vitest";
import {
  defaultMattermostEvents,
  normalizeMattermostConfig,
  validateMattermostConfig,
} from "../../../../apps/api/src/plugins/mattermost/config";

describe("mattermost config", () => {
  it("accepts any public https webhook URL, not only one host", async () => {
    const result = await validateMattermostConfig({
      webhookUrl: "https://93.184.216.34/hooks/abc123",
    });

    expect(result).toEqual({ valid: true });
  });

  it("rejects a plain http webhook URL", async () => {
    const result = await validateMattermostConfig({
      webhookUrl: "http://93.184.216.34/hooks/abc123",
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContain("Mattermost webhook URL must use https");
  });

  it("rejects a webhook URL that points at a loopback address", async () => {
    const result = await validateMattermostConfig({
      webhookUrl: "https://127.0.0.1/hooks/abc123",
    });

    expect(result.valid).toBe(false);
  });

  it("fills missing event toggles with the defaults", () => {
    const config = normalizeMattermostConfig({
      webhookUrl: "https://chat.example.com/hooks/abc123",
      channelName: "  ",
      events: { taskPriorityChanged: true },
    });

    expect(config.channelName).toBeUndefined();
    expect(config.events).toEqual({
      ...defaultMattermostEvents,
      taskPriorityChanged: true,
    });
  });
});
