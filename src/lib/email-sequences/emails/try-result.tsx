import * as React from "react";
import { Text, Section } from "@react-email/components";
import { Layout, CtaButton, Blockquote, Divider, Signature, Step, p, muted, colors, SITE_URL as APP } from "../base";
import type { TryResult, TryTool } from "@/lib/try-tools";

const TOOL_COPY: Record<TryTool, { preview: string; headline: string; next: string; cta: string }> = {
  "interview-score": {
    preview: "Your interview answer score and the two fixes to make before the real thing.",
    headline: "Your answer score, saved.",
    next: "A free account includes one full mock interview: a question-by-question breakdown of structure, specificity and impact.",
    cta: "Run my free mock interview →",
  },
  "resume-rewrite": {
    preview: "Your rewritten resume bullet, ready to paste.",
    headline: "Your stronger bullet, saved.",
    next: "A free account includes one full resume review: every section scored, with rewrites for the weak lines.",
    cta: "Review my whole resume free →",
  },
  "linkedin-headline": {
    preview: "Your new LinkedIn headline, ready to paste.",
    headline: "Your new headline, saved.",
    next: "A free account includes one full LinkedIn review: headline, About and experience, with rewrites.",
    cta: "Review my full profile free →",
  },
};

export function TryResultEmail({
  tool,
  result,
  unsubscribeUrl,
}: {
  tool: TryTool;
  result: TryResult;
  unsubscribeUrl: string;
}) {
  const copy = TOOL_COPY[tool];
  const signupUrl = `${APP}/signup?from=try-${tool}&utm_source=email&utm_medium=lifecycle&utm_campaign=try_result`;
  return (
    <Layout preview={copy.preview} headline={copy.headline} unsubscribeUrl={unsubscribeUrl}>
      {"score" in result ? (
        <>
          <Text style={p()}>
            You scored <strong style={{ color: colors.brand }}>{result.score} / 10</strong>. {result.summary}
          </Text>
          <Text style={p({ fontWeight: "600", marginBottom: "8px" })}>Two fixes before the real interview</Text>
          <Section style={{ margin: "8px 0 24px" }}>
            {result.fixes.map((fix, i) => (
              <Step key={fix.title} number={i + 1} title={fix.title}>
                {fix.detail}
              </Step>
            ))}
          </Section>
        </>
      ) : (
        <>
          <Text style={p()}>{tool === "resume-rewrite" ? "Here's your rewritten bullet:" : "Here's your new headline:"}</Text>
          <Blockquote>{"rewrite" in result ? result.rewrite : "headline" in result ? result.headline : ""}</Blockquote>
          <Text style={p()}>
            <strong>What changed:</strong> {result.why}
          </Text>
        </>
      )}
      <Divider />
      <Text style={p()}>{copy.next} No card needed.</Text>
      <CtaButton href={signupUrl}>{copy.cta}</CtaButton>
      <Text style={muted()}>
        You asked us to email this result from zaricoach.com. We'll also send a few short job-search tips over the next couple of weeks. One click below stops them.
      </Text>
      <Signature />
    </Layout>
  );
}
