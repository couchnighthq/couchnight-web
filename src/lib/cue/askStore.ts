/**
 * The Cue conversation and the loop that runs one ask.
 *
 * The conversation lives in this module rather than in a component, so it
 * survives closing the panel and moving between pages (each settings page
 * mounts its own copy of the app shell). A reload clears it. It belongs to
 * one signed-in profile: switching profile or signing out drops it, and any
 * ask still running for the old profile is abandoned.
 *
 * One ask runs like this: post the text to Cue, then poll the ask every
 * second. When Cue answers `needs_steps`, run the Silo lookups it named
 * (see stepRunner) and post the results, then keep polling. Stop on `done`,
 * on `failed`, or on an error. Every request in one ask is sent as the
 * profile captured when the person pressed Send.
 */
import { useSyncExternalStore } from "react";

import {
  captureProfileRequestContext,
  isCapturedProfileAuthorityActive,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { CueError, cueRequest } from "@/api/cue/request";
import type { CueAsk, CueAskCreated, CueCard, CueErrorCode } from "@/api/cue/types";
import { runSteps } from "./stepRunner";

/** How long the loop waits between two polls of an ask. */
export const CUE_POLL_MS = 1000;
/**
 * How many polls in a row may fail without an error code (a network failure,
 * or Silo's plain-text 502 while Cue restarts) before the panel gives up and
 * shows its general message. A failure with a code stops the ask at once.
 */
export const CUE_MAX_POLL_FAILURES = 5;
/** Cue answers a longer ask with a 400 that has no code, so the input stops here. */
export const CUE_MAX_ASK_CHARS = 500;

/** One entry in the conversation: what the person typed, or Cue's answer. */
export type CueTurn =
  | { role: "person"; text: string }
  | { role: "cue"; reply: string; cards: CueCard[]; suggestions: string[] };

/**
 * Why the last ask ended without an answer. The panel shows it with a
 * Try again button: `code` shows that code's message, `fallback` the general
 * message, and `failed` the reply Cue wrote for a failed ask.
 */
export type CueConversationError =
  | { kind: "code"; code: CueErrorCode }
  | { kind: "fallback" }
  | { kind: "failed"; reply: string };

export interface CueConversationState {
  /** The profile this conversation belongs to; null while signed out. */
  profileId: string | null;
  /** Cue's id for the conversation, sent back with follow-ups and retries. */
  conversationId?: string;
  turns: CueTurn[];
  /** True while an ask runs; the panel shows "Thinking…". */
  pending: boolean;
  error?: CueConversationError;
}

function emptyState(profileId: string | null): CueConversationState {
  return { profileId, turns: [], pending: false };
}

let state: CueConversationState = emptyState(null);
/** The account, server and profile the conversation belongs to. */
let owner: string | null = null;
/** The text of the last ask, for Try again. */
let lastText: string | null = null;
/** The running ask; aborting it ends the loop without touching the state. */
let running: AbortController | null = null;
const listeners = new Set<() => void>();

function setState(next: CueConversationState) {
  state = next;
  for (const listener of listeners) listener();
}

function ownerOf(profile: ProfileRequestContextSnapshot | null): string | null {
  return profile
    ? `${profile.authContextVersion}|${profile.serverOrigin}|${profile.profileId}`
    : null;
}

function clear(nextOwner: string | null, profileId: string | null) {
  running?.abort();
  running = null;
  lastText = null;
  owner = nextOwner;
  setState(emptyState(profileId));
}

export function getCueState(): CueConversationState {
  return state;
}

export function subscribeCue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The conversation, for a component; it re-renders on every change. */
export function useCueConversation(): CueConversationState {
  return useSyncExternalStore(subscribeCue, getCueState, getCueState);
}

/**
 * Drops the conversation, and any ask still running, when the signed-in
 * account or the active profile is no longer the one it belongs to. The
 * bubble calls it whenever the profile or account changes; sending an ask
 * calls it too.
 */
export function syncCueOwner(): void {
  const profile = captureProfileRequestContext();
  const next = ownerOf(profile);
  if (next === owner) return;
  clear(next, profile?.profileId ?? null);
}

/** Empties the store. For tests. */
export function resetCueStore(): void {
  clear(null, null);
}

/** Sends a new ask. Blank text is ignored, and text past 500 characters is cut. */
export function sendAsk(installationId: number, text: string): void {
  const askText = text.trim().slice(0, CUE_MAX_ASK_CHARS);
  if (!askText) return;
  syncCueOwner();
  if (state.pending) return;
  lastText = askText;
  setState({
    ...state,
    turns: [...state.turns, { role: "person", text: askText }],
    pending: true,
    error: undefined,
  });
  start(installationId, askText);
}

/** Sends the last ask's text again, in the same conversation. */
export function retryLastAsk(installationId: number): void {
  syncCueOwner();
  if (!lastText || state.pending) return;
  setState({ ...state, pending: true, error: undefined });
  start(installationId, lastText);
}

function start(installationId: number, text: string) {
  const profile = captureProfileRequestContext();
  if (!profile) {
    setState({ ...state, pending: false, error: { kind: "code", code: "no_profile" } });
    return;
  }
  const controller = new AbortController();
  running = controller;
  void runAsk(installationId, text, state.conversationId, profile, controller);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

async function runAsk(
  installationId: number,
  text: string,
  conversationId: string | undefined,
  profile: ProfileRequestContextSnapshot,
  controller: AbortController,
): Promise<void> {
  const { signal } = controller;
  // False once this ask was dropped, or the profile it was sent as is no
  // longer the active one (the store then drops the conversation as well).
  const live = () => {
    if (running !== controller || signal.aborted) return false;
    if (isCapturedProfileAuthorityActive(profile)) return true;
    syncCueOwner();
    return running === controller && !signal.aborted;
  };
  const finish = (patch: Partial<CueConversationState>) => {
    if (!live()) return;
    running = null;
    setState({ ...state, ...patch, pending: false });
  };
  const options = { profile, signal };

  try {
    const created = await cueRequest<CueAskCreated>(installationId, "POST", "/v1/asks", {
      ...options,
      body: conversationId ? { text, conversation_id: conversationId } : { text },
    });
    const askPath = `/v1/asks/${encodeURIComponent(created.ask_id)}`;
    let failures = 0;
    let answeredRound = 0;
    let wait = false;

    for (;;) {
      if (wait) await sleep(CUE_POLL_MS, signal);
      wait = true;
      if (!live()) return;

      let ask: CueAsk;
      try {
        ask = await cueRequest<CueAsk>(installationId, "GET", askPath, options);
      } catch (error) {
        if (error instanceof CueError && error.code === null) {
          failures += 1;
          if (failures < CUE_MAX_POLL_FAILURES) continue;
        }
        throw error;
      }
      failures = 0;
      if (!live()) return;

      if (ask.status === "done") {
        finish({
          conversationId: ask.conversation_id || conversationId,
          turns: [
            ...state.turns,
            {
              role: "cue",
              reply: ask.reply,
              cards: ask.cards ?? [],
              suggestions: ask.suggestions ?? [],
            },
          ],
        });
        return;
      }
      if (ask.status === "failed") {
        finish({
          conversationId: ask.conversation_id || conversationId,
          error: { kind: "failed", reply: ask.reply },
        });
        return;
      }
      if (ask.status === "needs_steps" && ask.round && ask.round !== answeredRound) {
        const results = await runSteps(ask.steps ?? [], profile, signal);
        if (!live()) return;
        await cueRequest(installationId, "POST", `${askPath}/results`, {
          ...options,
          body: { round: ask.round, results },
        });
        answeredRound = ask.round;
        // Cue answers the next round or the reply straight after the results.
        wait = false;
      }
    }
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof StaleApiRequestContextError) {
      // The account changed underneath the ask: drop it with the conversation.
      syncCueOwner();
    }
    finish({
      error:
        error instanceof CueError && error.code
          ? { kind: "code", code: error.code }
          : { kind: "fallback" },
    });
  }
}
