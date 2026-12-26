import { useState } from "react";
import { Button } from "@cloudroom/shared-ui/button";
import { Input } from "@cloudroom/shared-ui/input";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@cloudroom/shared-ui/coarse-pointer-sizing";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@cloudroom/shared-ui/dropdown-menu";
import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@cloudroom/shared-ui/tooltip";
import {
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section";
import {
  useAudioInputDevices,
  type AudioInputDeviceOption,
} from "@/hooks/useAudioInputDevices";
import {
  useAudioInputDevicePreference,
  type PreferredAudioInputDeviceId,
} from "@/lib/audio-input-device-preference";
import {
  DEFAULT_VOICE_TRANSCRIPTION_MODEL,
  useVoiceTranscriptionEndpoint,
  type VoiceTranscriptionEngine,
} from "@/lib/voice-transcription-endpoint";
import {
  DEFAULT_DEB_GPU_WAKE_SERVICE_URL,
  useDebGpuWakeConfig,
} from "@/lib/deb-gpu-wake";
import {
  SETTINGS_DROPDOWN_CONTENT_CLASS,
  SETTINGS_DROPDOWN_TRIGGER_CLASS,
} from "./settings-dropdown";

interface VoiceInputSettingsSectionContentProps {
  devices: readonly AudioInputDeviceOption[];
  errorMessage: string | null;
  isLoading: boolean;
  isSupported: boolean;
  onDeviceChange: (deviceId: PreferredAudioInputDeviceId) => void;
  onRefresh: (requestPermission: boolean) => void;
  preferredDeviceId: PreferredAudioInputDeviceId;
}

const SYSTEM_DEFAULT_MICROPHONE_LABEL = "System default";
const MICROPHONE_SETTING_LABEL = "Microphone";

function selectedMicrophoneLabel({
  devices,
  isSupported,
  preferredDeviceId,
}: {
  devices: readonly AudioInputDeviceOption[];
  isSupported: boolean;
  preferredDeviceId: PreferredAudioInputDeviceId;
}): string {
  if (!isSupported) {
    return "Unsupported";
  }
  if (preferredDeviceId === null) {
    return SYSTEM_DEFAULT_MICROPHONE_LABEL;
  }
  return (
    devices.find((device) => device.deviceId === preferredDeviceId)?.label ??
    "Unavailable microphone"
  );
}

function microphoneSettingDescription({
  devices,
  errorMessage,
  isLoading,
  isSupported,
  preferredDeviceId,
}: {
  devices: readonly AudioInputDeviceOption[];
  errorMessage: string | null;
  isLoading: boolean;
  isSupported: boolean;
  preferredDeviceId: PreferredAudioInputDeviceId;
}): string {
  if (!isSupported) {
    return "This browser does not expose microphone devices.";
  }
  if (isLoading) {
    return "Loading microphones.";
  }
  if (errorMessage !== null) {
    return errorMessage;
  }
  if (
    preferredDeviceId !== null &&
    devices.every((device) => device.deviceId !== preferredDeviceId)
  ) {
    return "Selected microphone is unavailable.";
  }
  if (devices.length === 0) {
    return "No microphones found.";
  }
  return "Used for prompt voice input.";
}

export function VoiceInputSettingsSectionContent({
  devices,
  errorMessage,
  isLoading,
  isSupported,
  onDeviceChange,
  onRefresh,
  preferredDeviceId,
}: VoiceInputSettingsSectionContentProps) {
  const triggerLabel = selectedMicrophoneLabel({
    devices,
    isSupported,
    preferredDeviceId,
  });

  return (
    <SettingsSection
      title="Voice Input"
      actionPlacement="inline"
      action={
        <Tooltip delayDuration={300} disableHoverableContent>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              disabled={!isSupported || isLoading}
              onClick={() => onRefresh(true)}
              aria-label={
                isLoading ? "Loading microphones" : "Load microphones"
              }
            >
              <Icon
                name="RotateCcw"
                className={cn("size-3.5", isLoading && "animate-spin")}
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Load microphones</TooltipContent>
        </Tooltip>
      }
    >
      <SettingsWithControl
        label={MICROPHONE_SETTING_LABEL}
        description={microphoneSettingDescription({
          devices,
          errorMessage,
          isLoading,
          isSupported,
          preferredDeviceId,
        })}
      >
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) {
              onRefresh(false);
            }
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
              aria-label={MICROPHONE_SETTING_LABEL}
              disabled={!isSupported}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Icon name="Mic" className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{triggerLabel}</span>
              </span>
              <Icon
                name="ChevronDown"
                className="size-3.5 text-muted-foreground"
              />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className={SETTINGS_DROPDOWN_CONTENT_CLASS}
            mobileTitle="Microphone"
          >
            <DropdownMenuItem onSelect={() => onDeviceChange(null)}>
              {SYSTEM_DEFAULT_MICROPHONE_LABEL}
              <Icon
                name="Check"
                className={cn(
                  "ml-auto",
                  preferredDeviceId !== null && "opacity-0",
                  COARSE_POINTER_ICON_SIZE_CLASS,
                )}
              />
            </DropdownMenuItem>
            {devices.length > 0 ? <DropdownMenuSeparator /> : null}
            {devices.map((device) => (
              <DropdownMenuItem
                key={device.deviceId}
                onSelect={() => onDeviceChange(device.deviceId)}
              >
                <span className="min-w-0 truncate">{device.label}</span>
                <Icon
                  name="Check"
                  className={cn(
                    "ml-auto",
                    preferredDeviceId !== device.deviceId && "opacity-0",
                    COARSE_POINTER_ICON_SIZE_CLASS,
                  )}
                />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsWithControl>
    </SettingsSection>
  );
}

export function VoiceInputSettingsSection() {
  const [preferredDeviceId, setPreferredDeviceId] =
    useAudioInputDevicePreference();
  const { devices, errorMessage, isLoading, isSupported, refresh } =
    useAudioInputDevices();

  return (
    <>
      <VoiceInputSettingsSectionContent
        devices={devices}
        errorMessage={errorMessage}
        isLoading={isLoading}
        isSupported={isSupported}
        onDeviceChange={setPreferredDeviceId}
        onRefresh={(requestPermission) => {
          void refresh({ requestPermission });
        }}
        preferredDeviceId={preferredDeviceId}
      />
      <TranscriptionServiceSection />
      <DebGpuWakeServiceSection />
    </>
  );
}

// War Room tweaks #4 + #10: the transcription engine choice. "This Mac"
// is the bundled on-device Whisper engine (tweak #10); "Custom endpoint"
// is Paul's own OpenAI-compatible server (Speaches on deb-gpu, tweak #4);
// "Built-in (account)" is the upstream Core path, account-gated. See
// lib/voice-transcription-endpoint.ts.
const TRANSCRIPTION_ENGINE_OPTIONS: readonly {
  engine: VoiceTranscriptionEngine;
  label: string;
  description: string;
}[] = [
  {
    engine: "local",
    label: "This Mac (built-in)",
    description:
      "Recordings are transcribed on this Mac by the bundled Whisper engine. Nothing leaves the machine and it works offline — deb-gpu can stay asleep.",
  },
  {
    engine: "endpoint",
    label: "Custom endpoint",
    description:
      "Recordings are sent to your own transcription server and the text is put in the composer. The server lives on deb-gpu, which sleeps when idle — when it has dozed off, Zendo wakes it via the wake service below and retries the recording.",
  },
  {
    engine: "core",
    label: "Built-in (account)",
    description:
      "Uses the built-in transcription, which needs a Cloudroom account or a Codex connection.",
  },
];

export function TranscriptionServiceSection() {
  const [config, setConfig] = useVoiceTranscriptionEndpoint();
  const [engine, setEngine] = useState(config.engine);
  const [endpoint, setEndpoint] = useState(config.endpoint);
  const [model, setModel] = useState(config.model);
  const dirty =
    engine !== config.engine ||
    endpoint !== config.endpoint ||
    model !== config.model;
  const selectedEngine =
    TRANSCRIPTION_ENGINE_OPTIONS.find((option) => option.engine === engine) ??
    TRANSCRIPTION_ENGINE_OPTIONS[0];

  return (
    <SettingsSection
      title="Transcription service"
      description="Choose how voice recordings are turned into text."
    >
      <div className="space-y-4">
        <SettingsWithControl
          label="Engine"
          description={selectedEngine.description}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
                aria-label="Transcription engine"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon name="Mic" className="size-3.5 shrink-0" />
                  <span className="min-w-0 truncate">
                    {selectedEngine.label}
                  </span>
                </span>
                <Icon
                  name="ChevronDown"
                  className="size-3.5 text-muted-foreground"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className={SETTINGS_DROPDOWN_CONTENT_CLASS}
              mobileTitle="Transcription engine"
            >
              {TRANSCRIPTION_ENGINE_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option.engine}
                  onSelect={() => setEngine(option.engine)}
                >
                  <span className="min-w-0 truncate">{option.label}</span>
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      engine !== option.engine && "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </SettingsWithControl>
        {engine === "endpoint" ? (
          <>
            <SettingsWithControl
              label="Endpoint"
              description="Base URL of an OpenAI-compatible speech API. Recordings are POSTed to its /audio/transcriptions."
            >
              <Input
                aria-label="Transcription endpoint"
                value={endpoint}
                onChange={(event) => setEndpoint(event.target.value)}
                placeholder="http://192.168.2.121:8000/v1"
                autoComplete="off"
                spellCheck={false}
                className="w-72"
              />
            </SettingsWithControl>
            <SettingsWithControl
              label="Model"
              description="The Whisper model the server should run, in the server's own naming."
            >
              <Input
                aria-label="Transcription model"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={DEFAULT_VOICE_TRANSCRIPTION_MODEL}
                autoComplete="off"
                spellCheck={false}
                className="w-72"
              />
            </SettingsWithControl>
          </>
        ) : null}
        <div>
          <Button
            type="button"
            size="sm"
            disabled={!dirty}
            onClick={() =>
              setConfig({
                engine,
                endpoint: endpoint.trim(),
                model: model.trim(),
              })
            }
          >
            Save
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}

// War Room tweak #7: the wake service on the War Room server wakes
// deb-gpu (Wake-on-LAN) when Paul picks one of its models or dictates
// while it sleeps. See lib/deb-gpu-wake.ts. Clearing the service URL
// disables wake-on-pick and the voice auto-wake.
function DebGpuWakeServiceSection() {
  const [config, setConfig] = useDebGpuWakeConfig();
  const [serviceUrl, setServiceUrl] = useState(config.serviceUrl);
  const [token, setToken] = useState(config.token);
  const dirty = serviceUrl !== config.serviceUrl || token !== config.token;

  return (
    <SettingsSection
      title="deb-gpu wake service"
      description="deb-gpu sleeps when idle, but its models (Qwen in OpenCode, and the transcription server above) should just work when picked. This service runs on your Zendo server: Zendo asks it to send deb-gpu's Wake-on-LAN packet and waits until the model servers answer before letting a message send. Clear the service URL to switch wake-on-pick off. For voice, the wake applies only when the transcription engine above is Custom endpoint — the built-in engine runs on this Mac and never wakes anything."
    >
      <div className="space-y-4">
        <SettingsWithControl
          label="Service URL"
          description="Base URL of the wake service on the Zendo server."
        >
          <Input
            aria-label="Wake service URL"
            value={serviceUrl}
            onChange={(event) => setServiceUrl(event.target.value)}
            placeholder={DEFAULT_DEB_GPU_WAKE_SERVICE_URL}
            autoComplete="off"
            spellCheck={false}
            className="w-72"
          />
        </SettingsWithControl>
        <SettingsWithControl
          label="Token"
          description="Bearer token the wake service checks. It lives on the server at /etc/warroom/wake-token."
        >
          <Input
            aria-label="Wake service token"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="w-72"
          />
        </SettingsWithControl>
        <div>
          <Button
            type="button"
            size="sm"
            disabled={!dirty}
            onClick={() =>
              setConfig({
                serviceUrl: serviceUrl.trim(),
                token: token.trim(),
              })
            }
          >
            Save
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
