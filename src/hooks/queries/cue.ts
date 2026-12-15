import { useQuery } from "@tanstack/react-query";

import { captureProfileRequestContext, StaleApiRequestContextError } from "@/api/client";
import { cueRequest } from "@/api/cue/request";
import { CUE_PLUGIN_ID, type CueStatus } from "@/api/cue/types";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { usePluginSettingsList } from "./pluginSettings";

export const cueKeys = {
  status: (installationId: number | null, profileId: string | null) =>
    ["cue", "status", installationId, profileId] as const,
};

/**
 * Cue's installation id when the bubble should show, otherwise null.
 *
 * Silo lists Cue (plugin id `couchnight.cue`) to signed-in profiles because
 * Cue has a user page in the sidebar. The bubble shows when Cue is listed and
 * its `GET /v1/status` answers, even when `provider_ready` is false: Cue
 * still answers exact-title asks without its model. A disabled or missing
 * Cue, or a status call that fails, hides the bubble.
 */
export function useCueInstallation(): number | null {
  const { profile } = useCurrentProfile();
  const profileId = profile?.id ?? null;
  const list = usePluginSettingsList();
  const installationId =
    list.data?.installations.find((installation) => installation.plugin_id === CUE_PLUGIN_ID)?.id ??
    null;
  const status = useQuery({
    queryKey: cueKeys.status(installationId, profileId),
    queryFn: ({ signal }) => {
      const captured = captureProfileRequestContext();
      if (installationId === null || !captured) throw new StaleApiRequestContextError();
      return cueRequest<CueStatus>(installationId, "GET", "/v1/status", {
        profile: captured,
        signal,
      });
    },
    enabled: installationId !== null && profileId !== null,
    retry: false,
    staleTime: 60_000,
  });
  return installationId !== null && status.isSuccess ? installationId : null;
}
