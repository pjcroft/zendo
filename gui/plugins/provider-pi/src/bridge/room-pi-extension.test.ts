import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { getSupportedThinkingLevels } from "./catalog.js";
import {
  fitLocalMaxTokens,
  registerLocalProviders,
} from "./room-pi-extension.js";

it("undoes Pi's max_tokens 1 for a local server with a small context (#3978)", () => {
  const sent = (provider: string, maxTokens: number) => {
    const payload: { max_tokens?: number } = { max_tokens: maxTokens };
    fitLocalMaxTokens(payload, { provider, maxTokens: 4096 });
    return payload.max_tokens;
  };
  expect(sent("llamacpp", 1)).toBe(4096);
  expect(sent("lmstudio", 1)).toBe(4096);
  expect(sent("ollama", 1033)).toBe(4096);
  expect(sent("vllm", 1)).toBeUndefined();
  expect(sent("mlx", 1)).toBe(1);
  expect(sent("llamacpp", 4096)).toBe(4096);
});

it("attaches local compat flags per model so Pi keeps them through registerProvider", async () => {
  const runtime = await ModelRuntime.create({
    modelsPath: null,
    allowModelNetwork: false,
  });
  registerLocalProviders(
    runtime as unknown as { registerProvider: (name: string, config: Record<string, unknown>) => void },
    JSON.stringify([
      {
        id: "ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: "ollama",
        models: [
          {
            id: "qwen4-35b-a3b-uncensored",
            name: "Qwen4 35B-A3B Uncensored",
            reasoning: true,
            input: ["text"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 32768,
            maxTokens: 8192,
          },
        ],
      },
    ]),
  );

  const model = runtime.getModel("ollama", "qwen4-35b-a3b-uncensored");
  expect(model?.compat).toEqual({
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: false,
    supportsStrictMode: false,
    maxTokensField: "max_tokens",
  });
  expect(getSupportedThinkingLevels(model!)).toEqual(["off"]);
});
