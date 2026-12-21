import { describe, expect, it, vi } from "vitest";
import {
  collectLogLines,
  collectLogPayloads,
  getHelpOutput,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
  type CommandRegistrar,
} from "../helpers/command-output-harness.js";
import { registerThemeCommands } from "../../commands/theme.js";

describe("room-cli theme commands", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerThemeCommands(program, () => "http://server");

  function stubAppearance(
    themeId = "dracula",
    faviconColor = "purple",
    font = "georgia",
  ) {
    const put = vi.fn(async ({ json }) => ({
      ...json,
      customCss: null,
      resolvedCodeTheme: {
        dark: "pierre-dark",
        light: "pierre-light",
        files: {},
      },
    }));
    stubServerApi({
      "v1.system.config.$get": vi.fn(async () => ({
        appearance: {
          themeId,
          faviconColor,
          font,
          customCss: null,
          resolvedCodeTheme: {
            dark: "pierre-dark",
            light: "pierre-light",
            files: {},
          },
        },
      })),
      "v1.settings.appearance.$put": put,
    });
    return put;
  }

  it("preserves the favicon color and font for a theme-only update", async () => {
    const put = stubAppearance();

    await runCommand(["theme", "set", "nord"], register);

    expect(put).toHaveBeenCalledWith({
      json: { themeId: "nord", faviconColor: "purple", font: "georgia" },
    });
  });

  it("sends and prints a complete selection update as JSON", async () => {
    const put = stubAppearance();

    await runCommand(
      ["theme", "set", "nord", "--favicon-color", "teal", "--json"],
      register,
    );

    expect(put).toHaveBeenCalledWith({
      json: { themeId: "nord", faviconColor: "teal", font: "georgia" },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      JSON.stringify(
        {
          themeId: "nord",
          faviconColor: "teal",
          font: "georgia",
          customCss: null,
          resolvedCodeTheme: {
            dark: "pierre-dark",
            light: "pierre-light",
            files: {},
          },
        },
        null,
        2,
      ),
    ]);
  });

  it("sets and resets the favicon color without changing the theme", async () => {
    const put = stubAppearance("plugin:palette:ocean", "purple");

    await runCommand(["theme", "favicon", "set", "blue"], register);
    await runCommand(["theme", "favicon", "reset"], register);

    expect(put).toHaveBeenNthCalledWith(1, {
      json: {
        themeId: "plugin:palette:ocean",
        faviconColor: "blue",
        font: "georgia",
      },
    });
    expect(put).toHaveBeenNthCalledWith(2, {
      json: {
        themeId: "plugin:palette:ocean",
        faviconColor: "default",
        font: "georgia",
      },
    });
  });

  it("resets the theme without resetting the favicon color or font", async () => {
    const put = stubAppearance("nord", "pink");

    await runCommand(["theme", "reset"], register);

    expect(put).toHaveBeenCalledWith({
      // War Room: the fork's default palette is Catppuccin, so reset lands
      // there, not on the upstream "default" palette.
      json: { themeId: "catppuccin", faviconColor: "pink", font: "georgia" },
    });
  });

  it("sets and resets the font without changing the theme", async () => {
    const put = stubAppearance("dracula", "purple", "default");

    await runCommand(["theme", "font", "set", "inter"], register);
    await runCommand(["theme", "font", "reset"], register);

    expect(put).toHaveBeenNthCalledWith(1, {
      json: { themeId: "dracula", faviconColor: "purple", font: "inter" },
    });
    expect(put).toHaveBeenNthCalledWith(2, {
      json: { themeId: "dracula", faviconColor: "purple", font: "default" },
    });
  });

  it("rejects invalid fonts before writing", async () => {
    const put = stubAppearance();

    await expect(
      runCommand(["theme", "font", "set", "comic-sans"], register),
    ).rejects.toThrow("process.exit:1");

    expect(put).not.toHaveBeenCalled();
    expect(collectLogLines(vi.mocked(console.error)).join("\n")).toContain(
      "Invalid font 'comic-sans'",
    );
  });

  it("rejects invalid favicon colors before writing", async () => {
    const put = stubAppearance();

    await expect(
      runCommand(["theme", "favicon", "set", "chartreuse"], register),
    ).rejects.toThrow("process.exit:1");
    await expect(
      runCommand(
        ["theme", "set", "nord", "--favicon-color", "chartreuse"],
        register,
      ),
    ).rejects.toThrow("process.exit:1");

    expect(put).not.toHaveBeenCalled();
    expect(collectLogLines(vi.mocked(console.error)).join("\n")).toContain(
      "Invalid favicon color 'chartreuse'",
    );
  });

  it("documents complete and independent appearance controls in help", async () => {
    const themeHelp = await getHelpOutput(["theme"], register);
    const setHelp = await getHelpOutput(["theme", "set"], register);
    const faviconHelp = await getHelpOutput(["theme", "favicon"], register);
    const fontHelp = await getHelpOutput(["theme", "font"], register);

    expect(themeHelp).toContain("favicon");
    expect(themeHelp).toContain("font");
    expect(themeHelp).not.toContain("code-theme");
    expect(setHelp).toContain("--favicon-color <color>");
    expect(faviconHelp).toContain("set [options] <color>");
    expect(faviconHelp).toContain("reset");
    expect(fontHelp).toContain("set [options] <font>");
    expect(fontHelp).toContain("reset");
  });
});
