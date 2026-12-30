import { Reveal } from "@/components/reveal";

const COLUMNS = [
  {
    tag: "Every plan",
    title: "AI practice, any hour",
    body: "Instant feedback on resumes, LinkedIn and interview answers whenever you want to practice. No waiting, no scheduling.",
    accent: "#4361EE",
  },
  {
    tag: "Growth",
    title: "Coach messages",
    body: "Message your Zari coach in the app. Replies within 1 business day (Mon–Fri, US Central), plus up to 4 reviews a month of a resume, LinkedIn section or mock-interview answer.",
    accent: "#0891B2",
  },
  {
    tag: "Executive",
    title: "A 1:1 session every month",
    body: "One 30-minute video session with your coach each month, included. Priority replies: same business day when you write before 2pm CT.",
    accent: "#D97706",
  },
];

/** /pricing: how AI practice and the human coach fit together. Factual inclusions only. */
export function PricingHumanCoachSection() {
  return (
    <section className="px-4 pb-20 sm:px-6 md:px-8" aria-labelledby="ai-plus-coach-title">
      <div className="mx-auto max-w-[1220px] rounded-[28px] border border-[var(--border)] bg-[var(--bg-alt)] px-5 py-10 sm:px-8 md:px-12 md:py-14">
        <Reveal>
          <p className="text-center text-[12px] font-bold uppercase tracking-[0.16em] text-[#4361EE]">AI + a real coach</p>
          <h2 id="ai-plus-coach-title" className="mx-auto mt-3 max-w-2xl text-center text-[1.75rem] font-extrabold leading-tight tracking-[-0.03em] text-[var(--ink)] md:text-[2.3rem]">
            AI practice every day, a real coach when it matters.
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-center text-[15px] leading-7 text-[var(--muted)]">
            Practice with Zari&apos;s AI as often as you like. When the stakes go up, a person on the Zari coaching team reads your work and answers you.
          </p>
        </Reveal>
        <div className="mt-9 grid gap-4 md:grid-cols-3">
          {COLUMNS.map((c) => (
            <Reveal key={c.title}>
              <div className="h-full rounded-2xl border border-[var(--border)] bg-white p-6">
                <span className="inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: `${c.accent}14`, color: c.accent }}>{c.tag}</span>
                <h3 className="mt-3 text-[18px] font-extrabold tracking-[-0.02em] text-[var(--ink)]">{c.title}</h3>
                <p className="mt-2 text-[14px] leading-6 text-[var(--ink-2)]">{c.body}</p>
              </div>
            </Reveal>
          ))}
        </div>
        <Reveal>
          <div className="mx-auto mt-6 max-w-3xl rounded-2xl border border-[var(--border)] bg-white px-5 py-4 text-center text-[14px] leading-6 text-[var(--ink-2)]">
            <strong className="text-[var(--ink)]">1:1 sessions on any plan.</strong> Book a 45-minute video session for $149, or $119 on Growth and $99 on Executive. Cancel or reschedule up to 24 hours ahead for a full refund.
          </div>
          <p className="mt-5 text-center text-[13px] text-[#7A849C]">Monthly means monthly. Cancel anytime from Billing.</p>
        </Reveal>
      </div>
    </section>
  );
}
