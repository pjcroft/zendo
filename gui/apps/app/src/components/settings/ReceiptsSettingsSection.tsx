import { useState } from "react";
import { Button } from "@cloudroom/shared-ui/button";
import { Input } from "@cloudroom/shared-ui/input";
import {
  SettingsSection,
  SettingsWithControl,
} from "@/components/ui/settings-section";
import {
  DEFAULT_RECEIPTS_SERVICE_URL,
  useReceiptsConfig,
} from "@/lib/receipts";

// War Room Receipts: the receipts service on the War Room server
// generates a plain-language receipt for every thread that changes a
// file (and on demand from a thread's Receipt button). These fields
// point the app at that service. See lib/receipts.ts. Clearing the
// service URL switches the Receipt button's service calls off.
export function ReceiptsSettingsSection() {
  const [config, setConfig] = useReceiptsConfig();
  const [serviceUrl, setServiceUrl] = useState(config.serviceUrl);
  const [token, setToken] = useState(config.token);
  const dirty = serviceUrl !== config.serviceUrl || token !== config.token;

  return (
    <SettingsSection
      title="Receipts"
      description="Every thread that changes a file gets a plain-language receipt on your server: the harness and actual model per turn, the folders touched (NAS grants included), every file changed with a diff summary, the commands run, and the provider-reported cost. The Receipt button in a thread's header shows it. Receipts are saved into the project under .warroom/receipts/ and mirrored on the server, where the nightly backup covers them."
    >
      <div className="space-y-4">
        <SettingsWithControl
          label="Service URL"
          description="Base URL of the receipts service on the Zendo server."
        >
          <Input
            aria-label="Receipts service URL"
            value={serviceUrl}
            onChange={(event) => setServiceUrl(event.target.value)}
            placeholder={DEFAULT_RECEIPTS_SERVICE_URL}
            autoComplete="off"
            spellCheck={false}
            className="w-72"
          />
        </SettingsWithControl>
        <SettingsWithControl
          label="Token"
          description="Bearer token the receipts service checks. It lives on the server at /etc/warroom/receipts-token."
        >
          <Input
            aria-label="Receipts service token"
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
