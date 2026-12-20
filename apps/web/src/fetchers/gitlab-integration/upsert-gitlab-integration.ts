import { client } from "@kaneo/libs";

async function upsertGitlabIntegration(projectId: string, projectPath: string) {
  const response = await client["gitlab-integration"].project[
    ":projectId"
  ].$post({ param: { projectId }, json: { projectPath } });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response.json();
}

export default upsertGitlabIntegration;
