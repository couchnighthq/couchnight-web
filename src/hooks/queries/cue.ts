import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { captureProfileRequestContext, StaleApiRequestContextError } from "@/api/client";
import { cueRequest } from "@/api/cue/request";
import {
  CUE_PLUGIN_ID,
  type CueProfileSettings,
  type CueProfileSettingsPatch,
  type CueStatus,
} from "@/api/cue/types";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { usePluginSettingsList } from "./pluginSettings";

export const cueKeys = {
  status: (installationId: number | null, profileId: string | null) =>
    ["cue", "status", installationId, profileId] as const,
  settings: (installationId: number, profileId: string | null) =>
    ["cue", "settings", installationId, profileId] as const,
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

/**
 * The active profile's Cue settings, from Cue's `GET /v1/profile/settings`.
 *
 * A failed load is not retried by itself (`retry: false`): the settings view
 * shows its failure line with Try again at once, within Cue's 15-second
 * limit. It is not reloaded by itself when the browser comes back online
 * either (`refetchOnReconnect: false`); the person decides when to try again. `networkMode: "always"` lets the request run, and fail, while the
 * browser is offline; TanStack Query's default would hold it paused on the
 * loading state until the connection returns.
 */
export function useCueSettings(installationId: number) {
  const { profile } = useCurrentProfile();
  const profileId = profile?.id ?? null;
  return useQuery({
    queryKey: cueKeys.settings(installationId, profileId),
    queryFn: ({ signal }) => {
      const captured = captureProfileRequestContext();
      if (!captured) throw new StaleApiRequestContextError();
      return cueRequest<CueProfileSettings>(installationId, "GET", "/v1/profile/settings", {
        profile: captured,
        signal,
      });
    },
    enabled: profileId !== null,
    retry: false,
    refetchOnReconnect: false,
    networkMode: "always",
  });
}

/**
 * Saves a change to the active profile's Cue settings with Cue's
 * `PUT /v1/profile/settings`, sending only the changed fields.
 *
 * The profile is captured when the save starts. Cue's answer (the full
 * settings) becomes the cached settings of that captured profile, so a save
 * that finishes after a switch to another profile never shows up in, or
 * writes over, the new profile's settings. `networkMode: "always"` makes an
 * offline save fail at once; the default would pause it and send it again by
 * itself when the connection returns.
 */
export function useSaveCueSettings(installationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: CueProfileSettingsPatch) => {
      const captured = captureProfileRequestContext();
      if (!captured) throw new StaleApiRequestContextError();
      const settings = await cueRequest<CueProfileSettings>(
        installationId,
        "PUT",
        "/v1/profile/settings",
        { body: patch, profile: captured },
      );
      queryClient.setQueryData(cueKeys.settings(installationId, captured.profileId), settings);
      return settings;
    },
    networkMode: "always",
  });
}
