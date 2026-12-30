/**
 * Coaching emails. All are transactional account emails sent through the
 * existing Resend wrapper. Failures are logged and never break the request.
 */
import * as React from "react";
import { render } from "@react-email/render";
import { sendEmail } from "@/lib/resend";
import { SITE_URL } from "@/lib/email-sequences/base";
import {
  BookingConfirmedEmail,
  BookingReminderEmail,
  CoachBookingAlertEmail,
  CoachNewMessageEmail,
  CoachReplyEmail,
} from "@/lib/email-sequences/emails/coaching";
import { buildBookingIcs } from "@/lib/coaching/ics";
import { COACH_TIME_ZONE } from "@/lib/coaching/time";
import { formatUsd } from "@/lib/coaching/entitlements";

export function getCoachFromEmail() {
  return process.env.COACH_FROM_EMAIL?.trim() || "Zari coaching team <coach@zaricoach.com>";
}

export function getCoachNotifyRecipients() {
  return `${process.env.COACH_NOTIFY_EMAIL || ""}`
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.includes("@"));
}

function isValidTimeZone(tz?: string | null) {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatWhen(date: Date, timeZone?: string | null) {
  const tz = isValidTimeZone(timeZone) ? (timeZone as string) : COACH_TIME_ZONE;
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
  const local = fmt(tz);
  if (tz === COACH_TIME_ZONE) return local;
  const central = new Intl.DateTimeFormat("en-US", { timeZone: COACH_TIME_ZONE, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(date);
  return `${local} (${central})`;
}

async function renderPair(element: React.ReactElement) {
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { html, text };
}

async function safeSend(label: string, fn: () => Promise<void>) {
  try {
    await fn();
    return true;
  } catch (error) {
    console.error(`[coaching-email] ${label} failed`, error instanceof Error ? error.message : error);
    return false;
  }
}

export async function sendCoachReplyNotification(input: { to: string; firstName?: string | null; replyText: string }) {
  return safeSend("coach_reply", async () => {
    const { html, text } = await renderPair(React.createElement(CoachReplyEmail, { firstName: input.firstName, replyText: input.replyText }));
    await sendEmail({ to: input.to, subject: "Your Zari coach replied", html, text, from: getCoachFromEmail() });
  });
}

export async function sendNewMemberMessageNotification(input: {
  threadId: string;
  memberLabel: string;
  planName: string;
  dueAt: Date | null;
  messageText: string;
  reviewLabel?: string | null;
}) {
  const to = getCoachNotifyRecipients();
  if (!to.length) {
    console.warn("[coaching-email] COACH_NOTIFY_EMAIL not set; skipping coach notification");
    return false;
  }
  return safeSend("coach_new_message", async () => {
    const { html, text } = await renderPair(
      React.createElement(CoachNewMessageEmail, {
        memberLabel: input.memberLabel,
        planName: input.planName,
        dueLabel: input.dueAt ? formatWhen(input.dueAt) : "—",
        messageText: input.messageText,
        reviewLabel: input.reviewLabel,
        adminUrl: `${SITE_URL}/coach-admin/coaching/${input.threadId}`,
      }),
    );
    await sendEmail({
      to,
      subject: `${input.reviewLabel ? "Review request" : "Coach message"} from ${input.memberLabel} (${input.planName})`,
      html,
      text,
      from: getCoachFromEmail(),
    });
  });
}

export type BookingEmailInput = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  kind: string;
  priceCents: number;
  meetingUrl?: string | null;
  memberTimeZone?: string | null;
  user: { email: string; firstName?: string | null };
};

export async function sendBookingConfirmation(booking: BookingEmailInput) {
  return safeSend("booking_confirmation", async () => {
    const whenLabel = formatWhen(booking.startsAt, booking.memberTimeZone);
    const { html, text } = await renderPair(
      React.createElement(BookingConfirmedEmail, {
        firstName: booking.user.firstName,
        whenLabel,
        durationMinutes: booking.durationMinutes,
        included: booking.kind === "included",
        priceLabel: booking.priceCents ? formatUsd(booking.priceCents) : null,
        meetingUrl: booking.meetingUrl,
      }),
    );
    const ics = buildBookingIcs({
      uid: booking.id,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      summary: "Zari 1:1 coaching session",
      description: `Your ${booking.durationMinutes}-minute session with your Zari coach. Booking details and video link: ${SITE_URL}/coaching`,
      url: booking.meetingUrl || `${SITE_URL}/coaching`,
    });
    await sendEmail({
      to: booking.user.email,
      subject: `Booked: your Zari coaching session, ${whenLabel}`,
      html,
      text,
      from: getCoachFromEmail(),
      attachments: [{ filename: "zari-coaching-session.ics", content: Buffer.from(ics, "utf8"), contentType: "text/calendar; charset=utf-8; method=PUBLISH" }],
    });
  });
}

export async function sendBookingReminder(booking: BookingEmailInput) {
  return safeSend("booking_reminder", async () => {
    const whenLabel = formatWhen(booking.startsAt, booking.memberTimeZone);
    const { html, text } = await renderPair(
      React.createElement(BookingReminderEmail, { firstName: booking.user.firstName, whenLabel, meetingUrl: booking.meetingUrl }),
    );
    await sendEmail({ to: booking.user.email, subject: `Reminder: Zari coaching session ${whenLabel}`, html, text, from: getCoachFromEmail() });
  });
}

export async function sendCoachBookingAlert(input: { title: string; lines: string[] }) {
  const to = getCoachNotifyRecipients();
  if (!to.length) return false;
  return safeSend("coach_booking_alert", async () => {
    const { html, text } = await renderPair(
      React.createElement(CoachBookingAlertEmail, { title: input.title, lines: input.lines, adminUrl: `${SITE_URL}/coach-admin/coaching/bookings` }),
    );
    await sendEmail({ to, subject: input.title, html, text, from: getCoachFromEmail() });
  });
}
