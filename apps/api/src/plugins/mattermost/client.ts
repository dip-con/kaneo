import * as Sentry from "@sentry/node";
import { assertPublicMattermostDestination } from "./config";

export type MattermostMessage = {
  text: string;
  username?: string;
  icon_url?: string;
};

const MATTERMOST_TIMEOUT_MS = 10_000;

export async function postToMattermost(
  webhookUrl: string,
  message: MattermostMessage,
): Promise<void> {
  await assertPublicMattermostDestination(webhookUrl);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), MATTERMOST_TIMEOUT_MS);

  try {
    Sentry.addBreadcrumb({
      category: "integration",
      level: "info",
      data: { integration: "mattermost" },
    });
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Mattermost webhook request failed (${response.status}): ${errorText}`,
      );
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        `Mattermost webhook request timed out after ${MATTERMOST_TIMEOUT_MS}ms`,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
