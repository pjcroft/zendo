import { SettingsSection } from "@/components/ui/settings-section";
import { useSystemVersion } from "@/hooks/queries/system-queries";
import { useDesktopUpdateInfo } from "@/hooks/useDesktopUpdateInfo";
import { formatBuildVersion } from "@/lib/build-version";

// Zendo build 65: this page used to fetch the upstream project's release
// feed every time it opened. Those were somebody else's releases, for an app
// Paul doesn't run. Zendo's own history lives in its source tree and in the
// notes that ship with each build, so this page just says which build is
// installed and where the real record is. Nothing here touches the network.
export function ChangelogSettingsSection() {
  const { desktopInfo } = useDesktopUpdateInfo();
  const systemVersion = useSystemVersion().data;
  const version =
    desktopInfo?.version ??
    systemVersion?.desktopVersion ??
    systemVersion?.currentVersion ??
    null;
  return (
    <SettingsSection title="Changelog">
      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p className="text-foreground">
          You're running Zendo{version ? ` ${formatBuildVersion(version)}` : ""}.
        </p>
        <p>
          Zendo is built from source for your Macs, so there's no release
          feed to check and no update to download. Each build's notes come
          with the build itself, and the full history is the commit log in
          the Zendo source tree.
        </p>
      </div>
    </SettingsSection>
  );
}
