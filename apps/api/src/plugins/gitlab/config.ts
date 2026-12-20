import * as v from "valibot";

export const gitlabConfigSchema = v.object({
  projectPath: v.pipe(
    v.string(),
    v.trim(),
    v.regex(
      /^[\w.-]+(\/[\w.-]+)+$/,
      "GitLab project path must look like group/project",
    ),
  ),
  webhookSecret: v.pipe(v.string(), v.minLength(16)),
});

export type GitlabConfig = v.InferOutput<typeof gitlabConfigSchema>;

export async function validateGitlabConfig(
  config: unknown,
): Promise<{ valid: boolean; errors?: string[] }> {
  const result = v.safeParse(gitlabConfigSchema, config);
  if (result.success) {
    return { valid: true };
  }
  return {
    valid: false,
    errors: result.issues.map((issue) => issue.message),
  };
}
