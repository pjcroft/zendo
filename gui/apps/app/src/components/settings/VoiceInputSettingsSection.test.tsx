// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@cloudroom/shared-ui/tooltip";
import { afterEach, describe, expect, it } from "vitest";
import {
  TranscriptionServiceSection,
  VoiceInputSettingsSectionContent,
} from "./VoiceInputSettingsSection";

const devices = [
  { deviceId: "macbook-mic", label: "MacBook Pro Microphone" },
  { deviceId: "studio-mic", label: "Studio Display Microphone" },
];

afterEach(() => {
  cleanup();
});

describe("VoiceInputSettingsSectionContent", () => {
  it("keeps the refresh action inline with the heading on mobile", () => {
    render(
      <TooltipProvider>
        <VoiceInputSettingsSectionContent
          devices={devices}
          errorMessage={null}
          isLoading={false}
          isSupported={true}
          onDeviceChange={() => undefined}
          onRefresh={() => undefined}
          preferredDeviceId={null}
        />
      </TooltipProvider>,
    );

    const refreshAction = screen.getByRole("button", {
      name: "Load microphones",
    });
    const sectionHeader = refreshAction.parentElement?.parentElement;
    expect(sectionHeader?.classList.contains("flex-row")).toBe(true);
    expect(sectionHeader?.classList.contains("flex-col")).toBe(false);
  });

  it("offers the transcription engine picker, defaulting to This Mac with the endpoint fields hidden", () => {
    render(<TranscriptionServiceSection />);

    const enginePicker = screen.getByLabelText("Transcription engine");
    expect(enginePicker.textContent).toContain("This Mac (built-in)");
    expect(
      screen.getByText(/transcribed on this Mac by the bundled Whisper engine/),
    ).toBeDefined();
    // Endpoint + model fields render only for the Custom endpoint engine.
    expect(screen.queryByLabelText("Transcription endpoint")).toBeNull();
    expect(screen.queryByLabelText("Transcription model")).toBeNull();
  });

  it("keeps a stale selected microphone visible as unavailable", () => {
    render(
      <TooltipProvider>
        <VoiceInputSettingsSectionContent
          devices={devices}
          errorMessage={null}
          isLoading={false}
          isSupported={true}
          onDeviceChange={() => undefined}
          onRefresh={() => undefined}
          preferredDeviceId="missing-mic"
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("Unavailable microphone")).toBeDefined();
    expect(
      screen.getByText("Selected microphone is unavailable."),
    ).toBeDefined();
  });
});
