// The internal version stays "v58" -- update checks, the server handshake
// and the macOS bundle (58.0.0) all speak that shape. Paul reads builds,
// though, so every surface he can see says "build 58" (build 58,
// 2026-12-18, after the corner of build 57 said "v4"). Anything that
// isn't a Zendo build -- "dev", a server's own 0.0.0, a future semver --
// passes through untouched rather than being dressed up as one.
export function formatBuildVersion(version: string): string {
  const match = /^(?:v([1-9]\d*)|([1-9]\d*)\.0\.0)$/u.exec(version.trim());
  return match === null ? version : `build ${match[1] ?? match[2]}`;
}
