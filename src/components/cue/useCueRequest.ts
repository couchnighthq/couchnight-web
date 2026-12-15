import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { captureProfileRequestContext } from "@/api/client";
import { invalidateRequestSurfaces } from "@/hooks/queries/useRequests";
import {
  outcomeFromAccepted,
  postRequestOutcome,
  requestCardMedia,
  type RequestCardMedia,
} from "./cueRequest";
import { useCueRequestOutcome, type StoredOutcome } from "./CueRequestOutcomes";

/**
 * The Request button's work for one card: ask Silo for the title, report
 * Silo's answer to Cue, and keep the outcome Cue returns.
 *
 * `pending` is true from the first press until the answers arrive, and a
 * press while it is true does nothing, so one card files one request.
 * `failed` is true when the card should show the general submit error and
 * offer Request again.
 */
export function useCueRequest(
  media: RequestCardMedia,
  installationId: number,
  conversationId: string,
): { outcome: StoredOutcome | undefined; press(): void; pending: boolean; failed: boolean } {
  const queryClient = useQueryClient();
  const [outcome, storeOutcome] = useCueRequestOutcome(media.media_type, media.tmdb_id);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // A ref, not state: two clicks in one frame both see the state from before.
  const running = useRef(false);

  const run = async () => {
    const profile = captureProfileRequestContext();
    if (!profile) return setFailed(true);
    const answer = await requestCardMedia(media);
    if (answer.kind === "failed") return setFailed(true);
    const { kind: _kind, ...ruling } = answer;
    invalidateRequestSurfaces(queryClient);
    try {
      const result = await postRequestOutcome(installationId, profile, {
        conversation_id: conversationId,
        media_type: media.media_type,
        tmdb_id: media.tmdb_id,
        ...ruling,
      });
      if (result.reason === "failed") return setFailed(true);
      storeOutcome(
        result.reason
          ? { outcome: result.outcome, reason: result.reason }
          : { outcome: result.outcome },
      );
    } catch {
      // Cue failed. A request Silo accepted still exists, so show its state;
      // after a refusal show the general error instead of guessing Cue's reason.
      if (ruling.silo_status < 300) {
        storeOutcome({ outcome: outcomeFromAccepted(ruling.silo_state) });
      } else {
        setFailed(true);
      }
    }
  };

  const press = () => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setFailed(false);
    void run().finally(() => {
      running.current = false;
      setPending(false);
    });
  };

  return { outcome, press, pending, failed };
}
