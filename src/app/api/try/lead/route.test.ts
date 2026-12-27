import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  captureTryLead: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("@/lib/utils", () => ({ ensureSameOrigin: () => true, getClientIp: () => "1.2.3.4" }));
vi.mock("@/lib/try-lead", async () => {
  const actual = await vi.importActual<typeof import("@/lib/try-lead")>("@/lib/try-lead");
  return { normalizeLeadEmail: actual.normalizeLeadEmail, captureTryLead: mocks.captureTryLead };
});
vi.mock("@/lib/db", () => ({ prisma: {}, isDatabaseReady: () => false }));

import { createTryResultToken } from "@/lib/try-result-token";
import { POST } from "./route";

const token = () => createTryResultToken("linkedin-headline", { headline: "Product Manager | B2B SaaS", why: "Names the role." })!;
const post = (body: unknown) =>
  POST(new Request("http://localhost:3000/api/try/lead", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("POST /api/try/lead", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rateLimit.mockResolvedValue({ ok: true });
    mocks.captureTryLead.mockResolvedValue({ sent: true, nurture: true });
  });

  it("captures the lead with the verified result", async () => {
    const res = await post({ email: " Jane@Example.com ", resultToken: token(), consent: true });
    expect(res.status).toBe(200);
    expect(mocks.captureTryLead).toHaveBeenCalledWith(expect.objectContaining({
      email: "jane@example.com",
      tool: "linkedin-headline",
      result: { headline: "Product Manager | B2B SaaS", why: "Names the role." },
      source: "direct",
    }));
  });

  it("rejects bad emails, missing consent and forged results", async () => {
    expect((await post({ email: "nope", resultToken: token(), consent: true })).status).toBe(400);
    expect((await post({ email: "a@b.co", resultToken: token() })).status).toBe(400);
    expect((await post({ email: "a@b.co", resultToken: "abc.def", consent: true })).status).toBe(400);
    expect(mocks.captureTryLead).not.toHaveBeenCalled();
  });

  it("rate limits per IP and per email", async () => {
    mocks.rateLimit.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
    expect((await post({ email: "a@b.co", resultToken: token(), consent: true })).status).toBe(429);
    expect(mocks.rateLimit).toHaveBeenCalledWith("try-lead:email:a@b.co", 3, 86_400_000);
  });

  it("answers the same for suppressed addresses", async () => {
    mocks.captureTryLead.mockResolvedValue({ sent: false, nurture: false, reason: "suppressed" });
    const res = await post({ email: "a@b.co", resultToken: token(), consent: true });
    expect(res.status).toBe(200);
  });
});
