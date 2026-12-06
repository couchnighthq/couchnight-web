// CouchNight: live choices for plugin settings fields (couchnight-web#10).

import { useQueries } from "@tanstack/react-query";

import { fetchPluginFieldOptions, type FieldOptionsResult } from "@/api/adminPluginFieldOptions";
import { captureProfileRequestContext, type ProfileRequestContextSnapshot } from "@/api/client";

import { adminKeys } from "../keys";

const FIELD_OPTIONS_STALE_TIME = 30_000;

/**
 * The cache key of one route's choices. It starts with the installations key,
 * so every plugin admin change that refreshes the installations (a settings
 * save, an enable or restart, a plugin task event) asks the route again. Silo
 * restarts a plugin before a settings save answers, so the new call sees the
 * saved settings. The rest of the key keeps one account's or profile's answer
 * from showing for another.
 */
export function pluginFieldOptionsKey(
  installationId: number,
  route: string,
  context: ProfileRequestContextSnapshot | null,
): readonly unknown[] {
  return [
    ...adminKeys.pluginInstallations(),
    installationId,
    "field-options",
    route,
    context?.serverOrigin,
    context?.authContextVersion,
    context?.profileId,
    context?.profileTokenGeneration,
  ];
}

/** What the form shows for one field: loading, the choices, or a text box with a reason. */
export type LiveFieldState = { kind: "loading" } | FieldOptionsResult;

const NO_STATE: Record<string, LiveFieldState> = {};

/**
 * The choices for each field in `routes` (field key → route), by field key.
 * Fields that share a route share one call. With no selected profile there is
 * no request context, so this returns `{}` and makes no call: the fields stay
 * plain text boxes instead of waiting on "Loading choices…" forever.
 */
export function usePluginFieldOptions(
  installationId: number,
  routes: Record<string, string>,
): Record<string, LiveFieldState> {
  const context = captureProfileRequestContext();
  const uniqueRoutes = context ? Array.from(new Set(Object.values(routes))) : [];
  const results = useQueries({
    queries: uniqueRoutes.map((route) => ({
      queryKey: pluginFieldOptionsKey(installationId, route, context),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchPluginFieldOptions(installationId, route, context!, signal),
      retry: false,
      staleTime: FIELD_OPTIONS_STALE_TIME,
    })),
  });
  if (!context) return NO_STATE;

  const byRoute = new Map<string, LiveFieldState>();
  uniqueRoutes.forEach((route, index) => {
    const result = results[index];
    // The query keeps its last answer while it asks again, so a refresh does
    // not flash "Loading choices…". An error is only a session that changed
    // under the call; the page reloads its data for the new session anyway.
    const state: LiveFieldState = result?.data
      ? result.data
      : result?.isError
        ? { kind: "unavailable", message: null }
        : { kind: "loading" };
    byRoute.set(route, state);
  });
  return Object.fromEntries(
    Object.entries(routes).map(([key, route]) => [key, byRoute.get(route)!]),
  );
}
