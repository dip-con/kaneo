import { CheckCircle, Copy, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getApiUrl } from "@/fetchers/get-api-url";
import {
  useDeleteGitlabIntegration,
  useUpsertGitlabIntegration,
} from "@/hooks/mutations/gitlab-integration/use-gitlab-integration";
import useGetGitlabIntegration from "@/hooks/queries/gitlab-integration/use-get-gitlab-integration";
import { toast } from "@/lib/toast";

function CopyField({
  label,
  value,
  secret = false,
}: {
  label: string;
  value: string;
  secret?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex gap-2">
        <Input
          readOnly
          type={secret ? "password" : "text"}
          value={value}
          aria-label={label}
        />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            toast.success(t("settings:gitlabIntegration.toast.copied"));
          }}
        >
          <Copy className="size-4" />
          {t("settings:gitlabIntegration.copy")}
        </Button>
      </div>
    </div>
  );
}

export function GitlabIntegrationSettings({
  projectId,
}: {
  projectId: string;
}) {
  const { t } = useTranslation();
  const { data: integration, isLoading } = useGetGitlabIntegration(projectId);
  const { mutateAsync: upsertIntegration, isPending: isSaving } =
    useUpsertGitlabIntegration();
  const { mutateAsync: deleteIntegration, isPending: isDeleting } =
    useDeleteGitlabIntegration();
  const [projectPath, setProjectPath] = useState("");

  useEffect(() => {
    setProjectPath(integration?.projectPath ?? "");
  }, [integration?.projectPath]);

  if (isLoading) {
    return <div className="h-24 w-full animate-pulse rounded-md bg-muted" />;
  }

  const isBusy = isSaving || isDeleting;
  const webhookUrl = integration
    ? new URL(
        getApiUrl(`/gitlab-integration/webhook/${integration.id}`),
        window.location.origin,
      ).toString()
    : "";

  const handleSave = async () => {
    try {
      await upsertIntegration({ projectId, projectPath: projectPath.trim() });
      toast.success(t("settings:gitlabIntegration.toast.saved"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("settings:gitlabIntegration.toast.saveError"),
      );
    }
  };

  const handleDelete = async () => {
    try {
      await deleteIntegration(projectId);
      toast.success(t("settings:gitlabIntegration.toast.removed"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("settings:gitlabIntegration.toast.removeError"),
      );
    }
  };

  return (
    <div className="space-y-4 rounded-md border border-border bg-sidebar p-4">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {t("settings:gitlabIntegration.connectionHint")}
        </p>
        {integration && (
          <div className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle className="size-4 text-green-600" />
            <span>{t("settings:gitlabIntegration.connected")}</span>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="text-sm font-medium" htmlFor="gitlab-project-path">
          {t("settings:gitlabIntegration.projectPathLabel")}
        </label>
        <Input
          id="gitlab-project-path"
          placeholder="group/project"
          value={projectPath}
          onChange={(event) => setProjectPath(event.target.value)}
        />
      </div>

      {integration && (
        <>
          <CopyField
            label={t("settings:gitlabIntegration.webhookUrlLabel")}
            value={webhookUrl}
          />
          <CopyField
            label={t("settings:gitlabIntegration.secretLabel")}
            value={integration.webhookSecret}
            secret
          />
          <p className="text-xs text-muted-foreground">
            {t("settings:gitlabIntegration.setupHint")}
          </p>
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={isBusy || !projectPath.trim()}
          onClick={handleSave}
        >
          {integration
            ? t("settings:gitlabIntegration.saveChanges")
            : t("settings:gitlabIntegration.connect")}
        </Button>
        {integration && (
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={handleDelete}
          >
            <Trash2 className="size-4" />
            {t("settings:gitlabIntegration.disconnect")}
          </Button>
        )}
      </div>
    </div>
  );
}
