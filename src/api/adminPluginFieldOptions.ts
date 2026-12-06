// CouchNight: live choices for a plugin settings field. A plugin marks a text
// field of its settings with `x-couchnight-options-route` (see
// OPTIONS_ROUTE_KEYWORD in src/components/admin/plugins/schemaFormUtils.ts),
// and the settings form asks that route of the same plugin for the choices.

import {
  fetchWithSession,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { V2_CLIENT_HEADERS } from "@/api/v2/request";
import type { SchemaOption } from "@/components/admin/plugins/schemaFormUtils";
import { pluginRouteHref } from "@/lib/pluginRouteHref";

/**
 * How long one call may take, answer body included. Silo ends a plugin route
 * after 10 seconds, so a call still open after 15 is stuck on the network.
 */
export const FIELD_OPTIONS_TIMEOUT_MS = 15_000;

/**
 * What the form shows for one field: the choices, or a text box with a reason.
 * `message` is the plugin's own reason, or null when the form should show its
 * general one (Silo's plain-text errors, a network failure, a timeout, an
 * answer that does not follow the contract).
 */
export type FieldOptionsResult =
  | { kind: "options"; options: SchemaOption[] }
  | { kind: "unavailable"; message: string | null };

const UNAVAILABLE: FieldOptionsResult = { kind: "unavailable", message: null };

function nonEmptyMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const message = (body as { message?: unknown }).message;
  return typeof message === "string" && message.trim() !== "" ? message : null;
}

/**
 * Reads the route's answer `{success, message, options: [{value, label}]}`.
 * Repeated values keep their first option, and an option with no label is
 * labelled with its value. An empty list counts as unavailable: a dropdown
 * with nothing in it leaves the admin no way to type a value.
 */
export function parseFieldOptions(body: unknown): FieldOptionsResult {
  if (typeof body !== "object" || body === null) return UNAVAILABLE;
  const { success, options } = body as { success?: unknown; options?: unknown };
  if (typeof success !== "boolean") return UNAVAILABLE;
  if (!success) return { kind: "unavailable", message: nonEmptyMessage(body) };
  if (!Array.isArray(options)) return UNAVAILABLE;

  const seen = new Set<string>();
  const parsed: SchemaOption[] = [];
  for (const option of options as unknown[]) {
    if (typeof option !== "object" || option === null) return UNAVAILABLE;
    const { value, label } = option as { value?: unknown; label?: unknown };
    if (typeof value !== "string") return UNAVAILABLE;
    if (label !== undefined && typeof label !== "string") return UNAVAILABLE;
    if (seen.has(value)) continue;
    seen.add(value);
    parsed.push({ value, label: label || value });
  }
  if (parsed.length === 0) return { kind: "unavailable", message: nonEmptyMessage(body) };
  return { kind: "options", options: parsed };
}

async function jsonOrNull(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    // Silo's own proxy errors are plain text.
    return null;
  }
}

/**
 * Asks a plugin route for one field's choices, as the admin captured in
 * `context`, through Silo's plugin-content proxy
 * (`/api/v2/plugin-content/plugins/{installationId}{route}`). Plugin routes
 * are not part of Silo's OpenAPI contract, so the call uses the session fetch
 * directly instead of `v2()`.
 *
 * The call refuses redirects. Silo passes on a plugin's redirect to another
 * address of the same server, and the browser would follow it with the
 * admin's sign-in headers.
 *
 * Every failure resolves as `unavailable`, so a failed refetch replaces an
 * old list. Only an abort by the caller and a session that changed under the
 * call (sign-out, another account) are thrown.
 */
export async function fetchPluginFieldOptions(
  installationId: number,
  route: string,
  context: ProfileRequestContextSnapshot,
  signal?: AbortSignal,
): Promise<FieldOptionsResult> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), FIELD_OPTIONS_TIMEOUT_MS);
  const abortWithCaller = () => deadline.abort(signal?.reason);
  if (signal?.aborted) abortWithCaller();
  else signal?.addEventListener("abort", abortWithCaller, { once: true });
  try {
    const { res } = await fetchWithSession(
      pluginRouteHref(installationId, route),
      {
        method: "GET",
        redirect: "error",
        signal: deadline.signal,
        headers: {
          ...V2_CLIENT_HEADERS,
          Accept: "application/json",
          Authorization: `Bearer ${context.accessToken}`,
          "X-Profile-Id": context.profileId,
          "X-Profile-Token": context.profileToken ?? "",
        },
      },
      context,
    );
    const body = await jsonOrNull(res);
    if (!res.ok) return { kind: "unavailable", message: nonEmptyMessage(body) };
    return parseFieldOptions(body);
  } catch (error) {
    if (signal?.aborted || error instanceof StaleApiRequestContextError) throw error;
    // The deadline, a network failure, a refused redirect, or a token refresh
    // that could not finish.
    return UNAVAILABLE;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortWithCaller);
  }
}
