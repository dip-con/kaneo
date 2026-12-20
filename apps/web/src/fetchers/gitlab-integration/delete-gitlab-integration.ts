import { client } from "@kaneo/libs";

async function deleteGitlabIntegration(projectId: string) {
  const response = await client["gitlab-integration"].project[
    ":projectId"
  ].$delete({ param: { projectId } });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response.json();
}

export default deleteGitlabIntegration;
