import {
  fetchWithSession,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { V2_CLIENT_HEADERS } from "@/api/v2/request";
import { pluginRouteHref } from "@/lib/pluginRouteHref";
import { CUE_ERROR_CODES, type CueErrorCode } from "./types";

/**
 * A failed call to one of Cue's routes. `code` is the error code Cue sent as
 * `{"error": "<code>"}`. It is null when the answer carried no code the web
 * knows: a network failure, Silo's own plain-text proxy errors (502 while Cue
 * restarts), Cue's 400 for a malformed ask, or a code this web does not know.
 * The panel shows its general message for a null code.
 */
export class CueError extends Error {
  readonly code: CueErrorCode | null;
  /** The HTTP status, or null when no answer arrived. */
  readonly status: number | null;

  constructor(code: CueErrorCode | null, status: number | null, message?: string) {
    super(message ?? `Cue answered ${status ?? "nothing"}${code ? ` (${code})` : ""}`);
    this.name = "CueError";
    this.code = code;
    this.status = status;
  }
}

function isCueErrorCode(value: unknown): value is CueErrorCode {
  return typeof value === "string" && (CUE_ERROR_CODES as readonly string[]).includes(value);
}

async function errorCodeOf(res: Response): Promise<CueErrorCode | null> {
  try {
    const body: unknown = await res.json();
    if (typeof body === "object" && body !== null && "error" in body) {
      const code = (body as { error: unknown }).error;
      return isCueErrorCode(code) ? code : null;
    }
  } catch {
    // Not JSON: one of Silo's plain-text proxy errors.
  }
  return null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Sends one JSON request to a Cue route, as the profile captured in
 * `options.profile`. The request goes to
 * `/api/v2/plugin-content/plugins/{installationId}{path}` through the app's
 * session fetch, which adds the session and device headers and refreshes an
 * expired token once. Silo checks the session and the profile (with its PIN
 * proof) and then tells Cue who is asking with its own `X-Silo-*` headers.
 *
 * Plugin routes are not part of Silo's OpenAPI contract, so this sits beside
 * `v2()` rather than going through it.
 *
 * Throws `CueError` for any failed answer or network failure. An abort and a
 * session that changed underneath the request (sign-out, another account)
 * are rethrown as they are, so the caller can drop the ask quietly.
 */
export async function cueRequest<T>(
  installationId: number,
  method: "GET" | "POST",
  path: string,
  options: { body?: unknown; profile: ProfileRequestContextSnapshot; signal?: AbortSignal },
): Promise<T> {
  const { profile } = options;
  let res: Response;
  try {
    ({ res } = await fetchWithSession(
      pluginRouteHref(installationId, path),
      {
        method,
        signal: options.signal,
        headers: {
          ...V2_CLIENT_HEADERS,
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${profile.accessToken}`,
          "X-Profile-Id": profile.profileId,
          "X-Profile-Token": profile.profileToken ?? "",
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      },
      profile,
    ));
  } catch (error) {
    if (isAbort(error) || error instanceof StaleApiRequestContextError) throw error;
    throw new CueError(null, null, error instanceof Error ? error.message : undefined);
  }
  if (!res.ok) {
    throw new CueError(await errorCodeOf(res), res.status);
  }
  try {
    return (await res.json()) as T;
  } catch {
    // A 2xx that is not JSON did not come from Cue.
    throw new CueError(null, res.status);
  }
}
