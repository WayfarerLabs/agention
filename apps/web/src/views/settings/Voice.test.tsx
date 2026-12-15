import type { SettingsResult, VoiceSettings } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  csrf,
  FakeApi,
  failure,
  installPasskeys,
  installRecorder,
  noSettings,
  renderAt,
  signedIn,
  signInAgainFor,
} from "../../test-support.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
  passkeysRecent(true);
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
  Reflect.deleteProperty(navigator, "credentials");
  Reflect.deleteProperty(navigator, "mediaDevices");
});

const openAi = "https://api.openai.com/v1";

// The passkey list says whether the sign-in is recent.
function passkeysRecent(recent: boolean) {
  api.on("GET", "/passkeys", { body: { passkeys: [], recent } });
}

function voice(overrides: Partial<VoiceSettings> = {}): VoiceSettings {
  return {
    on: true,
    base_url: openAi,
    model: "gpt-transcribe",
    prompt: null,
    key: "set",
    key_ending: "c3dE",
    from_environment: [],
    invalid: false,
    ...overrides,
  };
}

const section = () => screen.getByRole("region", { name: "Voice" });
const field = (name: string) => within(section()).getByLabelText<HTMLInputElement>(name);
const button = (name: string) => within(section()).getByRole<HTMLButtonElement>("button", { name });
// The masking that a key in effect shows as, but for its ending.
const maskOnly = /^\u2022+$/;
// Whether the key's field shows a key in effect, read-only and masked, ending
// in ending when the server shows one.
function expectMaskedKey(ending: string | null) {
  const key = field("Key");
  expect(key.readOnly).toBe(true);
  expect(key.value.slice(0, -4)).toMatch(maskOnly);
  expect(ending === null ? key.value : key.value.slice(-4)).toMatch(ending ?? maskOnly);
}

// The settings these tests answer with: the voice settings given, on a server
// without files.
type VoiceAnswer = Pick<SettingsResult, "voice">;
const settingsOf = (answer: VoiceAnswer): SettingsResult => ({ ...noSettings, ...answer });

async function open(settings: VoiceAnswer) {
  api.on("GET", "/settings", { body: settingsOf(settings) });
  renderAt("/settings/voice");
  await within(await screen.findByRole("region", { name: "Voice" })).findByRole("button", {
    name: /^(Set up|Save)$/,
  });
}

// later answers as a server does, a little after the request, so focus that
// waits for the answer is tested as a browser meets it.
function later(body: VoiceAnswer) {
  return () =>
    new Promise<{ body: SettingsResult }>((resolve) => {
      setTimeout(() => resolve({ body: settingsOf(body) }), 50);
    });
}

// answerSaves answers a save with the settings given, and lists what each
// save carried.
function answerSaves(settings: VoiceAnswer) {
  api.on("POST", "/settings/voice", { body: settingsOf(settings) });
  return () => api.callsTo("POST", "/settings/voice").map((call) => call.body);
}

describe("voice in Settings", () => {
  it("offers to sign in again under Save and Turn off, holding them back until then", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    passkeysRecent(false);
    await open({ voice: voice() });
    for (const control of [button("Save"), button("Turn off")]) {
      expect(control.disabled).toBe(true);
    }
    // One offer serves the row of controls it holds back.
    const offer = signInAgainFor(button("Save"));
    expect(offer).toBeDefined();
    expect(signInAgainFor(button("Turn off"))).toBe(offer);
    expect(
      button("Turn off").compareDocumentPosition(offer as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    api
      .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    passkeysRecent(true);
    fireEvent.click(offer as HTMLElement);
    await waitFor(() => expect(button("Save").disabled).toBe(false));
    expect(button("Turn off").disabled).toBe(false);
    expect(signInAgainFor(button("Save"))).toBeUndefined();
    // Focus goes to Save, which the offer unlocked, so the next press saves.
    await waitFor(() => expect(document.activeElement).toBe(button("Save")));
  });

  it("focuses an open Turn off question's confirming button once signed in again, its sign-in having gone stale", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    await open({ voice: voice() });
    fireEvent.click(button("Turn off"));
    passkeysRecent(false);
    fireEvent.focus(window);
    await waitFor(() => expect(button("Turn voice off").disabled).toBe(true));
    const offer = signInAgainFor(button("Save"));
    expect(offer).toBeDefined();
    offer?.focus();
    api
      .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    passkeysRecent(true);
    fireEvent.click(offer as HTMLElement);
    await waitFor(() => expect(button("Turn voice off").disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(button("Turn voice off")));
    expect(api.callsTo("POST", "/settings/voice/clear")).toEqual([]);
  });

  it("focuses Save once signed in again after the Turn off question was cancelled", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    await open({ voice: voice() });
    fireEvent.click(button("Turn off"));
    fireEvent.click(button("Cancel"));
    passkeysRecent(false);
    fireEvent.focus(window);
    await waitFor(() => expect(button("Save").disabled).toBe(true));
    const offer = signInAgainFor(button("Save"));
    expect(offer).toBeDefined();
    offer?.focus();
    api
      .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    passkeysRecent(true);
    fireEvent.click(offer as HTMLElement);
    await waitFor(() => expect(button("Save").disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(button("Save")));
  });

  it("keeps what was typed while signing in again", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    passkeysRecent(false);
    await open({ voice: voice() });
    fireEvent.change(field("Model"), { target: { value: "whisper-large" } });
    api
      .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    passkeysRecent(true);
    fireEvent.click(signInAgainFor(button("Save")) as HTMLElement);
    await waitFor(() => expect(button("Save").disabled).toBe(false));
    expect(field("Model").value).toBe("whisper-large");
  });

  it("is off until set up, then offers OpenAI first, which needs a key", async () => {
    await open({ voice: null });
    fireEvent.click(button("Set up"));
    const provider = within(section()).getByLabelText<HTMLSelectElement>("Provider");
    await waitFor(() => expect(document.activeElement).toBe(provider));
    expect(Array.from(provider.options).map((option) => option.textContent)).toEqual([
      "OpenAI",
      "Groq",
      "Your own server",
    ]);
    expect([field("Base URL").value, field("Model").value]).toEqual([openAi, "gpt-transcribe"]);
    expect(within(section()).getByRole("link").getAttribute("href")).toMatch(/^https:\/\//);

    const saves = answerSaves({ voice: voice() });
    fireEvent.click(button("Save"));
    expect(field("Key").getAttribute("aria-invalid")).toBe("true");
    expect(saves()).toEqual([]);

    fireEvent.change(field("Key"), { target: { value: "sk-new" } });
    fireEvent.change(field("Additional context"), { target: { value: "Agention" } });
    api.on("GET", "/settings", later({ voice: voice({ prompt: "Agention" }) }));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()).toEqual([
      { base_url: openAi, model: "gpt-transcribe", prompt: "Agention", api_key: "sk-new" },
    ]);
    expect(api.callsTo("POST", "/settings/voice")[0]?.headers["x-csrf-token"]).toBe(csrf);
    // The form shows the saved settings afresh, with focus on Save.
    await within(section()).findByRole("status");
    await waitFor(() => expect(field("Additional context").value).toBe("Agention"));
    await waitFor(() => expect(document.activeElement).toBe(button("Save")));

    // A later save does the same, once the form shows what it saved.
    answerSaves({ voice: voice({ prompt: "Agention, Wayfarer" }) });
    api.on("GET", "/settings", later({ voice: voice({ prompt: "Agention, Wayfarer" }) }));
    fireEvent.change(field("Additional context"), { target: { value: "Agention, Wayfarer" } });
    const before = button("Save");
    fireEvent.click(before);
    await waitFor(() => expect(button("Save")).not.toBe(before));
    await waitFor(() => expect(document.activeElement).toBe(button("Save")));
  });

  it("leaves focus where the operator moved it while a save was answered", async () => {
    await open({ voice: voice() });
    answerSaves({ voice: voice() });
    api.on("GET", "/settings", later({ voice: voice() }));
    const reads = api.callsTo("GET", "/settings").length;
    button("Save").focus();
    fireEvent.click(button("Save"));
    field("Model").focus();
    await within(section()).findByRole("status");
    await waitFor(() => expect(api.callsTo("GET", "/settings").length).toBeGreaterThan(reads));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.activeElement).toBe(field("Model"));
  });

  it("leaves each field for the section's heading with Escape, keeping every choice and saving nothing", async () => {
    await open({ voice: null });
    fireEvent.click(button("Set up"));
    const typed: [string, string][] = [
      ["Base URL", "https://voice.example/v1"],
      ["Model", "whisper-1"],
      ["Additional context", "Agention"],
      ["Key", "sk-new"],
    ];
    for (const [name, value] of typed) {
      fireEvent.change(field(name), { target: { value } });
    }
    const heading = screen.getByRole("heading", { level: 2, name: "Voice" });
    for (const [name] of typed) {
      field(name).focus();
      expect(fireEvent.keyDown(field(name), { key: "Escape" })).toBe(false);
      expect(document.activeElement).toBe(heading);
    }
    expect(typed.map(([name]) => field(name).value)).toEqual(typed.map(([, value]) => value));
    expect(within(section()).getByLabelText<HTMLSelectElement>("Provider").value).toBe("own");
    expect(api.callsTo("POST", "/settings/voice")).toEqual([]);
  });

  it("goes back to off from a setup not saved, with focus on Set up", async () => {
    await open({ voice: null });
    fireEvent.click(button("Set up"));
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(document.activeElement).toBe(button("Set up")));
    expect(within(section()).queryByLabelText("Base URL")).toBeNull();
  });

  it("fills the form from the preset chosen, and from the operator's own server", async () => {
    await open({ voice: null });
    fireEvent.click(button("Set up"));
    const provider = within(section()).getByLabelText<HTMLSelectElement>("Provider");
    fireEvent.change(provider, { target: { value: "Groq" } });
    expect(field("Base URL").value).toBe("https://api.groq.com/openai/v1");
    fireEvent.change(provider, { target: { value: "own" } });
    expect([field("Base URL").value, field("Model").value]).toEqual(["", ""]);
    fireEvent.change(field("Base URL"), { target: { value: "http://192.168.1.20:8000/v1" } });
    // Where recordings go, and a warning for plain http.
    expect(within(section()).getAllByText(/192\.168\.1\.20:8000/).length).toBeGreaterThan(0);
    expect(section().querySelector(".notice.warning")).not.toBeNull();
    fireEvent.change(field("Base URL"), { target: { value: "https://transcribe.example/v1" } });
    expect(section().querySelector(".notice.warning")).toBeNull();
  });

  it("refuses a malformed base URL itself, and shows the server's refusal of a host", async () => {
    await open({ voice: null });
    fireEvent.click(button("Set up"));
    fireEvent.change(within(section()).getByLabelText("Provider"), { target: { value: "own" } });
    fireEvent.change(field("Base URL"), { target: { value: "http://transcribe.example/v1?x=1" } });
    fireEvent.change(field("Model"), { target: { value: "whisper" } });
    fireEvent.click(button("Save"));
    expect(field("Base URL").getAttribute("aria-invalid")).toBe("true");
    expect(api.callsTo("POST", "/settings/voice")).toEqual([]);

    // Which hosts a base URL may reach is the server's to judge.
    fireEvent.change(field("Base URL"), { target: { value: "http://transcribe.example/v1" } });
    api.on("POST", "/settings/voice", failure("invalid_input", "x", { field: "base_url" }));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(api.callsTo("POST", "/settings/voice")).toHaveLength(1));
    await waitFor(() => expect(field("Base URL").getAttribute("aria-invalid")).toBe("true"));
  });

  it("shows a refusal at the field it names", async () => {
    await open({ voice: voice() });
    api.on("POST", "/settings/voice", failure("invalid_input", "x", { field: "model" }));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(field("Model").getAttribute("aria-invalid")).toBe("true"));
  });

  it("shows a saved key masked in its field, with Replace, and sends a key only when one is entered", async () => {
    await open({ voice: voice({ prompt: "Names" }) });
    expectMaskedKey("c3dE");
    const saves = answerSaves({ voice: voice() });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toEqual({ base_url: openAi, model: "gpt-transcribe", prompt: "Names" });

    fireEvent.click(button("Replace"));
    await waitFor(() => expect(document.activeElement).toBe(field("Key")));
    expect(field("Key").value).toBe("");
    expect(field("Key").type).toBe("password");
    expect(field("Key").readOnly).toBe(false);
  });

  it("shows a saved key with no ending as masked throughout", async () => {
    await open({ voice: voice({ key_ending: null }) });
    expectMaskedKey(null);
  });

  it("asks for the key again when the base URL moves from the one it was saved for", async () => {
    await open({ voice: voice({ base_url: "https://api.groq.com/openai/v1", model: "whisper" }) });
    expectMaskedKey("c3dE");
    fireEvent.change(within(section()).getByLabelText("Provider"), {
      target: { value: "OpenAI" },
    });
    // The saved key would be left behind, so the field shows in place of the
    // mask, and Save says why it waits.
    expect(field("Key").readOnly).toBe(false);
    expect(field("Key").value).toBe("");
    fireEvent.click(button("Save"));
    expect(field("Key").getAttribute("aria-invalid")).toBe("true");
    expect(api.callsTo("POST", "/settings/voice")).toEqual([]);
    // Back at the saved address, the key shows masked again.
    fireEvent.change(within(section()).getByLabelText("Provider"), {
      target: { value: "Groq" },
    });
    expectMaskedKey("c3dE");
  });

  it("shows a saved key for another address as the field, empty", async () => {
    await open({
      voice: voice({ base_url: "http://10.0.0.5:8000/v1", key: "unused", key_ending: null }),
    });
    expect(field("Key").value).toBe("");
    expect(field("Key").readOnly).toBe(false);
  });

  it("shows what the environment supplies read-only, and leaves it out of a save", async () => {
    await open({
      voice: voice({ key: "none", key_ending: "x8yZ", from_environment: ["base_url", "api_key"] }),
    });
    expect(within(section()).queryByLabelText("Base URL")).toBeNull();
    expect(within(section()).queryByLabelText("Provider")).toBeNull();
    expect(within(section()).getByText(openAi).tagName).toBe("CODE");
    expectMaskedKey("x8yZ");
    expect(within(section()).queryByRole("button", { name: "Replace" })).toBeNull();
    const saves = answerSaves({ voice: voice() });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(saves()).toEqual([{ model: "gpt-transcribe" }]));
  });

  it("turns voice off once confirmed, with focus on Set up", async () => {
    await open({ voice: voice() });
    api.on("POST", "/settings/voice/clear", { body: { voice: null } });
    fireEvent.click(button("Turn off"));
    api.on("GET", "/settings", later({ voice: null }));
    fireEvent.click(button("Turn voice off"));
    await within(section()).findByRole("button", { name: "Set up" });
    await waitFor(() => expect(document.activeElement).toBe(button("Set up")));
    expect(api.callsTo("POST", "/settings/voice/clear")[0]?.headers["x-csrf-token"]).toBe(csrf);
  });

  it("clears the saved settings, leaving voice on, under an environment base URL and model", async () => {
    await open({ voice: voice({ from_environment: ["base_url", "model"], prompt: "Names" }) });
    expect(within(section()).queryByRole("button", { name: "Turn off" })).toBeNull();
    button("Clear saved settings");
  });

  it("turns voice off under an environment base URL alone, since the model is saved here", async () => {
    await open({ voice: voice({ from_environment: ["base_url"] }) });
    expect(within(section()).queryByRole("button", { name: "Clear saved settings" })).toBeNull();
    const cleared = voice({
      on: false,
      model: null,
      key: "none",
      key_ending: null,
      from_environment: ["base_url"],
    });
    api.on("POST", "/settings/voice/clear", { body: { voice: cleared } });
    fireEvent.click(button("Turn off"));
    api.on("GET", "/settings", later({ voice: cleared }));
    fireEvent.click(button("Turn voice off"));
    await waitFor(() =>
      expect(within(section()).queryByRole("button", { name: "Turn off" })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(button("Save")));
  });

  it("shows saved settings the rules refuse as invalid, and clears them", async () => {
    await open({
      voice: voice({
        on: false,
        base_url: null,
        model: null,
        key: "none",
        key_ending: null,
        invalid: true,
      }),
    });
    expect(section().querySelector(".notice.warning")).not.toBeNull();
    api.on("POST", "/settings/voice/clear", { body: { voice: null } });
    fireEvent.click(button("Clear saved settings"));
    api.on("GET", "/settings", { body: settingsOf({ voice: null }) });
    fireEvent.click(button("Clear them"));
    await within(section()).findByRole("button", { name: "Set up" });
  });

  it("offers Try it once voice is on, through dictation", async () => {
    installRecorder();
    await open({ voice: voice() });
    const tryIt = within(section()).getByRole("region", { name: "Try it" });
    within(tryIt).getByRole("button", { name: "Dictate" });
  });

  it("clears what Try it heard when it records again", async () => {
    installRecorder();
    await open({ voice: voice() });
    const tryIt = within(section()).getByRole("region", { name: "Try it" });
    const heard = () => tryIt.querySelector(".heard");
    api.on("POST", "/transcriptions", { body: { text: "SQLite" } });
    fireEvent.click(within(tryIt).getByRole("button", { name: "Dictate" }));
    fireEvent.click(await within(tryIt).findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(heard()).not.toBeNull());

    api.on("POST", "/transcriptions", failure("provider_failed", "x"));
    fireEvent.click(within(tryIt).getByRole("button", { name: "Dictate" }));
    await within(tryIt).findByRole("button", { name: "Stop" });
    expect(heard()).toBeNull();
    fireEvent.click(within(tryIt).getByRole("button", { name: "Stop" }));
    await within(tryIt).findByRole("button", { name: "Retry" });
    expect(heard()).toBeNull();
  });
});
