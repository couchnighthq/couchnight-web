import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessToken, setProfileId, setProfileToken } from "@/api/client";
import type { CueCard as CueCardData } from "@/api/cue/types";
import { V2ProblemError } from "@/api/v2/request";
import { installV2Recorder, v2Recorder } from "@/test/v2Recorder";
import createRequestOk from "../../../vendor/silo-contracts/contracts/api/v2/fixtures/create_request_ok.json";
import CueCard from "./CueCard";
import { CueRequestOutcomesProvider } from "./CueRequestOutcomes";

vi.mock("@/api/v2/request", async () => (await import("@/test/v2Recorder")).mockV2Request());
installV2Recorder();

vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({ startPlayback: vi.fn() }),
}));

// The profile the outcome store files outcomes under; a test switches it.
const current = vi.hoisted(() => ({ profileId: "adult-1" }));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: current.profileId }, hasSelectedProfile: true }),
}));

// The English strings the card shows (couchnight-translations web.cue.* and requests.*).
const EN = {
  request: "Request",
  requestTitle: (title: string) => `Request ${title}`,
  requested: "Requested",
  waiting: "Waiting for approval",
  notAllowed: "Requests are off for this profile",
  alreadyRequested: "Already requested",
  quotaExceeded: "Request limit reached",
  failed: "Failed to submit request",
};

const INSTALLATION = 4;
const OUTCOMES_URL = `/api/v2/plugin-content/plugins/${INSTALLATION}/v1/request-outcomes`;
const CREATE = "POST /api/v2/requests";

const elfCard: CueCardData = {
  kind: "request",
  tmdb_id: 10719,
  media_type: "movie",
  title: "Elf",
  year: 2003,
  runtime_minutes: null,
  rating: null,
  poster_url: null,
  reason: "Not in your library yet. You can request it.",
};

/**
 * A stand-in for Cue's `POST /v1/request-outcomes` behind Silo's plugin
 * proxy. `sent` records each body the card posted.
 */
class FakeOutcomes {
  sent: Array<Record<string, unknown>> = [];
  answer: () => Response = () => json(200, { outcome: "requested", reply: "Sent." });

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (String(input) !== OUTCOMES_URL || init?.method !== "POST") {
      return json(404, { error: "not_found" });
    }
    this.sent.push(JSON.parse(String(init.body)));
    return this.answer();
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function created(state: string) {
  return { ...createRequestOk, media_type: "movie", tmdb_id: 10719, title: "Elf", state };
}

function problem(status: number, type: string): V2ProblemError {
  return new V2ProblemError("createRequest", {
    type: `https://silo.example/problems/${type}`,
    title: type,
    status,
    detail: type,
    instance: "/api/v2/requests",
  });
}

let cue: FakeOutcomes;
let client: QueryClient;

function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CueRequestOutcomesProvider>{children}</CueRequestOutcomesProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderCards(...cards: CueCardData[]) {
  return render(
    <Providers>
      {cards.map((card, index) => (
        <CueCard
          key={index}
          card={card}
          installationId={INSTALLATION}
          conversationId="conv-1"
          onPlay={vi.fn()}
        />
      ))}
    </Providers>,
  );
}

function requestButtons() {
  return screen.queryAllByRole("button", { name: EN.requestTitle("Elf") });
}

async function press(button = requestButtons()[0]!) {
  await act(async () => {
    fireEvent.click(button);
  });
  // Let createRequest and the outcome post settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("CueCard Request button", () => {
  beforeEach(() => {
    cue = new FakeOutcomes();
    vi.stubGlobal("fetch", cue.fetch);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    current.profileId = "adult-1";
    setAccessToken("access-1");
    setProfileId("adult-1");
    setProfileToken(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
    setProfileId(null);
  });

  it("sends createRequest with the card's media", async () => {
    v2Recorder.answer(CREATE, created("pending"));
    renderCards(elfCard);

    expect(screen.getByRole("button", { name: EN.requestTitle("Elf") })).toHaveTextContent(
      EN.request,
    );
    await press();

    expect(v2Recorder.callsOf(CREATE).map((call) => call.body)).toEqual([
      { media_type: "movie", tmdb_id: 10719, title: "Elf", year: 2003 },
    ]);
  });

  it("posts Silo's answer to request-outcomes", async () => {
    v2Recorder.answer(CREATE, created("pending"));
    renderCards(elfCard);
    await press();

    expect(cue.sent).toEqual([
      {
        conversation_id: "conv-1",
        media_type: "movie",
        tmdb_id: 10719,
        silo_status: 201,
        silo_state: "pending",
      },
    ]);
  });

  it.each([
    ["requested", "approved", EN.requested],
    ["waiting_for_approval", "pending", EN.waiting],
  ])("shows the outcome text for %s", async (outcome, state, text) => {
    v2Recorder.answer(CREATE, created(state));
    cue.answer = () => json(200, { outcome, reply: "Sent." });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(requestButtons()).toEqual([]);
  });

  it("posts a Silo refusal with its problem", async () => {
    v2Recorder.answer(CREATE, () => {
      throw problem(409, "conflict");
    });
    cue.answer = () =>
      json(200, { outcome: "not_allowed", reason: "already_requested", reply: "Already asked." });
    renderCards(elfCard);
    await press();

    expect(cue.sent).toEqual([
      {
        conversation_id: "conv-1",
        media_type: "movie",
        tmdb_id: 10719,
        silo_status: 409,
        silo_problem_type: "conflict",
      },
    ]);
  });

  it.each([
    ["already_requested", EN.alreadyRequested],
    ["quota_exceeded", EN.quotaExceeded],
    ["requests_off", EN.notAllowed],
    [undefined, EN.notAllowed],
  ])("shows the refusal text for %s", async (reason, text) => {
    v2Recorder.answer(CREATE, () => {
      throw problem(403, "permission_denied");
    });
    cue.answer = () =>
      json(200, { outcome: "not_allowed", ...(reason ? { reason } : {}), reply: "No." });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(requestButtons()).toEqual([]);
  });

  it("shows the refusal text for failed", async () => {
    v2Recorder.answer(CREATE, () => {
      throw problem(422, "validation_failed");
    });
    cue.answer = () => json(200, { outcome: "not_allowed", reason: "failed", reply: "No." });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(EN.failed)).toBeInTheDocument();
    expect(requestButtons()[0]).toBeEnabled();
  });

  it("sends one createRequest for two presses", async () => {
    let finish: (value: unknown) => void = () => {};
    v2Recorder.answer(CREATE, () => new Promise((resolve) => (finish = resolve)));
    renderCards(elfCard);

    const button = requestButtons()[0]!;
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(button).toBeDisabled();
    expect(v2Recorder.callsOf(CREATE)).toHaveLength(1);

    await act(async () => {
      finish(created("approved"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(v2Recorder.callsOf(CREATE)).toHaveLength(1);
  });

  it.each([
    ["requested", EN.requested],
    ["waiting_for_approval", EN.waiting],
    // Silo's own state for a request that waits for approval.
    ["pending", EN.waiting],
  ])("shows the active request state with no button (%s)", (requestState, text) => {
    renderCards({ ...elfCard, request_state: requestState });

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(requestButtons()).toEqual([]);
  });

  it.each([
    ["a 503", () => problem(503, "dependency_unavailable")],
    ["a 401", () => problem(401, "authentication_required")],
    ["a network failure", () => new TypeError("Failed to fetch")],
  ])("shows the submit error and re-enables Request when Silo fails (%s)", async (_name, error) => {
    v2Recorder.answer(CREATE, () => {
      throw error();
    });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(EN.failed)).toBeInTheDocument();
    expect(cue.sent).toEqual([]);
    expect(requestButtons()[0]).toBeEnabled();
  });

  it("treats an expired profile PIN as a failure", async () => {
    v2Recorder.answer(CREATE, () => {
      throw problem(403, "profile_verification_required");
    });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(EN.failed)).toBeInTheDocument();
    expect(cue.sent).toEqual([]);
    expect(requestButtons()[0]).toBeEnabled();
  });

  it("falls back to Silo's state when the outcome route fails", async () => {
    v2Recorder.answer(CREATE, created("pending"));
    cue.answer = () => new Response("Bad Gateway", { status: 502 });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(EN.waiting)).toBeInTheDocument();
    expect(requestButtons()).toEqual([]);
  });

  it("shows the submit error when the outcome route fails after a refusal", async () => {
    v2Recorder.answer(CREATE, () => {
      throw problem(409, "conflict");
    });
    cue.answer = () => new Response("Bad Gateway", { status: 502 });
    renderCards(elfCard);
    await press();

    expect(screen.getByText(EN.failed)).toBeInTheDocument();
    expect(requestButtons()[0]).toBeEnabled();
  });

  it("keeps the outcome per profile and title", async () => {
    v2Recorder.answer(CREATE, created("approved"));
    const view = renderCards(elfCard);
    await press();
    expect(screen.getByText(EN.requested)).toBeInTheDocument();

    // A second card for the same title shows the stored outcome.
    view.rerender(
      <Providers>
        <CueCard
          card={elfCard}
          installationId={INSTALLATION}
          conversationId="conv-1"
          onPlay={vi.fn()}
        />
        <CueCard
          card={elfCard}
          installationId={INSTALLATION}
          conversationId="conv-1"
          onPlay={vi.fn()}
        />
      </Providers>,
    );
    expect(screen.getAllByText(EN.requested)).toHaveLength(2);
    expect(requestButtons()).toEqual([]);

    // Another profile has its own outcomes.
    current.profileId = "kid-1";
    view.rerender(
      <Providers>
        <CueCard
          card={elfCard}
          installationId={INSTALLATION}
          conversationId="conv-1"
          onPlay={vi.fn()}
        />
      </Providers>,
    );
    expect(requestButtons()).toHaveLength(1);
  });

  it("refreshes Silo's request lists after a request", async () => {
    v2Recorder.answer(CREATE, created("approved"));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderCards(elfCard);
    await press();

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["requests"] });
  });
});
