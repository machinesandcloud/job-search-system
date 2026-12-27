// Email-only lead capture from the /try landers: emails the visitor their result
// right away and starts lead_nurture (unless they already have an account).

import { render } from "@react-email/render";
import * as React from "react";
import { prisma, isDatabaseReady } from "@/lib/db";
import { sendEmail } from "@/lib/resend";
import { enroll } from "@/lib/email-sequences";
import { TryResultEmail } from "@/lib/email-sequences/emails/try-result";
import type { TryResult, TryTool } from "@/lib/try-tools";

const APP_URL =
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_BASE_URL ?? "").replace(/\/$/, "") ||
  "https://app.zaricoach.com";

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,190}\.[a-z]{2,24}$/i;

/** Normalized email or null. Deliberately strict: this address receives mail on a stranger's request. */
export function normalizeLeadEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email) || email.includes("..")) return null;
  return email;
}

export const TRY_RESULT_SUBJECT: Record<TryTool, string> = {
  "interview-score": "Your interview answer score from Zari",
  "resume-rewrite": "Your rewritten resume bullet from Zari",
  "linkedin-headline": "Your new LinkedIn headline from Zari",
};

export type LeadOutcome = { sent: boolean; nurture: boolean; reason?: "suppressed" | "no_db" | "send_failed" };

export async function captureTryLead(input: {
  email: string;
  tool: TryTool;
  result: TryResult;
  source: string;
  attribution?: unknown;
}): Promise<LeadOutcome> {
  if (!isDatabaseReady()) return { sent: false, nurture: false, reason: "no_db" };

  const [suppressed, existingUser] = await Promise.all([
    prisma.emailSuppression.findUnique({ where: { email: input.email } }),
    prisma.user.findUnique({ where: { email: input.email }, select: { id: true } }),
  ]);

  await prisma.appEvent.create({
    data: {
      eventName: "lead_captured",
      userId: existingUser?.id ?? null,
      metadataJson: {
        email: input.email,
        form: "try_result",
        tool: input.tool,
        from: `try-${input.tool}`,
        source: input.source,
        existingUser: Boolean(existingUser),
        suppressed: Boolean(suppressed),
        ...(input.attribution ? { attribution: input.attribution as object } : {}),
      },
    },
  }).catch(() => null);

  // Unsubscribed, bounced or complained: no mail of any kind.
  if (suppressed) return { sent: false, nurture: false, reason: "suppressed" };

  const unsubscribeUrl = `${APP_URL}/api/email/unsubscribe?email=${encodeURIComponent(input.email)}`;
  const element = React.createElement(TryResultEmail, { tool: input.tool, result: input.result, unsubscribeUrl });
  let sent = false;
  try {
    const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
    await sendEmail({ to: input.email, subject: TRY_RESULT_SUBJECT[input.tool], html, text, unsubscribeUrl });
    sent = true;
    await prisma.appEvent.create({
      data: {
        eventName: "email_sent",
        metadataJson: { email: input.email, subject: TRY_RESULT_SUBJECT[input.tool], type: "try_result", tool: input.tool },
      },
    }).catch(() => null);
  } catch (error) {
    console.error("[try-lead] result email failed", error instanceof Error ? error.message : error);
  }

  // Existing users already get lifecycle email; only new leads go into nurture.
  // First nurture email tomorrow so it doesn't land on top of the result email.
  let nurture = false;
  if (!existingUser) {
    try {
      await enroll("lead_nurture", input.email, { source: input.source, from: `try-${input.tool}` }, new Date(Date.now() + 86_400_000));
      nurture = true;
    } catch (error) {
      console.error("[try-lead] nurture enroll failed", error instanceof Error ? error.message : error);
    }
  }
  return { sent, nurture, ...(sent ? {} : { reason: "send_failed" as const }) };
}
