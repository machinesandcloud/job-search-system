"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ZariLogo } from "@/components/zari-logo";
import { trackMeta } from "@/lib/meta-pixel-client";
import { track } from "@/lib/track-client";
import { charsBucket, scoreBucket } from "@/lib/visitor-analytics";
import { PRICING_PLANS } from "@/lib/pricing-catalog";
import {
  INTERVIEW_QUESTIONS,
  TRY_LIMITS,
  type HeadlineResult,
  type InterviewResult,
  type ResumeResult,
  type TryTool,
} from "@/lib/try-tools";

type Copy = {
  eyebrow: string;
  title: string;
  accent: string;
  subtitle: string;
  button: string;
  unlockTitle: string;
  unlockBody: string;
};

const COPY: Record<TryTool, Copy> = {
  "interview-score": {
    eyebrow: "Free answer score · No card",
    title: "Practice one answer.",
    accent: "Get a score and two fixes.",
    subtitle: "Pick a question, write your answer the way you'd say it out loud, and Zari scores it out of 10 with two specific changes to make before the real thing.",
    button: "Score my answer",
    unlockTitle: "Want the full breakdown?",
    unlockBody: "Create a free account and your first full mock interview is included: a question-by-question breakdown of structure, specificity and impact. No card needed.",
  },
  "resume-rewrite": {
    eyebrow: "Free bullet rewrite · No card",
    title: "Paste one resume bullet.",
    accent: "Get a stronger version.",
    subtitle: "Zari rewrites it with a sharper verb, clearer scope and a visible result, using only the facts and numbers you gave it. Nothing invented, so every line holds up when an interviewer asks about it.",
    button: "Rewrite my bullet",
    unlockTitle: "Want the whole resume done?",
    unlockBody: "Create a free account and your first full resume review is included: every section scored, with rewrites for the weak lines. No card needed.",
  },
  "linkedin-headline": {
    eyebrow: "Free headline rewrite · No card",
    title: "Paste your LinkedIn headline.",
    accent: "Get one recruiters understand.",
    subtitle: "Add your About section if you like. Zari rewrites your headline around the role you want to be found for, using only what's already true in your profile.",
    button: "Rewrite my headline",
    unlockTitle: "Want the full profile pass?",
    unlockBody: "Create a free account and your first full LinkedIn review is included: headline, About and experience, with rewrites. No card needed.",
  },
};

const SAMPLE_PLACEHOLDER: Record<TryTool, string> = {
  "interview-score": "I'm a product manager with five years in B2B software. Most recently I led...",
  "resume-rewrite": "Responsible for managing the company's social media accounts and growing followers",
  "linkedin-headline": "Marketing professional | Passionate about growth",
};

const PLANS = PRICING_PLANS.filter((plan) => plan.id === "search" || plan.id === "growth");

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
      <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-track="try-copy-result"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        });
      }}
      className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-[12px] font-semibold text-[var(--ink-2)] transition hover:border-[var(--brand)] hover:text-[var(--brand)]"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function ScoreRing({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(10, score)) / 10;
  const color = score >= 8 ? "#16A34A" : score >= 6 ? "#4361EE" : score >= 4 ? "#D97706" : "#DC2626";
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-[84px] w-[84px] shrink-0">
      <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
        <circle cx="40" cy="40" r={r} stroke="#E4E8F5" strokeWidth="8" fill="none" />
        <circle cx="40" cy="40" r={r} stroke={color} strokeWidth="8" fill="none" strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[26px] font-extrabold leading-none tracking-[-0.04em] text-[var(--ink)]">{score}</span>
        <span className="text-[11px] font-semibold text-[var(--muted)]">/ 10</span>
      </div>
    </div>
  );
}

export function TryLander({ tool }: { tool: TryTool }) {
  const copy = COPY[tool];
  const slug = `try-${tool}`;
  const signupHref = `/signup?from=${slug}`;

  const [question, setQuestion] = useState<string>(INTERVIEW_QUESTIONS[0]);
  const [answer, setAnswer] = useState("");
  const [bullet, setBullet] = useState("");
  const [headline, setHeadline] = useState("");
  const [about, setAbout] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InterviewResult | ResumeResult | HeadlineResult | null>(null);
  const [resultToken, setResultToken] = useState<string | null>(null);

  useEffect(() => {
    trackMeta("ViewContent", { content_name: slug, content_category: "try" });
  }, [slug]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    setResultToken(null);
    const payload =
      tool === "interview-score" ? { tool, question, answer }
      : tool === "resume-rewrite" ? { tool, bullet }
      : { tool, headline, about };
    // Funnel analytics: lengths as buckets only, never the text itself.
    const mainLength = tool === "interview-score" ? answer.length : tool === "resume-rewrite" ? bullet.length : headline.length;
    track("try_submit", { k: tool, v: charsBucket(mainLength), ...(tool === "linkedin-headline" ? { about: charsBucket(about.length) } : {}) });
    try {
      const res = await fetch("/api/try", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.result) {
        const kind = res.status === 429 ? "rate_limit" : data.fallback ? "fallback" : res.status === 400 ? "validation" : "server";
        track("try_error", { k: kind, tool, status: res.status });
        setError(data.error || "Something went wrong. Please try again.");
        return;
      }
      track("try_result", { k: tool, v: tool === "interview-score" ? scoreBucket(data.result?.score) ?? "ok" : "ok" });
      setResult(data.result);
      setResultToken(typeof data.resultToken === "string" ? data.resultToken : null);
      requestAnimationFrame(() => document.getElementById("try-result")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch {
      track("try_error", { k: "network", tool });
      setError("We couldn't reach Zari. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  const fieldClass =
    "w-full rounded-xl border-[1.5px] border-[var(--border)] bg-white px-4 py-3 text-[15px] leading-6 text-[var(--ink)] outline-none transition placeholder:text-slate-400 focus:border-[var(--brand)]";
  const labelClass = "mb-1.5 block text-[13px] font-semibold text-[var(--ink-2)]";

  return (
    <div className="flex min-h-screen flex-col bg-white text-[var(--ink)]">
      {/* Minimal header: ad landers keep the visitor on the task */}
      <header className="absolute inset-x-0 top-0 z-20">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 md:px-6 md:py-5">
          <Link href="/" data-track="try-header-logo" className="flex items-center gap-2 no-underline">
            <ZariLogo size={28} />
            <span className="text-[19px] font-extrabold tracking-[-0.04em]" style={{ color: "#fff" }}>Zari</span>
          </Link>
          <Link href="/login" data-track="try-header-signin" className="text-[13.5px] font-semibold transition hover:opacity-100" style={{ color: "rgba(255,255,255,0.75)" }}>
            Sign in
          </Link>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero + tool */}
        <section data-track-section="hero" className="relative overflow-hidden bg-[var(--dark)] pb-14 pt-24 text-white md:pb-24 md:pt-32">
          <div className="pointer-events-none absolute inset-0 grid-pattern opacity-40" />
          <div className="relative mx-auto grid max-w-6xl gap-10 px-5 md:grid-cols-[1fr_1.05fr] md:items-start md:px-6">
            <div className="md:pt-6" data-track-section="hero-copy">
              <div className="mb-5 inline-flex items-center rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/60">
                {copy.eyebrow}
              </div>
              <h1 className="text-[2.2rem] font-extrabold leading-[1.08] tracking-[-0.035em] md:text-[3.2rem]">
                {copy.title}
                <br />
                <span className="gradient-text-animated">{copy.accent}</span>
              </h1>
              <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-white/65 md:text-[17px]">{copy.subtitle}</p>
              <ul className="mt-6 hidden space-y-2.5 text-[14px] text-white/60 md:block">
                <li className="flex items-center gap-2.5"><Check dark /> Result in under a minute</li>
                <li className="flex items-center gap-2.5"><Check dark /> No account or card to try it</li>
                <li className="flex items-center gap-2.5"><Check dark /> We use what you paste only to generate your result</li>
              </ul>
            </div>

            {/* Tool card */}
            <div data-track-section="tool" className="rounded-[22px] border border-white/10 bg-white p-5 text-[var(--ink)] shadow-[0_30px_80px_rgba(0,0,0,0.35)] md:p-7">
              <form onSubmit={submit} className="space-y-4" data-track-form="try">
                {tool === "interview-score" && (
                  <>
                    <div>
                      <label htmlFor="try-question" className={labelClass}>Question</label>
                      <div className="relative">
                        <select
                          id="try-question"
                          data-track-field="question"
                          value={question}
                          onChange={(e) => {
                            setQuestion(e.target.value);
                            track("try_question", { k: String(INTERVIEW_QUESTIONS.indexOf(e.target.value as (typeof INTERVIEW_QUESTIONS)[number])) });
                          }}
                          className={`${fieldClass} appearance-none pr-10`}
                        >
                          {INTERVIEW_QUESTIONS.map((q) => (
                            <option key={q} value={q}>{q}</option>
                          ))}
                        </select>
                        <svg className="pointer-events-none absolute right-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="try-answer" className={labelClass}>Your answer</label>
                      <textarea
                        id="try-answer"
                        data-track-field="answer"
                        value={answer}
                        onChange={(e) => setAnswer(e.target.value)}
                        maxLength={TRY_LIMITS.answer}
                        rows={7}
                        placeholder={SAMPLE_PLACEHOLDER[tool]}
                        className={`${fieldClass} resize-y`}
                      />
                      <p className="mt-1 text-right text-[11.5px] text-[var(--muted)]">{answer.length} / {TRY_LIMITS.answer}</p>
                    </div>
                  </>
                )}

                {tool === "resume-rewrite" && (
                  <div>
                    <label htmlFor="try-bullet" className={labelClass}>One resume bullet</label>
                    <textarea
                      id="try-bullet"
                      data-track-field="bullet"
                      value={bullet}
                      onChange={(e) => setBullet(e.target.value)}
                      maxLength={TRY_LIMITS.bullet}
                      rows={4}
                      placeholder={SAMPLE_PLACEHOLDER[tool]}
                      className={`${fieldClass} resize-y`}
                    />
                    <p className="mt-1 text-right text-[11.5px] text-[var(--muted)]">{bullet.length} / {TRY_LIMITS.bullet}</p>
                  </div>
                )}

                {tool === "linkedin-headline" && (
                  <>
                    <div>
                      <label htmlFor="try-headline" className={labelClass}>Current headline</label>
                      <input
                        id="try-headline"
                        data-track-field="headline"
                        value={headline}
                        onChange={(e) => setHeadline(e.target.value)}
                        maxLength={TRY_LIMITS.headline}
                        placeholder={SAMPLE_PLACEHOLDER[tool]}
                        className={fieldClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="try-about" className={labelClass}>
                        About section <span className="font-normal text-[var(--muted)]">(optional, helps a lot)</span>
                      </label>
                      <textarea
                        id="try-about"
                        data-track-field="about"
                        value={about}
                        onChange={(e) => setAbout(e.target.value)}
                        maxLength={TRY_LIMITS.about}
                        rows={5}
                        placeholder="Paste your About section"
                        className={`${fieldClass} resize-y`}
                      />
                    </div>
                  </>
                )}

                {error && (
                  <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13.5px] leading-6 text-amber-900">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  data-track="try-submit"
                  disabled={loading}
                  className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#4361EE] text-[15px] font-bold text-white shadow-[0_8px_30px_rgba(67,97,238,0.35)] transition hover:bg-[#3451D1] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {loading ? (<><Spinner /> Working on it…</>) : copy.button}
                </button>
                <p className="text-center text-[12px] text-[var(--muted)]">
                  Free, no card. We use what you paste only to generate your result.
                </p>
              </form>

              {result && (
                <div id="try-result" data-track-section="result" className="mt-6 scroll-mt-6 border-t border-[var(--border)] pt-6">
                  <ResultView tool={tool} result={result} />
                  <div className="mt-6 rounded-2xl bg-[var(--bg-alt)] p-5" data-track-section="unlock">
                    <p className="text-[15px] font-bold text-[var(--ink)]">{copy.unlockTitle}</p>
                    <p className="mt-1.5 text-[13.5px] leading-6 text-[var(--ink-2)]">{copy.unlockBody}</p>
                    <Link
                      href={signupHref}
                      data-track="try-signup-result"
                      className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-[#4361EE] text-[14.5px] font-bold text-white transition hover:bg-[#3451D1]"
                      style={{ color: "#fff" }}
                    >
                      Create my free account →
                    </Link>
                    {resultToken && <EmailResultForm tool={tool} resultToken={resultToken} />}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section data-track-section="pricing" className="bg-[var(--bg-alt)] py-14 md:py-20">
          <div className="mx-auto max-w-4xl px-5 md:px-6">
            <div className="mb-3 text-center text-[12px] font-bold uppercase tracking-[0.15em] text-[#4361EE]">Pricing, up front</div>
            <h2 className="text-center text-[1.75rem] font-extrabold tracking-[-0.03em] md:text-[2.2rem]">Start free. Upgrade only if it helps.</h2>
            <p className="mx-auto mt-3 max-w-xl text-center text-[14.5px] leading-6 text-[var(--muted)]">
              A free account includes one resume review, one LinkedIn review and one mock interview. Paid plans are for ongoing practice and deeper work.
            </p>

            <div className="mt-9 grid gap-4 md:grid-cols-2">
              {PLANS.map((plan) => (
                <div
                  key={plan.id}
                  data-track-section={`plan-${plan.id}`}
                  className={`rounded-2xl border bg-white p-6 ${plan.featured ? "border-[#4361EE] shadow-[0_12px_40px_rgba(67,97,238,0.14)]" : "border-[var(--border)]"}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[18px] font-extrabold">{plan.name}</h3>
                    <span className="rounded-full bg-[var(--brand-light)] px-2.5 py-1 text-[11px] font-bold text-[#4361EE]">{plan.tag}</span>
                  </div>
                  <div className="mt-3 flex items-end gap-1.5">
                    <span className="text-[2.4rem] font-extrabold leading-none tracking-[-0.05em]">{plan.price}</span>
                    <span className="mb-1 text-[14px] font-medium text-[var(--muted)]">{plan.period}</span>
                  </div>
                  <p className="mt-1 text-[13px] text-[var(--muted)]">Billed monthly. {plan.tokenLine}.</p>
                  <p className="mt-3 text-[14px] leading-6 text-[var(--ink-2)]">{plan.summary}</p>
                  <ul className="mt-4 space-y-2">
                    {plan.features.slice(0, 5).map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5 text-[13.5px] text-[var(--ink-2)]">
                        <Check /> {feature}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <ul className="mx-auto mt-8 grid max-w-2xl gap-3 sm:grid-cols-3">
              {["Monthly means monthly", "Cancel anytime from Billing", "No card for the free account"].map((item) => (
                <li key={item} className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-white px-3 py-3 text-[13px] font-semibold text-[var(--ink-2)]">
                  <Check /> {item}
                </li>
              ))}
            </ul>

            <div className="mt-9 text-center">
              <Link
                href={signupHref}
                data-track="try-signup-pricing"
                className="inline-flex h-12 items-center justify-center rounded-xl bg-[#4361EE] px-8 text-[14.5px] font-bold text-white transition hover:bg-[#3451D1]"
                style={{ color: "#fff" }}
              >
                Create my free account →
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer data-track-section="footer" className="border-t border-[var(--border)] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-6 text-[12.5px] text-[var(--muted)] sm:flex-row md:px-6">
          <p>We use what you paste only to generate your result.</p>
          <div className="flex gap-5">
            <Link href="/privacy" data-track="try-footer-privacy" className="hover:text-[var(--ink)]">Privacy</Link>
            <Link href="/terms" data-track="try-footer-terms" className="hover:text-[var(--ink)]">Terms</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function EmailResultForm({ tool, resultToken }: { tool: TryTool; resultToken: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!email.includes("@")) {
      track("field_error", { k: "try-email.email", v: "invalid" });
      setError("Enter a valid email address.");
      return;
    }
    track("lead_submit", { k: tool });
    setState("sending");
    setError(null);
    try {
      const res = await fetch("/api/try/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, resultToken, consent: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        track("lead_error", { k: res.status === 429 ? "rate_limit" : res.status === 400 ? "validation" : "server", tool, status: res.status });
        setError(data.error || "We couldn't send that. Please try again.");
        setState("idle");
        return;
      }
      track("lead_success", { k: tool });
      trackMeta("Lead", { content_name: `try-${tool}`, content_category: "try_result_email" });
      setState("sent");
    } catch {
      track("lead_error", { k: "network", tool });
      setError("We couldn't reach Zari. Check your connection and try again.");
      setState("idle");
    }
  }

  if (state === "sent") {
    return (
      <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13.5px] leading-6 text-emerald-900">
        Sent. Check your inbox for your result (and your spam folder, just in case).
      </p>
    );
  }

  return (
    <form onSubmit={send} className="mt-4 border-t border-[var(--border)] pt-4" noValidate data-track-form="try-email" data-track-section="email-result">
      <label htmlFor={`try-email-${tool}`} className="block text-[13.5px] font-bold text-[var(--ink)]">
        Not ready for an account? Email me my full result
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          id={`try-email-${tool}`}
          data-track-field="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          style={{ height: 48 }}
          className="min-w-0 flex-1 rounded-xl border-[1.5px] border-[var(--border)] bg-white px-4 py-3 text-[15px] text-[var(--ink)] outline-none transition placeholder:text-slate-400 focus:border-[var(--brand)]"
        />
        <button
          type="submit"
          data-track="try-email-submit"
          disabled={state === "sending"}
          className="h-12 shrink-0 rounded-xl border-[1.5px] border-[#4361EE] bg-white px-5 text-[14px] font-bold text-[#4361EE] transition hover:bg-[var(--brand-light)] disabled:cursor-not-allowed disabled:opacity-70"
        >
          {state === "sending" ? "Sending…" : "Email it to me"}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-amber-800">{error}</p>}
      <p className="mt-2 text-[12px] leading-5 text-[var(--muted)]">
        We&apos;ll email you this result plus a few short job-search tips from Zari. Unsubscribe in one click, anytime.{" "}
        <Link href="/privacy" data-track="try-email-privacy" className="underline hover:text-[var(--ink)]">Privacy</Link>
      </p>
    </form>
  );
}

function Check({ dark = false }: { dark?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="mt-[3px] h-[14px] w-[14px] shrink-0" aria-hidden>
      <circle cx="8" cy="8" r="7" fill={dark ? "#06B6D4" : "#4361EE"} fillOpacity={dark ? 0.25 : 0.14} />
      <path d="M5 8l2 2 4-4" stroke={dark ? "#67E8F9" : "#4361EE"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ResultView({ tool, result }: { tool: TryTool; result: InterviewResult | ResumeResult | HeadlineResult }) {
  if (tool === "interview-score" && "score" in result) {
    return (
      <div>
        <div className="flex items-center gap-4">
          <ScoreRing score={result.score} />
          <div>
            <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#4361EE]">Your score</p>
            <p className="mt-1 text-[14.5px] leading-6 text-[var(--ink-2)]">{result.summary}</p>
          </div>
        </div>
        <p className="mt-5 text-[13px] font-bold text-[var(--ink)]">Two fixes before the real interview</p>
        <ol className="mt-2.5 space-y-3">
          {result.fixes.map((fix, i) => (
            <li key={fix.title} className="flex gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#4361EE] text-[12px] font-black text-white">{i + 1}</span>
              <div>
                <p className="text-[14px] font-bold text-[var(--ink)]">{fix.title}</p>
                <p className="mt-1 text-[13.5px] leading-6 text-[var(--ink-2)]">{fix.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  const text = "rewrite" in result ? result.rewrite : "headline" in result ? result.headline : "";
  const label = tool === "resume-rewrite" ? "Stronger bullet" : "New headline";
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#4361EE]">{label}</p>
        <CopyButton text={text} />
      </div>
      <p className="mt-2.5 rounded-xl border border-[#C7D2FE] bg-[var(--brand-light)] p-4 text-[15.5px] font-semibold leading-7 text-[var(--ink)]">{text}</p>
      <p className="mt-3 text-[13.5px] leading-6 text-[var(--ink-2)]">
        <span className="font-bold text-[var(--ink)]">What changed: </span>
        {"why" in result ? result.why : ""}
      </p>
    </div>
  );
}
