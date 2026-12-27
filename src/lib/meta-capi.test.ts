import crypto from "crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildMetaEventPayload,
  getMetaPurchaseValue,
  getMetaRequestContext,
  readCookie,
  sendMetaEvent,
  sha256Normalized,
} from "./meta-capi";

const ENV = { META_PIXEL_ID: "123456", META_CAPI_ACCESS_TOKEN: "tok_test" } as unknown as NodeJS.ProcessEnv;

function sha(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

describe("sha256Normalized", () => {
  it("lowercases and trims before hashing", () => {
    expect(sha256Normalized("  Jane@Example.COM ")).toBe(sha("jane@example.com"));
  });
  it("returns undefined for empty input", () => {
    expect(sha256Normalized("   ")).toBeUndefined();
    expect(sha256Normalized(null)).toBeUndefined();
  });
});

describe("sendMetaEvent", () => {
  it("is a no-op without env (no fetch)", async () => {
    const fetchImpl = vi.fn();
    const result = await sendMetaEvent(
      { eventName: "Purchase", eventId: "purchase_1", user: { email: "a@b.co" } },
      { fetchImpl: fetchImpl as unknown as typeof fetch, env: {} as NodeJS.ProcessEnv },
    );
    expect(result).toEqual({ ok: false, skipped: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is a no-op when only one of the two server vars is set", async () => {
    const fetchImpl = vi.fn();
    await sendMetaEvent(
      { eventName: "Purchase", eventId: "purchase_1", user: {} },
      { fetchImpl: fetchImpl as unknown as typeof fetch, env: { META_PIXEL_ID: "1" } as unknown as NodeJS.ProcessEnv },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts to the Graph events endpoint with the token in the body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const result = await sendMetaEvent(
      { eventName: "CompleteRegistration", eventId: "signup_u1", user: { email: "a@b.co", externalId: "u1" } },
      { fetchImpl: fetchImpl as unknown as typeof fetch, env: { ...ENV, META_TEST_EVENT_CODE: "TEST42" } },
    );
    expect(result.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v21.0/123456/events");
    expect(String(url)).not.toContain("tok_test");
    const body = JSON.parse(init.body);
    expect(body.access_token).toBe("tok_test");
    expect(body.test_event_code).toBe("TEST42");
    expect(body.data[0].event_id).toBe("signup_u1");
  });

  it("never throws when fetch rejects", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      sendMetaEvent(
        { eventName: "Purchase", eventId: "p", user: {} },
        { fetchImpl: fetchImpl as unknown as typeof fetch, env: ENV },
      ),
    ).resolves.toEqual({ ok: false });
    warn.mockRestore();
  });

  it("aborts after the timeout", async () => {
    const fetchImpl = vi.fn((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await sendMetaEvent(
      { eventName: "Purchase", eventId: "p", user: {} },
      { fetchImpl: fetchImpl as unknown as typeof fetch, env: ENV, timeoutMs: 20 },
    );
    expect(result.ok).toBe(false);
    warn.mockRestore();
  });
});

describe("buildMetaEventPayload", () => {
  it("builds the documented event shape", () => {
    const payload = buildMetaEventPayload({
      eventName: "Purchase",
      eventId: "purchase_abc",
      eventTime: 1700000000,
      eventSourceUrl: "https://zaricoach.com/billing/success",
      user: {
        email: "Jane@Example.com",
        externalId: "acct_1",
        fbp: "fb.1.1700000000000.123",
        fbc: "fb.1.1700000000000.IwAR",
        ip: "203.0.113.7",
        userAgent: "Mozilla/5.0",
      },
      customData: { value: 29, currency: "USD" },
    });
    expect(payload).toEqual({
      data: [
        {
          event_name: "Purchase",
          event_time: 1700000000,
          event_id: "purchase_abc",
          action_source: "website",
          event_source_url: "https://zaricoach.com/billing/success",
          user_data: {
            em: [sha("jane@example.com")],
            external_id: [sha("acct_1")],
            fbp: "fb.1.1700000000000.123",
            fbc: "fb.1.1700000000000.IwAR",
            client_ip_address: "203.0.113.7",
            client_user_agent: "Mozilla/5.0",
          },
          custom_data: { value: 29, currency: "USD" },
        },
      ],
    });
  });

  it("drops empty and placeholder fields", () => {
    const payload = buildMetaEventPayload({ eventName: "X", eventId: "x", user: { ip: "0.0.0.0", email: "" } });
    expect(payload.data[0].user_data).toEqual({});
    expect(payload.data[0]).not.toHaveProperty("custom_data");
    expect(payload.data[0]).not.toHaveProperty("event_source_url");
  });
});

describe("request helpers", () => {
  it("reads fbp/fbc cookies, IP and UA", () => {
    const request = new Request("https://zaricoach.com/api/auth/signup", {
      headers: {
        cookie: "a=1; _fbp=fb.1.1.2; _fbc=fb.1.3.abc",
        "x-forwarded-for": "198.51.100.4, 10.0.0.1",
        "user-agent": "UA",
      },
    });
    expect(getMetaRequestContext(request)).toEqual({ fbp: "fb.1.1.2", fbc: "fb.1.3.abc", ip: "198.51.100.4", userAgent: "UA" });
    expect(readCookie(null, "_fbp")).toBeNull();
  });
});

describe("getMetaPurchaseValue", () => {
  it("prefers Stripe amount_total", () => {
    expect(getMetaPurchaseValue({ amountTotalCents: 2320, planId: "search" })).toBe(23.2);
  });
  it("falls back to list prices", () => {
    expect(getMetaPurchaseValue({ planId: "search", billing: "monthly" })).toBe(29);
    expect(getMetaPurchaseValue({ planId: "growth", billing: "monthly" })).toBe(99);
    expect(getMetaPurchaseValue({ planId: "executive", billing: "monthly" })).toBe(249);
    expect(getMetaPurchaseValue({ planId: "search", billing: "annual" })).toBe(276);
    expect(getMetaPurchaseValue({ planId: "growth", billing: "annual" })).toBe(948);
    expect(getMetaPurchaseValue({ planId: "executive", billing: "annual" })).toBe(2388);
    expect(getMetaPurchaseValue({ planId: "default" })).toBe(29);
  });
});
