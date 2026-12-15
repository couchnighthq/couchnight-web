import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import type { CueOutcome, CueRefusal } from "./cueRequest";

/** An outcome a Request card showed, with Cue's refusal reason when there was one. */
export type StoredOutcome = { outcome: CueOutcome; reason?: CueRefusal };

interface OutcomeStore {
  profileId: string | null;
  outcomes: ReadonlyMap<string, StoredOutcome>;
  store: (key: string, outcome: StoredOutcome) => void;
}

const OutcomesContext = createContext<OutcomeStore | null>(null);

/**
 * Remembers each Request card's outcome for this browser tab, keyed by
 * profile, media type and TMDB id, in memory only. Reopening the Cue panel,
 * or a second card for the same title, then shows the outcome instead of a
 * fresh Request button. CueBubble wraps the panel in it, because the bubble
 * stays on the page while the panel closes.
 */
export function CueRequestOutcomesProvider({ children }: { children: ReactNode }) {
  const profileId = useCurrentProfile().profile?.id ?? null;
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, StoredOutcome>>(new Map());
  const store = useCallback((key: string, outcome: StoredOutcome) => {
    setOutcomes((previous) => new Map(previous).set(key, outcome));
  }, []);
  return (
    <OutcomesContext.Provider value={{ profileId, outcomes, store }}>
      {children}
    </OutcomesContext.Provider>
  );
}

/** The current profile's stored outcome for one title, and a setter for it. */
export function useCueRequestOutcome(
  mediaType: string,
  tmdbId: number,
): [StoredOutcome | undefined, (outcome: StoredOutcome) => void] {
  const context = useContext(OutcomesContext);
  if (!context) throw new Error("useCueRequestOutcome needs a CueRequestOutcomesProvider");
  const key = `${context.profileId}:${mediaType}:${tmdbId}`;
  const { store } = context;
  const set = useCallback((outcome: StoredOutcome) => store(key, outcome), [store, key]);
  return [context.outcomes.get(key), set];
}
