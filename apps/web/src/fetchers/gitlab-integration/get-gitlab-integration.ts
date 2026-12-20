import { client } from "@kaneo/libs";

async function getGitlabIntegration(projectId: string) {
  const response = await client["gitlab-integration"].project[
    ":projectId"
  ].$get({ param: { projectId } });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response.json();
}

export default getGitlabIntegration;
