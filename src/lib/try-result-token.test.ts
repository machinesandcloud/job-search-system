import { describe, expect, it } from "vitest";
import { createTryResultToken, verifyTryResultToken } from "./try-result-token";

const env = { APP_SECRET: "test-secret", NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv;
const result = { rewrite: "Grew followers 40% by running a weekly content calendar", why: "Leads with the result." };

describe("try result token", () => {
  it("round-trips a signed result", () => {
    const token = createTryResultToken("resume-rewrite", result, { env, now: 1_000 })!;
    expect(verifyTryResultToken(token, { env, now: 2_000 })).toEqual({ tool: "resume-rewrite", result });
  });

  it("rejects tampering, other secrets and expired tokens", () => {
    const token = createTryResultToken("resume-rewrite", result, { env, now: 1_000 })!;
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ t: "resume-rewrite", r: { rewrite: "spam", why: "x" }, iat: 1_000 })).toString("base64url");
    expect(verifyTryResultToken(`${forged}.${sig}`, { env, now: 2_000 })).toBeNull();
    expect(verifyTryResultToken(`${payload}.${sig}x`, { env, now: 2_000 })).toBeNull();
    expect(verifyTryResultToken(token, { env: { APP_SECRET: "other" } as unknown as NodeJS.ProcessEnv, now: 2_000 })).toBeNull();
    expect(verifyTryResultToken(token, { env, now: 1_000 + 3 * 60 * 60 * 1000 })).toBeNull();
    expect(verifyTryResultToken(42, { env })).toBeNull();
  });

  it("refuses to sign in production without APP_SECRET", () => {
    expect(createTryResultToken("resume-rewrite", result, { env: { NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv })).toBeNull();
  });
});
