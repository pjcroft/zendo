export const cloudroomVersionPath: string;
export const zendoBuildPath: string;
export function stampRequested(env: NodeJS.ProcessEnv): boolean;
export function parseZendoBuild(value: unknown, source: string): number;
export function resolveZendoVersion(options?: {
  explicit?: string | undefined;
  fileText?: string | undefined;
}): string;
export function cloudroomBundleVersion(version: string): string;
export function readCloudroomVersion(options?: {
  allowMissing?: boolean;
}): Promise<string>;
