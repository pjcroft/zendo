import { describe, expect, it } from "vitest";
import {
  createHumanClickSigner,
  humanClickAction,
} from "../src/human-click.js";

// An agent that could widen its own edit boundary wouldn't have one, so the boundary route is
// signed like a plugin install and nothing else about the thread is.
describe("thread boundary human click", () => {
  it("signs the boundary change and only the change", () => {
    expect(
      humanClickAction("POST", "/api/v1/cloudroom/threads/thr_1/boundary"),
    ).toBe("thread-boundary");
    expect(
      humanClickAction("GET", "/api/v1/cloudroom/threads/thr_1/boundary"),
    ).toBeNull();
    expect(
      humanClickAction(
        "POST",
        "/api/v1/cloudroom/threads/thr_1/boundary/folders",
      ),
    ).toBeNull();
    const signer = createHumanClickSigner();
    expect(
      signer.sign("POST", "/api/v1/cloudroom/threads/thr_1/boundary"),
    ).toBeTruthy();
  });
  it("signs the /Volumes guard's grant routes too, and nothing beside them", () => {
    // Allowing a grant folder is the same decision wherever Paul makes
    // it. The check grants an agent nothing; the small server project
    // stores the grant on itself since build 75, so it does.
    expect(humanClickAction("POST", "/api/v1/mounted-drive/allow")).toBe("thread-boundary");
    expect(humanClickAction("POST", "/api/v1/threads/thr_1/add-folder")).toBe("thread-boundary");
    expect(humanClickAction("POST", "/api/v1/mounted-drive/check")).toBeNull();
    expect(humanClickAction("POST", "/api/v1/mounted-drive/server-project")).toBe("thread-boundary");
    expect(humanClickAction("POST", "/api/v1/threads/thr_1/add-folder/plan")).toBeNull();
  });
});
