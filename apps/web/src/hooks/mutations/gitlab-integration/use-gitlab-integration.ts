import { useMutation, useQueryClient } from "@tanstack/react-query";
import deleteGitlabIntegration from "@/fetchers/gitlab-integration/delete-gitlab-integration";
import upsertGitlabIntegration from "@/fetchers/gitlab-integration/upsert-gitlab-integration";

export function useUpsertGitlabIntegration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      projectId,
      projectPath,
    }: {
      projectId: string;
      projectPath: string;
    }) => upsertGitlabIntegration(projectId, projectPath),
    onSuccess: (_, { projectId }) => {
      void queryClient.invalidateQueries({
        queryKey: ["gitlab-integration", projectId],
      });
    },
  });
}

export function useDeleteGitlabIntegration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (projectId: string) => deleteGitlabIntegration(projectId),
    onSuccess: (_, projectId) => {
      void queryClient.invalidateQueries({
        queryKey: ["gitlab-integration", projectId],
      });
    },
  });
}
