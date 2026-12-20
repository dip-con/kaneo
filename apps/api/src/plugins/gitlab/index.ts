import type { IntegrationPlugin } from "../types";
import { validateGitlabConfig } from "./config";

// Inbound only: GitLab issue events update FLOW, FLOW never writes to GitLab.
export const gitlabPlugin: IntegrationPlugin = {
  type: "gitlab",
  name: "GitLab",
  validateConfig: validateGitlabConfig,
};
