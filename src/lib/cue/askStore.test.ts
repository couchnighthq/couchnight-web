import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessToken, setProfileId, setProfileToken } from "@/api/client";
import { CueError } from "@/api/cue/request";
import type { CueAsk } from "@/api/cue/types";
import {
  CUE_MAX_POLL_FAILURES,
  CUE_POLL_MS,
  getCueState,
  resetCueStore,
  sendAsk,
  syncCueOwner,
} from "./askStore";

const cue = vi.hoisted(() => ({
  request: vi.fn(),
  runSteps: vi.fn(),
}));

vi.mock("@/api/cue/request", async (importActual) => ({
  ...(await importActual<typeof import("@/api/cue/request")>()),
  cueRequest: cue.request,
}));
vi.mock("./stepRunner", () => ({ runSteps: cue.runSteps }));

function ask(overrides: Partial<CueAsk>): CueAsk {
  return {
    status: "done",
    conversation_id: "conv-1",
    reply: "",
    cards: [],
    suggestions: [],
    ...overrides,
  };
}

/** The (method, path) of every call the store sent to Cue, in order. */
function sentRoutes(): string[] {
  return cue.request.mock.calls.map(([, method, path]) => `${method} ${path}`);
}

/** Lets the store's awaited promises and timers run up to `ms` ahead. */
async function advance(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("askStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setAccessToken("access-1");
    setProfileId("adult-1");
    setProfileToken(null);
    resetCueStore();
    syncCueOwner();
    cue.runSteps.mockResolvedValue([{ step_id: "s1", ok: true, items: [] }]);
  });

  afterEach(() => {
    resetCueStore();
    cue.request.mockReset();
    cue.runSteps.mockReset();
    vi.useRealTimers();
    setAccessToken(null);
    setProfileId(null);
  });

  it("profile switch or sign-out clears the conversation", async () => {
    // Cue holds the first poll until the test lets it answer.
    let answerPoll: (value: CueAsk) => void = () => {};
    cue.request.mockImplementation((_id: number, method: string, path: string) => {
      if (method === "POST" && path === "/v1/asks") return Promise.resolve({ ask_id: "a1" });
      if (method === "GET") {
        return new Promise<CueAsk>((resolve) => {
          answerPoll = resolve;
        });
      }
      return Promise.resolve({});
    });

    sendAsk(4, "Heat");
    await advance();
    expect(getCueState().pending).toBe(true);
    expect(getCueState().profileId).toBe("adult-1");

    // The person picks the kid profile while Cue is still answering.
    setProfileId("kid-7");
    setProfileToken("pin-proof-7");
    syncCueOwner();
    expect(getCueState()).toMatchObject({ profileId: "kid-7", turns: [], pending: false });
    expect(getCueState().error).toBeUndefined();

    // The adult's answer arrives late and is dropped: no step runs, nothing
    // is posted, and the kid's panel stays empty.
    answerPoll(
      ask({
        status: "needs_steps",
        round: 1,
        steps: [{ step_id: "s1", kind: "search_catalog", params: { query: "Heat" } }],
      }),
    );
    await advance(CUE_POLL_MS * 3);
    expect(cue.runSteps).not.toHaveBeenCalled();
    expect(sentRoutes()).toEqual(["POST /v1/asks", "GET /v1/asks/a1"]);
    expect(getCueState().turns).toEqual([]);

    // Signing out drops the kid's finished conversation too.
    cue.request.mockImplementation((_id: number, method: string) =>
      Promise.resolve(
        method === "POST" ? { ask_id: "a2" } : ask({ reply: "Found it.", conversation_id: "c2" }),
      ),
    );
    sendAsk(4, "Bluey");
    await advance(CUE_POLL_MS);
    expect(getCueState().turns).toHaveLength(2);
    expect(getCueState().conversationId).toBe("c2");
    setAccessToken(null);
    syncCueOwner();
    expect(getCueState()).toMatchObject({ profileId: null, turns: [], pending: false });
    expect(getCueState().conversationId).toBeUndefined();
  });

  it("poll failures give up after five, codes at once", async () => {
    // Four uncoded failures in a row (Silo's plain-text 502 while Cue
    // restarts), then an answer: the panel keeps polling and shows it.
    let polls = 0;
    cue.request.mockImplementation((_id: number, method: string) => {
      if (method === "POST") return Promise.resolve({ ask_id: "a1" });
      polls += 1;
      if (polls < CUE_MAX_POLL_FAILURES) return Promise.reject(new CueError(null, 502));
      return Promise.resolve(ask({ reply: "Back again." }));
    });
    sendAsk(4, "Heat");
    await advance(CUE_POLL_MS * (CUE_MAX_POLL_FAILURES + 1));
    expect(polls).toBe(CUE_MAX_POLL_FAILURES);
    expect(getCueState().error).toBeUndefined();
    expect(getCueState().turns.at(-1)).toMatchObject({ role: "cue", reply: "Back again." });

    // Five in a row: the panel stops polling and shows the general message.
    resetCueStore();
    syncCueOwner();
    polls = 0;
    cue.request.mockImplementation((_id: number, method: string) => {
      if (method === "POST") return Promise.resolve({ ask_id: "a2" });
      polls += 1;
      return Promise.reject(new CueError(null, 502));
    });
    sendAsk(4, "Heat");
    await advance(CUE_POLL_MS * (CUE_MAX_POLL_FAILURES + 5));
    expect(polls).toBe(CUE_MAX_POLL_FAILURES);
    expect(getCueState()).toMatchObject({ pending: false, error: { kind: "fallback" } });

    // A coded answer stops polling at once.
    resetCueStore();
    syncCueOwner();
    polls = 0;
    cue.request.mockImplementation((_id: number, method: string) => {
      if (method === "POST") return Promise.resolve({ ask_id: "a3" });
      polls += 1;
      return Promise.reject(new CueError("ask_expired", 404));
    });
    sendAsk(4, "Heat");
    await advance(CUE_POLL_MS * 5);
    expect(polls).toBe(1);
    expect(getCueState()).toMatchObject({
      pending: false,
      error: { kind: "code", code: "ask_expired" },
    });
  });
});
