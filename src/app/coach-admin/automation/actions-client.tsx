"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

const SEQUENCES = [
  "trial_onboarding", "trial_ending", "paid_welcome", "lead_nurture",
  "milestone_1", "milestone_5", "upsell_limit", "at_risk",
  "win_back_30", "win_back_60", "win_back_90", "nps_survey",
  "dunning", "non_starter", "feature_activation", "referral",
  "testimonial", "annual_upsell", "detractor_followup", "checkout_recovery",
] as const;

function btn(color: string) {
  return {
    fontSize: 11, fontWeight: 600, padding: "3px 9px", borderRadius: 6,
    border: `1px solid ${color}33`, background: `${color}14`, color,
    cursor: "pointer", transition: "opacity 0.12s",
  } as React.CSSProperties;
}

export function CancelEnrollmentButton({ enrollmentId, email, sequence }: { enrollmentId: string; email: string; sequence: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      disabled={pending}
      style={{ ...btn("#F43F5E"), opacity: pending ? 0.5 : 1 }}
      onClick={() => start(async () => {
        await fetch("/api/coach-admin/automation/sequences", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "cancel", email, sequence }),
        });
        router.refresh();
      })}
    >
      {pending ? "…" : "Cancel"}
    </button>
  );
}

export function UnsuppressButton({ email }: { email: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      disabled={pending}
      style={{ ...btn("#22C55E"), opacity: pending ? 0.5 : 1 }}
      onClick={() => start(async () => {
        await fetch("/api/coach-admin/automation/sequences", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unsuppress", email }),
        });
        router.refresh();
      })}
    >
      {pending ? "…" : "Unsuppress"}
    </button>
  );
}

export function EnrollForm() {
  const [email, setEmail] = useState("");
  const [sequence, setSequence] = useState(SEQUENCES[0]);
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "err">("idle");
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("loading");
    const res = await fetch("/api/coach-admin/automation/sequences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enroll", email: email.trim(), sequence }),
    });
    setStatus(res.ok ? "ok" : "err");
    if (res.ok) { setEmail(""); router.refresh(); }
    setTimeout(() => setStatus("idle"), 2500);
  }

  return (
    <form onSubmit={submit} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input
        value={email}
        onChange={e => setEmail(e.target.value)}
        placeholder="user@example.com"
        type="email"
        required
        style={{ fontSize: 12, padding: "5px 9px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", minWidth: 200 }}
      />
      <select
        value={sequence}
        onChange={e => setSequence(e.target.value as typeof sequence)}
        style={{ fontSize: 12, padding: "5px 9px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none" }}
      >
        {SEQUENCES.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
      <button
        type="submit"
        disabled={status === "loading"}
        style={{ ...btn("#3B82F6"), padding: "5px 12px", opacity: status === "loading" ? 0.5 : 1 }}
      >
        {status === "loading" ? "…" : status === "ok" ? "Enrolled ✓" : status === "err" ? "Error" : "Enroll"}
      </button>
    </form>
  );
}

export function TriggerQueueButton({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "err">("idle");
  const [result, setResult] = useState<{ sent?: number; errors?: number } | null>(null);
  const router = useRouter();

  if (!isAdmin) return null;

  async function trigger() {
    setStatus("loading");
    setResult(null);
    const res = await fetch("/api/coach-admin/automation/trigger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cron: "sequence_queue" }),
    });
    if (res.ok) {
      const data = await res.json();
      setResult(data);
      setStatus("ok");
      router.refresh();
    } else {
      setStatus("err");
    }
    setTimeout(() => setStatus("idle"), 4000);
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <button
        disabled={status === "loading"}
        onClick={trigger}
        style={{ ...btn("#8B5CF6"), padding: "5px 12px", opacity: status === "loading" ? 0.5 : 1 }}
      >
        {status === "loading" ? "Running…" : status === "ok" ? `Done · ${result?.sent ?? 0} sent` : status === "err" ? "Error" : "Run queue now"}
      </button>
    </div>
  );
}

type BackfillResult = {
  total?: number;
  enrolled?: number;
  skipped?: number;
  suppressed?: number;
  emailsSent?: number;
  errors?: number;
};

export function BackfillButton({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState<"idle" | "confirm" | "loading" | "ok" | "err">("idle");
  const [result, setResult] = useState<BackfillResult | null>(null);
  const router = useRouter();

  if (!isAdmin) return null;

  async function run() {
    setStatus("loading");
    setResult(null);
    const res = await fetch("/api/coach-admin/automation/backfill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (res.ok) {
      const data: BackfillResult = await res.json();
      setResult(data);
      setStatus("ok");
      router.refresh();
    } else {
      setStatus("err");
    }
  }

  if (status === "confirm") {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 11, color: "var(--ca-text2)" }}>Send welcome emails to all un-enrolled users?</span>
        <button onClick={run} style={{ ...btn("#F43F5E"), padding: "4px 10px" }}>Yes, send</button>
        <button onClick={() => setStatus("idle")} style={{ ...btn("#6B7280"), padding: "4px 10px" }}>Cancel</button>
      </div>
    );
  }

  if (status === "ok" && result) {
    return (
      <div style={{ fontSize: 11, color: "#22C55E", fontWeight: 600 }}>
        Backfill done · {result.enrolled} enrolled · {result.emailsSent} sent · {result.skipped} skipped
      </div>
    );
  }

  return (
    <button
      disabled={status === "loading"}
      onClick={() => setStatus("confirm")}
      style={{ ...btn("#F59E0B"), padding: "5px 12px", opacity: status === "loading" ? 0.5 : 1 }}
    >
      {status === "loading" ? "Backfilling…" : status === "err" ? "Error — retry?" : "Backfill all users"}
    </button>
  );
}

type BroadcastResult = { sent?: number; skipped?: number; errors?: number; total?: number };

export function BroadcastForm({ isAdmin }: { isAdmin: boolean }) {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [testEmail, setTestEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "confirm" | "sending" | "ok" | "err">("idle");
  const [result, setResult] = useState<BroadcastResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  if (!isAdmin) return null;

  async function send(testOnly: boolean) {
    setStatus("sending");
    setResult(null);
    setErrorMsg("");
    const res = await fetch("/api/coach-admin/automation/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: subject.trim(), message: message.trim(), testOnly, testEmail: testEmail.trim() || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setResult(data as BroadcastResult);
      setStatus("ok");
    } else {
      setErrorMsg((data as any)?.error || `Error ${res.status}`);
      setStatus("err");
    }
  }

  if (status === "ok" && result) {
    return (
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: "#22C55E", marginBottom: 6 }}>
          Sent! {result.sent} delivered · {result.skipped} suppressed · {result.errors} errors
        </div>
        <button onClick={() => { setStatus("idle"); setSubject(""); setMessage(""); setTestEmail(""); setResult(null); }} style={{ ...btn("#6B7280"), padding: "4px 10px" }}>
          Send another
        </button>
      </div>
    );
  }

  const canSend = subject.trim() && message.trim() && status !== "sending";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <input
        value={subject}
        onChange={e => setSubject(e.target.value)}
        placeholder="Subject line"
        style={{ fontSize: 12, padding: "7px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", width: "100%", boxSizing: "border-box" as const }}
      />
      <textarea
        value={message}
        onChange={e => setMessage(e.target.value)}
        placeholder="Email body (plain text, line breaks become paragraphs)"
        rows={5}
        style={{ fontSize: 12, padding: "7px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", width: "100%", boxSizing: "border-box" as const, resize: "vertical", fontFamily: "inherit" }}
      />
      <input
        value={testEmail}
        onChange={e => setTestEmail(e.target.value)}
        placeholder="Test recipient email (optional)"
        style={{ fontSize: 12, padding: "7px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", width: "100%", boxSizing: "border-box" as const }}
      />
      {status === "confirm" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontSize: 11.5, color: "#F59E0B", fontWeight: 600 }}>
            This will email ALL contacts. Are you sure?
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={() => send(false)} style={{ ...btn("#F43F5E"), padding: "5px 12px" }}>
              Yes, send to everyone
            </button>
            <button onClick={() => setStatus("idle")} style={{ ...btn("#6B7280"), padding: "5px 10px" }}>Cancel</button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 6 }}>
          <button
            disabled={!canSend}
            onClick={() => send(true)}
            style={{ ...btn("#6B7280"), padding: "5px 12px", opacity: !canSend ? 0.4 : 1 }}
          >
            {status === "sending" ? "Sending…" : "Send test"}
          </button>
          <button
            disabled={!canSend}
            onClick={() => setStatus("confirm")}
            style={{ ...btn("#3B82F6"), padding: "5px 12px", opacity: !canSend ? 0.4 : 1 }}
          >
            Send to all
          </button>
        </div>
      )}
      {status === "err" && <div style={{ fontSize: 11, color: "#F43F5E" }}>{errorMsg || "Send failed"}</div>}
    </div>
  );
}

export function CleanupOrphansButton({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "err">("idle");
  const [result, setResult] = useState<{ orphans: number; enrollmentsCanceled: number; suppressionsRemoved: number; zohoDeleted: number } | null>(null);
  const router = useRouter();

  if (!isAdmin) return null;

  async function run() {
    setStatus("loading");
    setResult(null);
    const res = await fetch("/api/coach-admin/automation/cleanup-orphans", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setResult(data);
      setStatus("ok");
      router.refresh();
    } else {
      setStatus("err");
      setTimeout(() => setStatus("idle"), 3000);
    }
  }

  if (status === "ok" && result) {
    return (
      <div style={{ fontSize: 11, color: result.orphans > 0 ? "#22C55E" : "var(--ca-text3)", fontWeight: 600 }}>
        {result.orphans === 0
          ? "No orphans found — all clean."
          : `${result.orphans} orphans · ${result.enrollmentsCanceled} enrollments canceled · ${result.suppressionsRemoved} suppressions removed · ${result.zohoDeleted} Zoho contacts deleted`}
      </div>
    );
  }

  return (
    <button
      disabled={status === "loading"}
      onClick={run}
      style={{ ...btn("#F43F5E"), padding: "5px 12px", opacity: status === "loading" ? 0.5 : 1 }}
    >
      {status === "loading" ? "Cleaning…" : status === "err" ? "Error — retry?" : "Clean up deleted accounts"}
    </button>
  );
}

export function ResendWelcomeForm({ isAdmin }: { isAdmin: boolean }) {
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "err">("idle");
  const [errMsg, setErrMsg] = useState("");

  if (!isAdmin) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("loading");
    setErrMsg("");
    const res = await fetch("/api/coach-admin/automation/resend-welcome", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.trim(), firstName: firstName.trim(), lastName: lastName.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatus("ok");
      setTimeout(() => { setStatus("idle"); setEmail(""); setFirstName(""); setLastName(""); }, 3000);
    } else {
      setErrMsg((data as any)?.error || `Error ${res.status}`);
      setStatus("err");
      setTimeout(() => setStatus("idle"), 3000);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      <div style={{ fontSize: 11, color: "var(--ca-text3)", lineHeight: 1.5 }}>
        Force-sends the welcome email to an existing user, bypassing the enrollment guard.
      </div>
      <input
        value={email}
        onChange={e => setEmail(e.target.value)}
        placeholder="user@example.com"
        type="email"
        required
        style={{ fontSize: 12, padding: "6px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none" }}
      />
      <div style={{ display: "flex", gap: 6 }}>
        <input
          value={firstName}
          onChange={e => setFirstName(e.target.value)}
          placeholder="First name (optional)"
          style={{ fontSize: 12, padding: "6px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", flex: 1 }}
        />
        <input
          value={lastName}
          onChange={e => setLastName(e.target.value)}
          placeholder="Last name (optional)"
          style={{ fontSize: 12, padding: "6px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", flex: 1 }}
        />
      </div>
      <button
        type="submit"
        disabled={status === "loading" || !email.trim()}
        style={{ ...btn("#F59E0B"), padding: "5px 12px", opacity: status === "loading" || !email.trim() ? 0.4 : 1, alignSelf: "flex-start" }}
      >
        {status === "loading" ? "Sending…" : status === "ok" ? "Sent ✓" : status === "err" ? "Error" : "Resend welcome email"}
      </button>
      {status === "err" && <div style={{ fontSize: 11, color: "#F43F5E" }}>{errMsg}</div>}
    </form>
  );
}

export function SendTestButton() {
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "ok" | "err">("idle");
  const [result, setResult] = useState<{ ok: boolean; error?: string; from?: string } | null>(null);

  async function send() {
    if (!to.trim()) return;
    setStatus("sending");
    setResult(null);
    const res = await fetch("/api/coach-admin/automation/send-test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: to.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setResult(data);
    setStatus(data.ok ? "ok" : "err");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: "var(--ca-text2)", marginBottom: 2 }}>
        Send a test email to verify Resend is working
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          value={to}
          onChange={e => setTo(e.target.value)}
          placeholder="your@email.com"
          style={{ fontSize: 12, padding: "6px 10px", borderRadius: 7, border: "1px solid var(--ca-bd)", background: "var(--ca-raise)", color: "var(--ca-text)", outline: "none", flex: 1 }}
        />
        <button
          onClick={send}
          disabled={!to.trim() || status === "sending"}
          style={{ ...btn("#3B82F6"), padding: "5px 14px", opacity: !to.trim() ? 0.4 : 1 }}
        >
          {status === "sending" ? "Sending…" : "Send test"}
        </button>
      </div>
      {status === "ok" && result && (
        <div style={{ fontSize: 11, color: "#22C55E", lineHeight: 1.5 }}>
          Delivered. From: {result.from}
          <button onClick={() => { setStatus("idle"); setTo(""); setResult(null); }} style={{ marginLeft: 8, ...btn("#6B7280"), padding: "2px 7px" }}>Reset</button>
        </div>
      )}
      {status === "err" && result && (
        <div style={{ fontSize: 11, color: "#F43F5E", lineHeight: 1.5, wordBreak: "break-word" as const }}>
          {result.error || "Send failed"}{result.from ? ` (from: ${result.from})` : ""}
        </div>
      )}
    </div>
  );
}
