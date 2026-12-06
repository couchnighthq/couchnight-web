import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessToken, setProfileId, setProfileToken } from "@/api/client";
import { CUE_REQUEST_TIMEOUT_MS } from "@/api/cue/request";
import { CUE_ERROR_CODES, type CueAsk, type CueCard } from "@/api/cue/types";
import { CUE_MAX_ASK_CHARS, resetCueStore, syncCueOwner } from "@/lib/cue/askStore";
import { installV2Recorder, v2Recorder } from "@/test/v2Recorder";
import CuePanel from "./CuePanel";

vi.mock("@/api/v2/request", async () => (await import("@/test/v2Recorder")).mockV2Request());
installV2Recorder();

const playback = vi.hoisted(() => ({ startPlayback: vi.fn() }));
vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({ startPlayback: playback.startPlayback }),
}));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: "adult-1" }, hasSelectedProfile: true }),
}));

// The English strings the panel shows (couchnight-translations web.cue.*).
const EN = {
  inputLabel: "Your question for Cue",
  send: "Send",
  thinking: "Thinking…",
  retry: "Try again",
  errorFallback: "Cue couldn\u2019t answer. Try again.",
  error: {
    no_profile: "Choose a profile, then ask Cue again.",
    provider_unavailable: "Cue can\u2019t reach its model right now. Try again in a moment.",
    ask_expired: "This answer took too long. Ask again.",
    wrong_round: "Cue lost track of this answer. Ask again.",
  },
  playTitle: (title: string) => `Play ${title}`,
  openSettings: "Open Cue settings",
  settingsTitle: "Cue settings",
  back: "Back to chat",
  chattiness: "Chattiness",
};

const INSTALLATION = 4;
const PREFIX = `/api/v2/plugin-content/plugins/${INSTALLATION}`;

interface SentToCue {
  route: string;
  body?: Record<string, unknown>;
}

/**
 * A stand-in for Cue behind Silo's plugin proxy. Each route answers from a
 * queue (the last answer repeats); `sent` records what the panel sent.
 */
class FakeCue {
  sent: SentToCue[] = [];
  private answers = new Map<string, Array<() => Response>>();

  on(route: string, ...answers: Array<() => Response>) {
    this.answers.set(route, answers);
    return this;
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input).slice(PREFIX.length);
    const route = `${init?.method ?? "GET"} ${path}`;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    this.sent.push(body === undefined ? { route } : { route, body });
    const queue = this.answers.get(route);
    const answer = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    return answer ? answer() : json(404, { error: "not_found" });
  };

  routes(): string[] {
    return this.sent.map((entry) => entry.route);
  }

  bodiesOf(route: string): Array<Record<string, unknown> | undefined> {
    return this.sent.filter((entry) => entry.route === route).map((entry) => entry.body);
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function ask(overrides: Partial<CueAsk>): () => Response {
  return () =>
    json(200, {
      status: "done",
      conversation_id: "conv-1",
      reply: "",
      cards: [],
      suggestions: [],
      ...overrides,
    });
}

const heatCard: CueCard = {
  kind: "play",
  item_id: "movie:heat-1995",
  tmdb_id: 949,
  media_type: "movie",
  title: "Heat",
  year: 1995,
  runtime_minutes: 170,
  rating: "R",
  poster_url: "/img/heat.jpg",
  reason: "Found in your library.",
};

const blueyCard: CueCard = {
  ...heatCard,
  item_id: "series:bluey-2018",
  media_type: "series",
  title: "Bluey",
  year: 2018,
  runtime_minutes: 7,
  rating: "TV-Y",
};

let cue: FakeCue;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function renderPanel(onClose = vi.fn(), raised = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <CuePanel installationId={INSTALLATION} onClose={onClose} raised={raised} />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onClose;
}

/** Runs the panel's timers and promises `ms` ahead. */
async function flush(ms = 0) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function input(): HTMLInputElement {
  return screen.getByRole("textbox", { name: EN.inputLabel });
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: EN.send });
}

async function typeAndSend(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.click(sendButton());
  await flush();
}

/** Answers one exact-title ask for `card`: one search round, then the card. */
function answerTitle(askId: string, card: CueCard, conversationId = "conv-1") {
  cue
    .on("POST /v1/asks", () => json(202, { ask_id: askId }))
    .on(
      `GET /v1/asks/${askId}`,
      ask({
        status: "needs_steps",
        round: 1,
        conversation_id: conversationId,
        steps: [{ step_id: "search-1", kind: "search_catalog", params: { query: card.title } }],
      }),
      ask({ conversation_id: conversationId, cards: [card], suggestions: ["Something shorter"] }),
    )
    .on(`POST /v1/asks/${askId}/results`, () => json(202, {}));
  v2Recorder.answer("POST /api/v2/catalog/query", {
    items: [
      {
        content_id: card.item_id,
        type: card.media_type,
        title: card.title,
        year: card.year,
        runtime: card.runtime_minutes,
        content_rating: card.rating,
        genres: [],
        keywords: [],
        status: "available",
        poster_url: card.poster_url,
      },
    ],
    total: 1,
    total_exact: true,
    window_cursor: "w",
  });
}

describe("CuePanel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    cue = new FakeCue();
    vi.stubGlobal("fetch", cue.fetch);
    setAccessToken("access-1");
    setProfileId("adult-1");
    setProfileToken(null);
    resetCueStore();
    syncCueOwner();
    playback.startPlayback.mockReset();
  });

  afterEach(() => {
    resetCueStore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setAccessToken(null);
    setProfileId(null);
  });

  it("exact title ask ends in a card", async () => {
    answerTitle("a1", heatCard);
    renderPanel();

    fireEvent.change(input(), { target: { value: "play Heat" } });
    fireEvent.click(sendButton());
    expect(screen.getByText("play Heat")).toBeInTheDocument();
    expect(screen.getByText(EN.thinking)).toBeInTheDocument();

    await flush(1000 * 3);
    expect(screen.queryByText(EN.thinking)).not.toBeInTheDocument();
    expect(cue.routes()).toEqual([
      "POST /v1/asks",
      "GET /v1/asks/a1",
      "POST /v1/asks/a1/results",
      "GET /v1/asks/a1",
    ]);
    expect(cue.bodiesOf("POST /v1/asks")).toEqual([{ text: "play Heat" }]);
    // One round: the panel searched Silo and posted what it found.
    expect(v2Recorder.callsOf("POST /api/v2/catalog/query")).toHaveLength(1);
    expect(cue.bodiesOf("POST /v1/asks/a1/results")[0]).toMatchObject({
      round: 1,
      results: [{ step_id: "search-1", ok: true, items: [{ item_id: "movie:heat-1995" }] }],
    });

    const card = screen.getByRole("article", { name: "Heat" });
    expect(card.querySelector("img")?.getAttribute("src")).toBe("/img/heat.jpg");
    expect(card).toHaveTextContent("Heat");
    expect(card).toHaveTextContent("1995");
    expect(card).toHaveTextContent("2h 50m");
    expect(card).toHaveTextContent("R");
    expect(card).toHaveTextContent("Found in your library.");
  });

  it("hides the reason line when Cue sends none", async () => {
    answerTitle("a1", { ...heatCard, reason: "" });
    renderPanel();
    await typeAndSend("Heat");
    await flush(1000 * 3);

    const card = screen.getByRole("article", { name: "Heat" });
    // Title, facts and the Play button; no empty reason paragraph.
    expect(card.querySelectorAll("p")).toHaveLength(1);
    expect(card).toHaveTextContent("1995");
  });

  it("play starts the player", async () => {
    answerTitle("a1", heatCard);
    const onClose = renderPanel();
    await typeAndSend("Heat");
    await flush(1000 * 3);

    fireEvent.click(screen.getByRole("button", { name: EN.playTitle("Heat") }));

    expect(playback.startPlayback).toHaveBeenCalledTimes(1);
    expect(playback.startPlayback.mock.calls[0]?.[0]).toMatchObject({
      contentId: "movie:heat-1995",
    });
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("play on a series opens its page", async () => {
    answerTitle("a1", blueyCard);
    const onClose = renderPanel();
    await typeAndSend("Bluey");
    await flush(1000 * 3);

    fireEvent.click(screen.getByRole("button", { name: EN.playTitle("Bluey") }));
    await flush();

    expect(playback.startPlayback).not.toHaveBeenCalled();
    expect(screen.getByTestId("location")).toHaveTextContent(
      `/item/${encodeURIComponent("series:bluey-2018")}`,
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("follow-ups carry the conversation id", async () => {
    answerTitle("a1", heatCard, "conv-9");
    renderPanel();
    await typeAndSend("Heat");
    await flush(1000 * 3);

    // A suggestion chip sends its text in the same conversation.
    answerTitle("a2", heatCard, "conv-9");
    fireEvent.click(screen.getByRole("button", { name: "Something shorter" }));
    await flush(1000 * 3);
    // So does new typed text.
    answerTitle("a3", heatCard, "conv-9");
    await typeAndSend("Heat again");
    await flush(1000 * 3);

    expect(cue.bodiesOf("POST /v1/asks")).toEqual([
      { text: "Heat" },
      { text: "Something shorter", conversation_id: "conv-9" },
      { text: "Heat again", conversation_id: "conv-9" },
    ]);
    // Both earlier answers stay in the conversation.
    expect(screen.getAllByRole("article", { name: "Heat" })).toHaveLength(3);
  });

  it("each error code shows its message and retries", async () => {
    const statusOf = {
      no_profile: 403,
      provider_unavailable: 503,
      ask_expired: 404,
      wrong_round: 409,
    } as const;
    for (const code of CUE_ERROR_CODES) {
      resetCueStore();
      syncCueOwner();
      cue = new FakeCue();
      vi.stubGlobal("fetch", cue.fetch);
      answerTitle("a1", heatCard, "conv-5");
      const view = render(
        <MemoryRouter>
          <CuePanel installationId={INSTALLATION} onClose={vi.fn()} />
        </MemoryRouter>,
      );
      await typeAndSend("Heat");
      await flush(1000 * 3);

      // The second ask fails with the code.
      cue.on("POST /v1/asks", () => json(202, { ask_id: "a2" }));
      cue.on("GET /v1/asks/a2", () => json(statusOf[code], { error: code }));
      await typeAndSend("Heat 2");
      await flush(1000);

      expect(screen.getByText(EN.error[code])).toBeInTheDocument();
      expect(screen.queryByText(EN.thinking)).not.toBeInTheDocument();

      // Try again sends the same text in the same conversation.
      answerTitle("a3", heatCard, "conv-5");
      fireEvent.click(screen.getByRole("button", { name: EN.retry }));
      await flush(1000 * 3);
      expect(cue.bodiesOf("POST /v1/asks").at(-1)).toEqual({
        text: "Heat 2",
        conversation_id: "conv-5",
      });
      expect(screen.queryByText(EN.error[code])).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it("failed ask shows the reply and retry", async () => {
    const reply = "I couldn't search your library just now. Try again.";
    cue
      .on("POST /v1/asks", () => json(202, { ask_id: "a1" }))
      .on("GET /v1/asks/a1", ask({ status: "failed", conversation_id: "conv-3", reply }));
    renderPanel();

    await typeAndSend("Heat");
    await flush(1000);

    expect(screen.getByText(reply)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: EN.retry })).toBeInTheDocument();

    answerTitle("a2", heatCard, "conv-3");
    fireEvent.click(screen.getByRole("button", { name: EN.retry }));
    await flush(1000 * 3);
    expect(cue.bodiesOf("POST /v1/asks").at(-1)).toEqual({
      text: "Heat",
      conversation_id: "conv-3",
    });
  });

  it("uncoded failures show the fallback", async () => {
    const failures: Array<() => Response> = [
      () => {
        throw new TypeError("Failed to fetch");
      },
      () => new Response("plugin routes unavailable", { status: 502 }),
      () => json(404, { error: "not_found" }),
    ];
    renderPanel();
    for (const failure of failures) {
      cue.on("POST /v1/asks", failure);
      await typeAndSend("Heat");
      await flush();
      expect(screen.getByText(EN.errorFallback)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: EN.retry })).toBeInTheDocument();
    }
  });

  it("a stalled request ends with the fallback and Try again", async () => {
    // Cue's create call never answers; only the panel's deadline ends it.
    vi.stubGlobal(
      "fetch",
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("The operation was aborted.", "AbortError")),
          );
        }),
    );
    renderPanel();

    await typeAndSend("Heat");
    expect(screen.getByText(EN.thinking)).toBeInTheDocument();
    await flush(CUE_REQUEST_TIMEOUT_MS);

    expect(screen.queryByText(EN.thinking)).not.toBeInTheDocument();
    expect(screen.getByText(EN.errorFallback)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: EN.retry })).toBeInTheDocument();
  });

  it("leaves room for the raised bubble on a short window", () => {
    // With the playback bar showing, the bubble sits 8rem (9rem at sm) up.
    // The panel's height then leaves that room plus the bubble and a top
    // margin, so its header and close button stay on screen at 667px.
    renderPanel(vi.fn(), true);
    const raised = screen.getByRole("dialog").className;
    expect(raised).toContain("max-h-[min(36rem,calc(100dvh-14rem))]");
    expect(raised).toContain("sm:max-h-[min(36rem,calc(100dvh-15rem))]");
    expect(raised).not.toContain("calc(100dvh-8rem)");
    cleanup();

    renderPanel();
    expect(screen.getByRole("dialog").className).toContain("max-h-[min(36rem,calc(100dvh-8rem))]");
  });

  it("gear opens settings and back returns to the chat", async () => {
    // jsdom lays nothing out; give the conversation list a height to scroll to.
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockReturnValue(900);
    try {
      answerTitle("a1", heatCard);
      cue.on("GET /v1/profile/settings", () => json(200, { chattiness: "normal" }));
      renderPanel();
      await typeAndSend("Heat");
      await flush(1000 * 3);
      const list = screen.getByText("Heat", { selector: "p" }).parentElement!;
      expect(list.scrollTop).toBe(900);

      const gear = screen.getByRole("button", { name: EN.openSettings });
      expect(gear).toHaveAttribute("title", EN.openSettings);
      fireEvent.click(gear);
      await flush();

      // The settings take the place of the conversation and the input.
      const dialog = screen.getByRole("dialog", { name: EN.settingsTitle });
      expect(dialog).toBeInTheDocument();
      expect(screen.getByRole("radiogroup", { name: EN.chattiness })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: EN.inputLabel })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Heat" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: EN.openSettings })).not.toBeInTheDocument();
      const back = screen.getByRole("button", { name: EN.back });
      expect(back).toHaveAttribute("title", EN.back);
      expect(back).toHaveFocus();
      expect(cue.routes()).toContain("GET /v1/profile/settings");

      fireEvent.click(back);
      await flush();

      // The chat comes back as it was, scrolled to the newest message.
      expect(screen.getByRole("dialog", { name: "Cue" })).toBeInTheDocument();
      expect(screen.getByText("Heat", { selector: "p" })).toBeInTheDocument();
      expect(screen.getByRole("article", { name: "Heat" })).toBeInTheDocument();
      expect(input()).toBeInTheDocument();
      const newList = screen.getByText("Heat", { selector: "p" }).parentElement!;
      expect(newList).not.toBe(list);
      expect(newList.scrollTop).toBe(900);
      expect(screen.getByRole("button", { name: EN.openSettings })).toHaveFocus();
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it("input blocks blank and long asks", async () => {
    renderPanel();

    expect(sendButton()).toBeDisabled();
    fireEvent.change(input(), { target: { value: "   " } });
    expect(sendButton()).toBeDisabled();
    fireEvent.click(sendButton());
    fireEvent.submit(input().closest("form")!);
    await flush();
    expect(cue.sent).toEqual([]);

    expect(input()).toHaveAttribute("maxlength", String(CUE_MAX_ASK_CHARS));
    cue.on("POST /v1/asks", () => json(202, { ask_id: "a1" }));
    fireEvent.change(input(), { target: { value: "x".repeat(CUE_MAX_ASK_CHARS + 100) } });
    expect(input().value).toHaveLength(CUE_MAX_ASK_CHARS);
    expect(sendButton()).toBeEnabled();
    fireEvent.click(sendButton());
    await flush();
    expect(cue.bodiesOf("POST /v1/asks")).toEqual([{ text: "x".repeat(CUE_MAX_ASK_CHARS) }]);
  });
});
