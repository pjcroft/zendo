import { useQuery } from "@tanstack/react-query";
import { SettingsSection } from "@/components/ui/settings-section";
import { sdk } from "@/lib/sdk";
import { useCloudroomAccount } from "@/hooks/queries/cloudroom-queries";
import { SelfHostedCoreForm } from "./SelfHostedCoreForm";

/**
 * War Room tweak #13: the "Connect your own Core" form used to live on the
 * Account tab, which is no longer in the settings nav (see
 * settings-sections.ts). The form is load-bearing — it is how the app
 * points at Paul's self-hosted core — so it now sits at the bottom of the
 * Analytics page, in exactly the state CloudroomAccountSettings showed it
 * in: signed out of Cloudroom (connected to his own core, or not connected
 * yet). Signed in to a Cloudroom account there is no self-hosted core to
 * manage here, so the section hides.
 */
/**
 * Real delete, the visible half: what the server says it's holding, so Paul
 * can see the dumpster isn't quietly filling up again. Read-only, and absent
 * until a purging core has answered a sync pass. There's no "compact now" —
 * the core compacts on its own schedule and the contract has no endpoint.
 */
function CoreStorageLine() {
  const query = useQuery({
    queryKey: ["core-storage"],
    queryFn: ({ signal }) => sdk.cloudroom.coreStorage(signal),
    retry: false,
    refetchInterval: 30_000,
  });
  const storage = query.data?.storage;
  if (!storage) return null;
  const mb = storage.journal_bytes / (1024 * 1024);
  const size = mb >= 0.1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(storage.journal_bytes / 1024))} KB`;
  return (
    <p className="text-sm text-muted-foreground">
      On the server: {storage.live} live thread{storage.live === 1 ? "" : "s"},{" "}
      {storage.archived} archived, {storage.tombstones} deleted marker
      {storage.tombstones === 1 ? "" : "s"} (IDs only), {size} of history.
    </p>
  );
}

export function CoreConnectionSettingsSection() {
  const status = useCloudroomAccount();
  const account = status.data?.account;
  if (!status.isError && !status.data) return null;
  if (status.data && (account || status.data.signingIn)) return null;
  return (
    <SettingsSection
      title="Core connection"
      description="The Zendo core this app talks to — your own server, no Cloudroom account needed."
    >
      {status.isError ? (
        <p role="alert" className="text-sm">
          Could not reach the local Zendo backend.
        </p>
      ) : status.data ? (
        <SelfHostedCoreForm
          connected={status.data.selfHosted === true}
          ready={status.data.ready}
          error={status.data.error}
        />
      ) : null}
      {status.data?.selfHosted === true ? <CoreStorageLine /> : null}
    </SettingsSection>
  );
}
