import type { ProfileRequestContextSnapshot } from "@/api/client";
import { cueRequest } from "@/api/cue/request";
import type { RequestUserState } from "@/api/types";
import { V2ProblemError } from "@/api/v2/request";
import { createMediaRequestV2 } from "@/api/v2/requests";

/** What Cue tells the card after the web reports Silo's answer. */
export type CueOutcome = "requested" | "waiting_for_approval" | "not_allowed";

/**
 * Why Silo refused a request, as Cue sorts it from Silo's problem type.
 * For `failed` the card shows the general submit error and offers Request again.
 */
export type CueRefusal = "requests_off" | "already_requested" | "quota_exceeded" | "failed";

/**
 * Silo's answer to createRequest, sorted for Cue.
 *
 * "silo": Silo ruled on the request. That is a 201, or a 4xx other than 401
 * and 403 `profile_verification_required` (an expired profile PIN, which the
 * app already handles by asking for the PIN again).
 * "failed": anything else (a server error, a network failure, a sign-in
 * problem). The web reports nothing to Cue and the person may press again.
 */
export type SiloAnswer =
  | {
      kind: "silo";
      silo_status: number;
      silo_state?: RequestUserState;
      /** `V2ProblemError.problemType`: the last segment of Silo's problem type, e.g. "conflict". */
      silo_problem_type?: string;
    }
  | { kind: "failed" };

export type SiloRuling = Omit<Extract<SiloAnswer, { kind: "silo" }>, "kind">;

/** The media a Request card asks Silo for. */
export interface RequestCardMedia {
  media_type: "movie" | "series";
  tmdb_id: number;
  title: string;
  year?: number;
}

/** Silo answered with a ruling on the request rather than a failure. */
function isRuling(error: V2ProblemError): boolean {
  if (error.status < 400 || error.status >= 500 || error.status === 401) return false;
  return !(error.status === 403 && error.problemType === "profile_verification_required");
}

/**
 * Calls Silo's createRequest with the person's own session and sorts the
 * answer. It never retries: Silo marks createRequest unsafe to retry, because
 * a retry after a lost answer can file a second request.
 */
export async function requestCardMedia(card: RequestCardMedia): Promise<SiloAnswer> {
  try {
    const request = await createMediaRequestV2({
      media_type: card.media_type,
      tmdb_id: card.tmdb_id,
      title: card.title,
      ...(card.year ? { year: card.year } : {}),
    });
    return { kind: "silo", silo_status: 201, silo_state: request.state };
  } catch (error) {
    if (error instanceof V2ProblemError && isRuling(error)) {
      return { kind: "silo", silo_status: error.status, silo_problem_type: error.problemType };
    }
    return { kind: "failed" };
  }
}

/**
 * Reports Silo's answer to Cue's `POST /v1/request-outcomes` through Silo's
 * plugin route, as `profile`. Cue answers with the outcome to show and adds a
 * one-line reply to the conversation. Throws `CueError` when Cue fails.
 */
export function postRequestOutcome(
  installationId: number,
  profile: ProfileRequestContextSnapshot,
  body: { conversation_id: string; media_type: "movie" | "series"; tmdb_id: number } & SiloRuling,
): Promise<{ outcome: CueOutcome; reason?: CueRefusal; reply: string }> {
  return cueRequest(installationId, "POST", "/v1/request-outcomes", { body, profile });
}

/**
 * The outcome to show when Silo accepted a request but Cue's outcome route
 * failed: the request exists, so the card shows its state from Silo.
 */
export function outcomeFromAccepted(state?: RequestUserState): CueOutcome {
  return state === "pending" ? "waiting_for_approval" : "requested";
}
