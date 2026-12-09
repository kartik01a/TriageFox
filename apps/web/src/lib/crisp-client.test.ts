import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { crispPush, setCrispUser } from "./crisp-client";

describe("setCrispUser", () => {
  beforeEach(() => {
    (globalThis as { window?: unknown }).window = {};
  });
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("before the chat loads, only sets the token Crisp reads when it starts", () => {
    setCrispUser("token-a");
    expect(window.CRISP_TOKEN_ID).toBe("token-a");
    expect(window.$crisp).toBeUndefined();
  });

  it("once the chat is loaded, switching person resets the conversation", () => {
    const sent: unknown[][] = [];
    window.$crisp = { push: (c) => sent.push(c) };
    window.CRISP_TOKEN_ID = "token-a";
    setCrispUser("token-a");
    expect(sent).toEqual([]);
    setCrispUser(null);
    expect(window.CRISP_TOKEN_ID).toBeNull();
    expect(sent).toEqual([["do", "session:reset"]]);
  });

  it("queues commands until the chat loads", () => {
    crispPush(["do", "chat:open"]);
    expect(window.$crisp).toEqual([["do", "chat:open"]]);
  });
});
