import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessToken, setProfileId, setProfileToken } from "@/api/client";
import { cueKeys } from "@/hooks/queries/cue";
import { queryClient as appQueryClient } from "@/lib/query-client";
import CueSettings from "./CueSettings";

// The settings view reads the active profile from useCurrentProfile; the
// tests switch it by changing `active.id` and re-rendering.
const active = vi.hoisted(() => ({ id: "adult-1" }));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: active.id }, hasSelectedProfile: true }),
}));

// The English strings the view shows (couchnight-translations web.cue.settings.*).
const EN = {
  subtitle: "These settings apply to this profile only.",
  label: "Chattiness",
  option: { brief: "Brief", normal: "Normal", chatty: "Chatty" },
  hint: {
    brief: "One short line per title",
    normal: "A few sentences per title",
    chatty: "More on why each title suits you",
  },
  saved: "Saved",
  loadFailed: "Couldn't load your Cue settings.",
  saveFailed: "Couldn't save. Your previous choice is kept.",
  retry: "Try again",
};

const INSTALLATION = 4;
const SETTINGS_URL = `/api/v2/plugin-content/plugins/${INSTALLATION}/v1/profile/settings`;

interface Sent {
  method: string;
  url: string;
  profileId: string;
  body?: string;
}

type Answer = () => Response | Promise<Response>;

/**
 * A stand-in for Cue's settings routes behind Silo's plugin proxy. Each
 * method answers from a queue (the last answer repeats); `sent` records
 * every request with the profile it carried.
 */
class FakeCue {
  sent: Sent[] = [];
  private answers = new Map<string, Answer[]>();

  on(method: "GET" | "PUT", ...answers: Answer[]) {
    this.answers.set(method, answers);
    return this;
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const sent: Sent = { method, url: String(input), profileId: headers["X-Profile-Id"] ?? "" };
    if (typeof init?.body === "string") sent.body = init.body;
    this.sent.push(sent);
    const queue = this.answers.get(method);
    const answer = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    return answer ? answer() : json(404, { error: "not_found" });
  };

  count(method: string): number {
    return this.sent.filter((entry) => entry.method === method).length;
  }

  last(method: string): Sent | undefined {
    return this.sent.filter((entry) => entry.method === method).at(-1);
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function settings(chattiness: string): Answer {
  return () => json(200, { chattiness });
}

/** What the browser's fetch does with no network. */
function offline(): Answer {
  return () => {
    throw new TypeError("Failed to fetch");
  };
}

/** An answer the test sends later with `resolve`. */
function held() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { answer: () => promise, resolve };
}

let cue: FakeCue;
let client: QueryClient;

function renderSettings() {
  // The app's own query defaults, so the view's hooks must override its
  // retry and network rules themselves.
  client = new QueryClient({ defaultOptions: appQueryClient.getDefaultOptions() });
  const ui = () => (
    <QueryClientProvider client={client}>
      <CueSettings installationId={INSTALLATION} />
    </QueryClientProvider>
  );
  const view = render(ui());
  return { rerender: () => view.rerender(ui()) };
}

function radio(value: keyof typeof EN.option): HTMLElement {
  return screen.getByRole("radio", { name: new RegExp(`^${EN.option[value]}`) });
}

function checkedValues(): string[] {
  return (["brief", "normal", "chatty"] as const).filter(
    (value) => radio(value).getAttribute("aria-checked") === "true",
  );
}

/** Lets pending promises and React updates finish. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

describe("CueSettings", () => {
  beforeEach(() => {
    active.id = "adult-1";
    cue = new FakeCue();
    vi.stubGlobal("fetch", cue.fetch);
    setAccessToken("access-1");
    setProfileId("adult-1");
    setProfileToken(null);
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
    client.clear();
    vi.unstubAllGlobals();
    setAccessToken(null);
    setProfileId(null);
  });

  it("shows the saved choice selected", async () => {
    cue.on("GET", settings("chatty"));
    renderSettings();

    await waitFor(() => expect(checkedValues()).toEqual(["chatty"]));
    expect(screen.getByText(EN.subtitle)).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: EN.label })).toBeInTheDocument();
    for (const value of ["brief", "normal", "chatty"] as const) {
      expect(radio(value)).toHaveTextContent(EN.hint[value]);
      expect(radio(value)).toBeEnabled();
    }
    expect(cue.sent).toEqual([{ method: "GET", url: SETTINGS_URL, profileId: "adult-1" }]);
  });

  it("choices stay locked while loading", async () => {
    const answer = held();
    cue.on("GET", answer.answer);
    renderSettings();
    await settle();

    expect(cue.count("GET")).toBe(1);
    for (const value of ["brief", "normal", "chatty"] as const) {
      expect(radio(value)).toBeDisabled();
    }
    expect(checkedValues()).toEqual([]);
    // No loading text and no failure line while the load runs.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");

    answer.resolve(json(200, { chattiness: "normal" }));
    await waitFor(() => expect(checkedValues()).toEqual(["normal"]));
  });

  it("picking brief saves it and shows saved", async () => {
    cue.on("GET", settings("normal")).on("PUT", settings("brief"));
    renderSettings();
    await waitFor(() => expect(checkedValues()).toEqual(["normal"]));

    fireEvent.click(radio("brief"));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(EN.saved));
    expect(cue.last("PUT")).toEqual({
      method: "PUT",
      url: SETTINGS_URL,
      profileId: "adult-1",
      body: '{"chattiness":"brief"}',
    });
    expect(cue.count("PUT")).toBe(1);
    expect(checkedValues()).toEqual(["brief"]);
    // Cue's answer is now the cached settings; nothing loads them again.
    expect(cue.count("GET")).toBe(1);
  });

  it("failed load shows the line and try again reloads", async () => {
    const failures: Array<{ name: string; answer: Answer; offline?: boolean }> = [
      { name: "an error code", answer: () => json(403, { error: "no_profile" }) },
      { name: "a 503 with a message", answer: () => json(503, { message: "store unavailable" }) },
      { name: "a network failure while offline", answer: offline(), offline: true },
    ];
    for (const failure of failures) {
      cue = new FakeCue();
      vi.stubGlobal("fetch", cue.fetch);
      onlineManager.setOnline(!failure.offline);
      cue.on("GET", failure.answer, settings("chatty"));
      renderSettings();

      expect(await screen.findByText(EN.loadFailed), failure.name).toBeInTheDocument();
      await settle();
      expect(cue.count("GET"), failure.name).toBe(1);
      expect(checkedValues(), failure.name).toEqual([]);

      // Coming back online loads nothing by itself; only Try again does.
      onlineManager.setOnline(true);
      await settle();
      expect(cue.count("GET"), failure.name).toBe(1);
      expect(screen.getByText(EN.loadFailed), failure.name).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: EN.retry }));
      await waitFor(() => expect(checkedValues(), failure.name).toEqual(["chatty"]));
      expect(screen.queryByText(EN.loadFailed), failure.name).not.toBeInTheDocument();
      expect(cue.count("GET"), failure.name).toBe(2);
      client.clear();
      cleanup();
    }
  });

  it("failed save keeps the saved choice and retries", async () => {
    const failures: Array<{ name: string; answer: Answer; offline?: boolean }> = [
      { name: "a 503 with a message", answer: () => json(503, { message: "store unavailable" }) },
      { name: "a network failure while offline", answer: offline(), offline: true },
    ];
    cue.on("GET", settings("brief"));
    renderSettings();
    await waitFor(() => expect(checkedValues()).toEqual(["brief"]));

    let puts = 0;
    for (const failure of failures) {
      onlineManager.setOnline(!failure.offline);
      cue.on("PUT", failure.answer, settings("chatty"));
      fireEvent.click(radio("chatty"));
      puts += 1;

      expect(await screen.findByText(EN.saveFailed), failure.name).toBeInTheDocument();
      expect(checkedValues(), failure.name).toEqual(["brief"]);
      expect(screen.getByRole("status"), failure.name).toHaveTextContent("");

      // Coming back online sends nothing by itself.
      onlineManager.setOnline(true);
      await settle();
      expect(cue.count("PUT"), failure.name).toBe(puts);

      fireEvent.click(screen.getByRole("button", { name: EN.retry }));
      puts += 1;
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(EN.saved));
      expect(cue.count("PUT"), failure.name).toBe(puts);
      expect(cue.last("PUT")?.body, failure.name).toBe('{"chattiness":"chatty"}');
      expect(checkedValues(), failure.name).toEqual(["chatty"]);
      expect(screen.queryByText(EN.saveFailed), failure.name).not.toBeInTheDocument();

      // Back to Brief for the next failure.
      cue.on("PUT", settings("brief"));
      fireEvent.click(radio("brief"));
      puts += 1;
      await waitFor(() => expect(checkedValues()).toEqual(["brief"]));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(EN.saved));
    }
  });

  it("unknown chattiness selects nothing", async () => {
    cue.on("GET", settings("wordy")).on("PUT", settings("normal"));
    renderSettings();
    await waitFor(() => expect(radio("normal")).toBeEnabled());
    expect(checkedValues()).toEqual([]);

    fireEvent.click(radio("normal"));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(EN.saved));
    expect(cue.last("PUT")?.body).toBe('{"chattiness":"normal"}');
    expect(checkedValues()).toEqual(["normal"]);
  });

  it("a save keeps the profile it started with", async () => {
    const save = held();
    cue.on("GET", settings("normal")).on("PUT", save.answer);
    const { rerender } = renderSettings();
    await waitFor(() => expect(checkedValues()).toEqual(["normal"]));

    // Profile A picks Brief; the save is still running when the person
    // switches to profile B.
    fireEvent.click(radio("brief"));
    await settle();
    expect(cue.last("PUT")).toMatchObject({ profileId: "adult-1", body: '{"chattiness":"brief"}' });

    setProfileId("kid-2");
    active.id = "kid-2";
    cue.on("GET", settings("normal"));
    rerender();
    await waitFor(() => expect(cue.last("GET")?.profileId).toBe("kid-2"));
    await waitFor(() => expect(checkedValues()).toEqual(["normal"]));

    // A's save finishes now, as A.
    save.resolve(json(200, { chattiness: "brief" }));
    await settle();

    expect(client.getQueryData(cueKeys.settings(INSTALLATION, "kid-2"))).toEqual({
      chattiness: "normal",
    });
    expect(client.getQueryData(cueKeys.settings(INSTALLATION, "adult-1"))).toEqual({
      chattiness: "brief",
    });
    expect(checkedValues()).toEqual(["normal"]);
    expect(screen.getByRole("status")).toHaveTextContent("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    for (const value of ["brief", "normal", "chatty"] as const) {
      expect(radio(value)).toBeEnabled();
    }
  });
});
