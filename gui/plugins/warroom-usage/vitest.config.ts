import path from "node:path";
import {
  defineWorkspaceTestConfig,
  sharedWorkerProjects,
} from "../../vitest.shared.js";

export default defineWorkspaceTestConfig({
  // src/provider-usage-chain.test.ts imports the bundled provider-usage
  // plugin's schemas cross-package. That package has no installed
  // node_modules in a partial checkout, so its sources cannot resolve
  // @cloudroom/plugin-sdk or zod from their own directory; alias both
  // to the same workspace copies this package resolves (the SDK via
  // its source entry, as the shared config's "source" condition does).
  resolve: {
    alias: [
      {
        find: /^@cloudroom\/plugin-sdk$/,
        replacement: path.resolve(
          __dirname,
          "../../packages/plugin-sdk/src/index.ts",
        ),
      },
      {
        find: /^zod$/,
        replacement: path.resolve(__dirname, "node_modules/zod"),
      },
    ],
  },
  test: {
    silent: "passed-only",
    projects: sharedWorkerProjects({
      pkgDir: __dirname,
      name: "room-plugin-warroom-usage",
      include: ["src/**/*.test.ts"],
    }),
  },
});
