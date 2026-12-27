// Email Sequence Engine
//
// Enrollments are stored in EmailSequenceEnrollment.
// The daily cron (/api/cron/zoho-health) calls processSequenceQueue()
// to send all emails whose nextSendAt has passed. The hourly cron
// (/api/cron/sequences-hourly) processes only HOURLY_SEQUENCES.
// Each step is claimed with a conditional update before sending, so
// overlapping runs (daily + hourly + sendNow) never double-send.
// EmailSuppression blocks delivery for unsubscribes, bounces, and complaints.

import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/resend";
import { render } from "@react-email/render";
import * as React from "react";

import { LeadNurture1, LeadNurture2, LeadNurture3, LeadNurture4, LeadNurture5, LeadNurture6, LeadNurture7 } from "./emails/lead-nurture";
import { TrialOnboarding1, TrialOnboarding2, TrialOnboarding3, TrialOnboarding4, TrialOnboarding5, TrialEnding1, TrialEnding2 } from "./emails/trial";
import { PaidWelcome1, PaidWelcome2, PaidWelcome3, Milestone1, Milestone5 } from "./emails/paid";
import { UpsellLimit1, UpsellLimit2, AtRisk1, AtRisk2, AtRisk3, NpsSurvey, DetractorFollowup1, DetractorFollowup2 } from "./emails/engagement";
import { WinBack30, WinBack60, WinBack90 } from "./emails/win-back";
import { Dunning1, Dunning2, Dunning3 } from "./emails/dunning";
import {
  NonStarter1, NonStarter2, NonStarter3,
  FeatureActivation1, FeatureActivation2, FeatureActivation3,
  ReferralAsk, TestimonialAsk, AnnualUpsell,
} from "./emails/activation";
import { CheckoutRecovery1, CheckoutRecovery2 } from "./emails/checkout-recovery";

export const UNSUB_PLACEHOLDER = "{{UNSUB_URL}}";
const NPS_PLACEHOLDER = "{{NPS_URL}}";
const APP_URL =
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_BASE_URL ?? "").replace(/\/$/, "") ||
  "https://app.zaricoach.com";

export type ZariSequence =
  | "lead_nurture"
  | "trial_onboarding"
  | "trial_ending"
  | "paid_welcome"
  | "milestone_1"
  | "milestone_5"
  | "upsell_limit"
  | "at_risk"
  | "win_back_30"
  | "win_back_60"
  | "win_back_90"
  | "nps_survey"
  | "dunning"
  | "non_starter"
  | "feature_activation"
  | "referral"
  | "testimonial"
  | "annual_upsell"
  | "detractor_followup"
  | "checkout_recovery";

/** Time-sensitive sequences the hourly cron processes (delays shorter than a day). */
export const HOURLY_SEQUENCES: ZariSequence[] = ["checkout_recovery"];

/** How long a claimed step is held before another run may retry it (e.g. after a send error). */
const CLAIM_LEASE_MS = 15 * 60 * 1000;

// ─── Template definitions ─────────────────────────────────────────────────────

type Meta = Record<string, string | number | boolean | undefined>;

interface EmailTemplate {
  subject: string;
  element: React.ReactElement;
}

function t(subject: string, element: React.ReactElement): EmailTemplate {
  return { subject, element };
}

function makeTemplates(meta: Meta, unsubUrl: string, npsUrl: string): Record<ZariSequence, EmailTemplate[]> {
  const firstName = typeof meta.firstName === "string" ? meta.firstName : undefined;
  const planTier = typeof meta.planTier === "string" ? meta.planTier : undefined;
  const planName = typeof meta.planName === "string" ? meta.planName : "Search";
  const referralUrl = typeof meta.referralUrl === "string" ? meta.referralUrl : `${APP_URL}/signup`;
  const testimonialUrl = typeof meta.testimonialUrl === "string" ? meta.testimonialUrl : `${APP_URL}/video-review`;
  const annualUrl = `${APP_URL}/settings/subscription?plan=annual`;

  return {
    lead_nurture: [
      t("Most job searches fail in the first 3 weeks.", React.createElement(LeadNurture1, { unsubscribeUrl: unsubUrl })),
      t("Your resume summary is probably hurting you.", React.createElement(LeadNurture2, { unsubscribeUrl: unsubUrl })),
      t("Why recruiters can't find your LinkedIn profile.", React.createElement(LeadNurture3, { unsubscribeUrl: unsubUrl })),
      t("6 months of nothing. Then 3 offers in 5 weeks.", React.createElement(LeadNurture4, { unsubscribeUrl: unsubUrl })),
      t("The interview mistake 93% of candidates make.", React.createElement(LeadNurture5, { unsubscribeUrl: unsubUrl })),
      t("Your Zari account is ready.", React.createElement(LeadNurture6, { unsubscribeUrl: unsubUrl })),
      t("My last email to you.", React.createElement(LeadNurture7, { unsubscribeUrl: unsubUrl })),
    ],
    trial_onboarding: [
      t("Welcome to Zari. Here's where to start.", React.createElement(TrialOnboarding1, { firstName, unsubscribeUrl: unsubUrl })),
      t("Still haven't started? Here's your best first move.", React.createElement(TrialOnboarding2, { firstName, unsubscribeUrl: unsubUrl })),
      t("The one habit top Zari users share.", React.createElement(TrialOnboarding3, { unsubscribeUrl: unsubUrl })),
      t("How's the search going?", React.createElement(TrialOnboarding4, { firstName, unsubscribeUrl: unsubUrl })),
      t("Here's what Pro users get that you don't yet.", React.createElement(TrialOnboarding5, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    trial_ending: [
      t("You're almost at your limit. Here's how to keep going.", React.createElement(TrialEnding1, { firstName, unsubscribeUrl: unsubUrl })),
      t("You've hit your limit. Here's how to continue.", React.createElement(TrialEnding2, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    paid_welcome: [
      t("You're in. Here's what to do first.", React.createElement(PaidWelcome1, { firstName, planTier, unsubscribeUrl: unsubUrl })),
      t("The Zari feature most people find too late.", React.createElement(PaidWelcome2, { firstName, unsubscribeUrl: unsubUrl })),
      t("One week in. How's it going?", React.createElement(PaidWelcome3, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    milestone_1: [
      t("First session done. Here's what to do next.", React.createElement(Milestone1, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    milestone_5: [
      t("5 sessions. You're in the top 15%.", React.createElement(Milestone5, { firstName, planTier, unsubscribeUrl: unsubUrl })),
    ],
    upsell_limit: [
      t(meta.audience === "free" ? "You've used your free preview. Here's what's next." : "You're approaching your session limit. Here's how to keep going.", React.createElement(UpsellLimit1, { firstName, topFeature: typeof meta.topFeature === "string" ? meta.topFeature : undefined, audience: typeof meta.audience === "string" ? meta.audience : undefined, requiredPlanId: typeof meta.requiredPlanId === "string" ? meta.requiredPlanId : undefined, unsubscribeUrl: unsubUrl })),
      t(meta.audience === "free" ? "Monthly means monthly. A few straight answers." : "Your session limit is up. Here's how to keep going.", React.createElement(UpsellLimit2, { firstName, topFeature: typeof meta.topFeature === "string" ? meta.topFeature : undefined, audience: typeof meta.audience === "string" ? meta.audience : undefined, requiredPlanId: typeof meta.requiredPlanId === "string" ? meta.requiredPlanId : undefined, unsubscribeUrl: unsubUrl })),
    ],
    at_risk: [
      t("Haven't seen you in a while. Quick check-in.", React.createElement(AtRisk1, { firstName, unsubscribeUrl: unsubUrl })),
      t("When the job search feels stuck: a different take.", React.createElement(AtRisk2, { firstName, unsubscribeUrl: unsubUrl })),
      t("One last check-in.", React.createElement(AtRisk3, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    win_back_30: [
      t("It's been a month. A lot has changed at Zari.", React.createElement(WinBack30, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    win_back_60: [
      t("Two months out. Still searching?", React.createElement(WinBack60, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    win_back_90: [
      t("Three months. My last reach-out.", React.createElement(WinBack90, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    nps_survey: [
      t("Quick question: how likely are you to recommend Zari?", React.createElement(NpsSurvey, { firstName, npsUrl, unsubscribeUrl: unsubUrl })),
    ],
    dunning: [
      t("Your payment didn't go through.", React.createElement(Dunning1, { firstName, unsubscribeUrl: unsubUrl })),
      t("Quick heads up — your payment needs attention.", React.createElement(Dunning2, { firstName, unsubscribeUrl: unsubUrl })),
      t("Your Zari account has been paused.", React.createElement(Dunning3, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    non_starter: [
      t("You haven't started yet. Here's the fastest way in.", React.createElement(NonStarter1, { firstName, unsubscribeUrl: unsubUrl })),
      t("What's stopping you from using Zari?", React.createElement(NonStarter2, { firstName, unsubscribeUrl: unsubUrl })),
      t("You haven't started yet. One more note.", React.createElement(NonStarter3, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    feature_activation: [
      t("The Zari feature that compounds over time.", React.createElement(FeatureActivation1, { firstName, unsubscribeUrl: unsubUrl })),
      t("Most candidates leave serious money on the table in salary talks.", React.createElement(FeatureActivation2, { firstName, unsubscribeUrl: unsubUrl })),
      t("The question most job seekers don't ask until it's too late.", React.createElement(FeatureActivation3, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    referral: [
      t("Know someone job hunting? Share Zari, get a month on us.", React.createElement(ReferralAsk, { firstName, referralUrl, unsubscribeUrl: unsubUrl })),
    ],
    testimonial: [
      t("Two minutes of your time, a month on us.", React.createElement(TestimonialAsk, { firstName, testimonialUrl, unsubscribeUrl: unsubUrl })),
    ],
    annual_upsell: [
      t("Switch to annual and pay less each month. You've been on Zari 3 months.", React.createElement(AnnualUpsell, {
        firstName,
        planName,
        monthlyPrice: 39,
        annualMonthlyPrice: 33.25,
        annualUrl,
        unsubscribeUrl: unsubUrl,
      })),
    ],
    detractor_followup: [
      t("Your feedback landed. I want to make it right.", React.createElement(DetractorFollowup1, { firstName, unsubscribeUrl: unsubUrl })),
      t("A direct offer. Let me know if I can help.", React.createElement(DetractorFollowup2, { firstName, unsubscribeUrl: unsubUrl })),
    ],
    checkout_recovery: (() => {
      const planId = typeof meta.planId === "string" ? meta.planId : undefined;
      const name = planId === "growth" ? "Growth" : planId === "executive" ? "Executive" : "Search";
      return [
        t(`Your ${name} plan is one click away.`, React.createElement(CheckoutRecovery1, { firstName, planId, unsubscribeUrl: unsubUrl })),
        t(`What ${name} unlocks (and how billing works).`, React.createElement(CheckoutRecovery2, { firstName, planId, unsubscribeUrl: unsubUrl })),
      ];
    })(),
  };
}

// ─── Sequence timing (delays between emails in days) ──────────────────────────

const SEQUENCE_DELAYS: Record<ZariSequence, number[]> = {
  lead_nurture:     [0, 2, 3, 3, 4, 4, 5],
  trial_onboarding: [0, 2, 3, 4, 4],
  trial_ending:     [0, 2],
  paid_welcome:     [0, 3, 4],
  milestone_1:      [0],
  milestone_5:      [0],
  upsell_limit:     [0, 3],
  at_risk:          [0, 7, 7],
  win_back_30:      [0],
  win_back_60:      [0],
  win_back_90:      [0],
  nps_survey:       [0],
  dunning:          [0, 3, 7],
  non_starter:      [2, 3, 5],   // 2 days after signup, then 3, then 5
  feature_activation: [0, 5, 5], // session 2 trigger, then 5-day gaps
  referral:           [0],
  testimonial:        [0],
  annual_upsell:      [0],
  detractor_followup: [0, 3],
  checkout_recovery:  [1 / 24, 23 / 24], // ~1h after abandonment, then ~24h after
};

// ─── Preview helper ───────────────────────────────────────────────────────────

/** Return subjects + delays for each step — no rendering. Used by the admin sequence overview page. */
export function getSequenceStepMeta(
  sequence: ZariSequence
): { stepIndex: number; subject: string; delayDays: number }[] {
  const templates = makeTemplates({}, "", "");
  const steps = templates[sequence];
  if (!steps?.length) return [];
  const delays = SEQUENCE_DELAYS[sequence] ?? [];
  return steps.map((tmpl, i) => ({
    stepIndex: i,
    subject: tmpl.subject,
    delayDays: delays[i] ?? 0,
  }));
}

/** Render all email steps for a sequence with sample data, for admin preview. */
export async function getSequencePreviewSteps(
  sequence: ZariSequence
): Promise<{ stepIndex: number; subject: string; html: string; delayDays: number }[]> {
  const unsubUrl = `${APP_URL}/api/email/unsubscribe?email=preview%40example.com`;
  const npsUrl = `${APP_URL}/api/nps?email=preview%40example.com&score=10`;
  const meta: Meta = { firstName: "Alex", planTier: "Search", planName: "Search" };
  const templates = makeTemplates(meta, unsubUrl, npsUrl);
  const steps = templates[sequence];
  if (!steps?.length) return [];
  const delays = SEQUENCE_DELAYS[sequence] ?? [];
  return Promise.all(
    steps.map(async (tmpl, i) => ({
      stepIndex: i,
      subject: tmpl.subject,
      html: await render(tmpl.element),
      delayDays: delays[i] ?? 0,
    }))
  );
}

// ─── Suppression ──────────────────────────────────────────────────────────────

export async function suppress(
  email: string,
  reason: "unsubscribe" | "bounce" | "complaint"
): Promise<void> {
  await prisma.emailSuppression.upsert({
    where: { email },
    update: { reason },
    create: { email, reason },
  });
  await prisma.emailSequenceEnrollment.updateMany({
    where: { email, canceledAt: null, completedAt: null },
    data: { canceledAt: new Date() },
  });
}

export async function unsuppress(email: string): Promise<void> {
  await prisma.emailSuppression.deleteMany({ where: { email } });
}

// ─── Enrollment ───────────────────────────────────────────────────────────────

/** Enroll a contact in a sequence. Pass `firstSendAt` to delay the first email. */
export async function enroll(
  sequence: ZariSequence,
  email: string,
  meta?: Meta,
  firstSendAt?: Date
): Promise<void> {
  const existing = await prisma.emailSequenceEnrollment.findUnique({
    where: { email_sequence: { email, sequence } },
  });
  if (existing && !existing.canceledAt && !existing.completedAt) return;

  const suppressed = await prisma.emailSuppression.findUnique({ where: { email } });
  if (suppressed) return;

  const firstDelay = SEQUENCE_DELAYS[sequence][0] ?? 0;
  const nextSendAt = firstSendAt ?? new Date(Date.now() + firstDelay * 86_400_000);

  await prisma.emailSequenceEnrollment.upsert({
    where: { email_sequence: { email, sequence } },
    update: { step: 0, nextSendAt, completedAt: null, canceledAt: null, metadata: (meta as object) ?? {} },
    create: { email, sequence, step: 0, nextSendAt, metadata: (meta as object) ?? {} },
  });
}

/** Cancel a specific sequence (or all sequences) for an email. */
export async function cancel(email: string, sequence?: ZariSequence): Promise<void> {
  await prisma.emailSequenceEnrollment.updateMany({
    where: { email, ...(sequence ? { sequence } : {}), canceledAt: null, completedAt: null },
    data: { canceledAt: new Date() },
  });
}

/** Cancel multiple named sequences for an email. */
export async function cancelMany(email: string, sequences: ZariSequence[]): Promise<void> {
  await prisma.emailSequenceEnrollment.updateMany({
    where: { email, sequence: { in: sequences }, canceledAt: null, completedAt: null },
    data: { canceledAt: new Date() },
  });
}

// ─── Cron processor ──────────────────────────────────────────────────────────

/**
 * Atomically claims a due step: only one caller can move nextSendAt from the value
 * it read to the lease time. Returns false if another run (daily, hourly, sendNow)
 * already claimed or advanced it, or it was canceled/completed meanwhile.
 */
export async function claimEnrollmentStep(
  enrollment: { id: string; step: number; nextSendAt: Date },
  now: Date = new Date(),
): Promise<boolean> {
  const claimed = await prisma.emailSequenceEnrollment.updateMany({
    where: {
      id: enrollment.id,
      step: enrollment.step,
      nextSendAt: enrollment.nextSendAt,
      completedAt: null,
      canceledAt: null,
    },
    data: { nextSendAt: new Date(now.getTime() + CLAIM_LEASE_MS) },
  });
  return claimed.count === 1;
}

/**
 * Per-sequence checks run right before a send. Returning false cancels the
 * enrollment instead of sending (e.g. they subscribed through another path).
 */
async function stillRelevant(sequence: ZariSequence, email: string): Promise<boolean> {
  if (sequence !== "checkout_recovery") return true;
  const user = await prisma.user.findUnique({
    where: { email },
    select: { account: { select: { subscription: { select: { status: true } } } } },
  });
  const status = user?.account?.subscription?.status;
  return !(status === "active" || status === "trialing");
}

async function sendStep(
  enrollment: { id: string; email: string; sequence: string; step: number; metadata: unknown },
  now: Date,
): Promise<boolean> {
  const sequence = enrollment.sequence as ZariSequence;
  const delays = SEQUENCE_DELAYS[sequence];
  if (!delays) return false;
  const stepIdx = enrollment.step;
  if (stepIdx >= delays.length) return false;

  const meta = (enrollment.metadata as Meta) ?? {};
  const unsubUrl = `${APP_URL}/api/email/unsubscribe?email=${encodeURIComponent(enrollment.email)}`;
  const npsUrl = `${APP_URL}/api/nps?email=${encodeURIComponent(enrollment.email)}`;
  const tmpl = makeTemplates(meta, unsubUrl, npsUrl)[sequence]?.[stepIdx];
  if (!tmpl) return false;

  if (!(await stillRelevant(sequence, enrollment.email))) {
    await prisma.emailSequenceEnrollment.update({ where: { id: enrollment.id }, data: { canceledAt: now } });
    return false;
  }

  const [html, text] = await Promise.all([
    render(tmpl.element),
    render(tmpl.element, { plainText: true }),
  ]);
  await sendEmail({ to: enrollment.email, subject: tmpl.subject, html, text, unsubscribeUrl: unsubUrl });

  // Log the send so it appears in the email history view
  await prisma.appEvent.create({
    data: {
      eventName: "email_sent",
      metadataJson: { email: enrollment.email, sequence, step: stepIdx, subject: tmpl.subject, type: "sequence" },
    },
  }).catch(() => {});

  const nextStepIdx = stepIdx + 1;
  if (nextStepIdx >= delays.length) {
    await prisma.emailSequenceEnrollment.update({
      where: { id: enrollment.id },
      data: { step: nextStepIdx, completedAt: now },
    });
  } else {
    await prisma.emailSequenceEnrollment.update({
      where: { id: enrollment.id },
      data: { step: nextStepIdx, nextSendAt: new Date(now.getTime() + delays[nextStepIdx] * 86_400_000) },
    });
  }
  return true;
}

/**
 * Immediately send the first email of a sequence for a given email address,
 * without waiting for the cron. Used for time-sensitive emails like welcome.
 */
export async function sendNow(sequence: ZariSequence, email: string): Promise<void> {
  const suppressed = await prisma.emailSuppression.findUnique({ where: { email } });
  if (suppressed) return;

  const enrollment = await prisma.emailSequenceEnrollment.findUnique({
    where: { email_sequence: { email, sequence } },
  });
  if (!enrollment || enrollment.canceledAt || enrollment.completedAt || enrollment.step !== 0) return;

  const now = new Date();
  if (!(await claimEnrollmentStep(enrollment, now))) return;

  try {
    await sendStep(enrollment, now);
  } catch (err) {
    console.error(`[sendNow] Resend failed for ${email} / ${sequence}:`, err);
    throw err;
  }
}

/**
 * Sends all due sequence emails. Called daily for every sequence, and hourly with
 * `{ sequences: HOURLY_SEQUENCES }`. Returns counts.
 */
export async function processSequenceQueue(
  options: { sequences?: ZariSequence[]; now?: Date } = {},
): Promise<{ sent: number; errors: number; skipped: number }> {
  const now = options.now ?? new Date();
  let sent = 0;
  let errors = 0;
  let skipped = 0;

  const due = await prisma.emailSequenceEnrollment.findMany({
    where: {
      nextSendAt: { lte: now },
      completedAt: null,
      canceledAt: null,
      ...(options.sequences ? { sequence: { in: options.sequences } } : {}),
    },
  });

  if (due.length === 0) return { sent, errors, skipped };

  // Batch-check suppression to avoid N+1
  const uniqueEmails = [...new Set(due.map((e: { email: string }) => e.email))];
  const suppressed = await prisma.emailSuppression.findMany({
    where: { email: { in: uniqueEmails } },
    select: { email: true },
  });
  const suppressedSet = new Set(suppressed.map((s: { email: string }) => s.email));

  for (const enrollment of due) {
    if (suppressedSet.has(enrollment.email)) {
      await prisma.emailSequenceEnrollment.update({
        where: { id: enrollment.id },
        data: { canceledAt: now },
      });
      continue;
    }

    try {
      if (!(await claimEnrollmentStep(enrollment, now))) {
        skipped++;
        continue;
      }
      if (await sendStep(enrollment, now)) sent++;
    } catch (err) {
      // The claim lease stays in place, so the step is retried after CLAIM_LEASE_MS.
      console.error(`[email-sequences] error for enrollment ${enrollment.id}:`, err);
      errors++;
    }
  }

  return { sent, errors, skipped };
}
