// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessToken, setProfileId, setProfileToken } from "@/api/client";
import { FIELD_OPTIONS_TIMEOUT_MS } from "@/api/adminPluginFieldOptions";
import type { PluginAdminFormField, PluginConfigSchema } from "@/api/types";
import { adminKeys } from "@/hooks/queries/keys";

import { field } from "./adminFormField.test-support";
import { PluginConfigForm } from "./PluginConfigForm";
import { OPTIONS_ROUTE_KEYWORD } from "./schemaFormUtils";

// jsdom lacks the browser methods Radix Select calls when it opens.
if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};

const LOADING_TEXT = "Loading choices…";
const FALLBACK_TEXT = "Couldn't load the choices. Type a value instead.";
const MODELS_URL = "/api/v2/plugin-content/plugins/7/v1/admin/models";

// The settings entry Cue declares: a provider address and a model whose
// choices come from Cue's own route.
const cueSchema: PluginConfigSchema = {
  key: "cue",
  title: "Cue",
  required: true,
  json_schema: JSON.stringify({
    type: "object",
    properties: {
      provider_url: { type: "string", title: "Provider address" },
      model: { type: "string", title: "Model", [OPTIONS_ROUTE_KEYWORD]: "/v1/admin/models" },
    },
  }),
};

const savedCue = { provider_url: "http://ollama:11434", model: "llama3" };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function modelsAnswer(options: { value: string; label: string }[]): Response {
  return jsonResponse(200, { success: true, message: "", options });
}

const fetchMock = vi.fn<typeof fetch>();
let queryClient: QueryClient;

function renderForm(props: Partial<Parameters<typeof PluginConfigForm>[0]> = {}) {
  const onSave = vi.fn();
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }
  render(
    <PluginConfigForm
      schema={cueSchema}
      value={savedCue}
      installationId={7}
      onSave={onSave}
      {...props}
    />,
    { wrapper: Wrapper },
  );
  return { onSave };
}

function routeCalls() {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes("/plugin-content/"));
}

async function openModelSelect() {
  await userEvent.click(await screen.findByRole("combobox", { name: "Model" }));
}

async function expectFallback(message: string) {
  const input = await screen.findByRole("textbox", { name: "Model" });
  await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument());
  expect(input).toHaveValue("llama3");
  expect(input).toBeEnabled();
  expect(screen.queryByRole("combobox", { name: "Model" })).toBeNull();
  expect(screen.queryByText(LOADING_TEXT)).toBeNull();
}

describe("PluginConfigForm live options", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    setAccessToken("admin-access");
    setProfileId("admin-profile");
    setProfileToken(null);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    vi.useRealTimers();
    queryClient.clear();
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    setAccessToken(null);
    setProfileId(null);
    setProfileToken(null);
  });

  it("shows the route's options with the saved value selected", async () => {
    fetchMock.mockResolvedValue(
      modelsAnswer([
        { value: "mistral", label: "Mistral" },
        { value: "llama3", label: "Llama 3" },
      ]),
    );
    renderForm();

    const select = await screen.findByRole("combobox", { name: "Model" });
    expect(select).toHaveTextContent("Llama 3");
    await openModelSelect();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Mistral",
      "Llama 3",
    ]);
    expect(routeCalls()).toHaveLength(1);
    expect(String(routeCalls()[0]![0])).toBe(MODELS_URL);
  });

  it("keeps a saved value the route does not list", async () => {
    fetchMock.mockResolvedValue(modelsAnswer([{ value: "mistral", label: "Mistral" }]));
    const { onSave } = renderForm({ value: { ...savedCue, model: "custom-model" } });

    const select = await screen.findByRole("combobox", { name: "Model" });
    expect(select).toHaveTextContent("custom-model");
    await openModelSelect();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Mistral",
      "custom-model",
    ]);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Save config" }));
    expect(onSave).toHaveBeenLastCalledWith(
      "cue",
      { provider_url: "http://ollama:11434", model: "custom-model" },
      [],
    );
  });

  it("shows the placeholder for an empty saved value", async () => {
    fetchMock.mockResolvedValue(modelsAnswer([{ value: "mistral", label: "Mistral" }]));
    // Cue gives its model text box an example value as a placeholder.
    const { onSave } = renderForm({
      schema: {
        ...cueSchema,
        admin_form: {
          fields: [field("model", "Model", "TEXT", { placeholder: "gemma4:26b" })],
        },
      },
      value: { ...savedCue, model: "" },
    });

    const select = await screen.findByRole("combobox", { name: "Model" });
    expect(select).toHaveTextContent("Select");
    expect(select).not.toHaveTextContent("gemma4:26b");
    await openModelSelect();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Mistral"]);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Save config" }));
    expect(onSave).toHaveBeenLastCalledWith(
      "cue",
      { provider_url: "http://ollama:11434", model: "" },
      [],
    );
  });

  it("shows a plain text box and makes no call without a profile", async () => {
    setProfileId(null);
    renderForm();

    const input = screen.getByRole("textbox", { name: "Model" });
    expect(input).toHaveValue("llama3");
    expect(input).toBeEnabled();
    expect(screen.queryByText(LOADING_TEXT)).toBeNull();
    await act(async () => {});
    expect(routeCalls()).toHaveLength(0);
  });

  it("shows Loading choices while the route answers", async () => {
    fetchMock.mockReturnValue(new Promise<Response>(() => {}));
    renderForm();

    const input = screen.getByRole("textbox", { name: "Model" });
    expect(input).toHaveValue("llama3");
    expect(input).toBeDisabled();
    expect(screen.getByText(LOADING_TEXT)).toBeInTheDocument();
  });

  it("shows the plugin's message when success is false", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: false,
        message: "Cue could not reach the provider at http://ollama:11434.",
        options: [],
      }),
    );
    renderForm();

    await expectFallback("Cue could not reach the provider at http://ollama:11434.");
  });

  it.each<[string, () => void, boolean]>([
    [
      "success is false with no message",
      () => fetchMock.mockResolvedValue(jsonResponse(200, { success: false, message: "" })),
      false,
    ],
    [
      "Silo answers a plain-text 403",
      () => fetchMock.mockResolvedValue(new Response("forbidden", { status: 403 })),
      false,
    ],
    [
      "Silo answers 502",
      () => fetchMock.mockResolvedValue(new Response("plugin route failed", { status: 502 })),
      false,
    ],
    [
      "the network fails",
      () => fetchMock.mockRejectedValue(new TypeError("Failed to fetch")),
      false,
    ],
    [
      "the body is malformed",
      () =>
        fetchMock.mockResolvedValue(
          jsonResponse(200, { success: true, options: [{ value: 3, label: "Three" }] }),
        ),
      false,
    ],
    [
      "no answer arrives within the deadline",
      () =>
        fetchMock.mockImplementation(
          (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("The operation was aborted.", "AbortError")),
              );
            }),
        ),
      true,
    ],
  ])("falls back to a text box when the route fails: %s", async (_name, arrange, stalls) => {
    arrange();
    if (stalls) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      renderForm();
      expect(screen.getByText(LOADING_TEXT)).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(FIELD_OPTIONS_TIMEOUT_MS + 100));
      vi.useRealTimers();
    } else {
      renderForm();
    }

    await expectFallback(FALLBACK_TEXT);
    expect(routeCalls()).toHaveLength(1);
  });

  it("falls back to a text box when the route lists no choices", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        message: "The provider lists no chat models. Type the model name instead.",
        options: [],
      }),
    );
    renderForm();

    await expectFallback("The provider lists no chat models. Type the model name instead.");
  });

  it("asks for the options again after a plugin settings save", async () => {
    fetchMock
      .mockResolvedValueOnce(modelsAnswer([{ value: "llama3", label: "Llama 3" }]))
      .mockResolvedValueOnce(
        modelsAnswer([
          { value: "llama3", label: "Llama 3" },
          { value: "qwen", label: "Qwen" },
        ]),
      );
    renderForm();
    await screen.findByRole("combobox", { name: "Model" });
    expect(routeCalls()).toHaveLength(1);

    // useSavePluginConfig invalidates this key family when a save succeeds.
    await act(() => queryClient.invalidateQueries({ queryKey: adminKeys.pluginInstallations() }));

    await waitFor(() => expect(routeCalls()).toHaveLength(2));
    await openModelSelect();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Llama 3",
      "Qwen",
    ]);
  });

  it("makes no plugin route call without the keyword or an installation id", async () => {
    const plainSchema: PluginConfigSchema = {
      ...cueSchema,
      json_schema: JSON.stringify({
        type: "object",
        properties: {
          provider_url: { type: "string", title: "Provider address" },
          model: { type: "string", title: "Model" },
        },
      }),
    };

    renderForm({ schema: plainSchema });
    await act(async () => {});
    expect(screen.getAllByRole("textbox", { name: "Model" })).toHaveLength(1);

    renderForm({ installationId: undefined, idPrefix: "second" });
    await act(async () => {});
    expect(screen.getAllByRole("textbox", { name: "Model" })).toHaveLength(2);

    expect(routeCalls()).toHaveLength(0);
    expect(screen.queryByText(LOADING_TEXT)).toBeNull();
  });

  it.each<[string, PluginAdminFormField | null, string[]]>([
    ["a secret field", field("model", "Model", "PASSWORD", { secret: true }), []],
    ["a multi-line field", field("model", "Model", "TEXTAREA", { rows: 3 }), []],
    [
      "a select field",
      field("model", "Model", "SELECT", { options: [{ value: "llama3", label: "Llama 3" }] }),
      [],
    ],
    ["a field the environment manages", null, ["model"]],
  ])(
    "ignores the keyword on a field that is not an editable plain text box: %s",
    async (_name, adminField, managedFields) => {
      const schema: PluginConfigSchema = adminField
        ? { ...cueSchema, admin_form: { fields: [adminField] } }
        : cueSchema;
      renderForm({ schema, managedFields });
      await act(async () => {});

      expect(routeCalls()).toHaveLength(0);
      expect(screen.queryByText(LOADING_TEXT)).toBeNull();
      expect(screen.queryByText(FALLBACK_TEXT)).toBeNull();
      if (managedFields.length > 0) {
        expect(screen.getByRole("textbox", { name: "Model" })).toBeDisabled();
        expect(screen.getByText("Managed by the environment")).toBeInTheDocument();
      }
    },
  );
});
