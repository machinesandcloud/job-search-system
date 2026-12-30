import * as React from "react";
import { Text } from "@react-email/components";
import { Layout, CtaButton, Blockquote, Signature, p, muted, SITE_URL as APP } from "../base";

const TEAM_SIGNATURE = { name: "Zari coaching team", title: "zaricoach.com" };
const NO_UNSUB = `${APP}/settings`;

function excerpt(text: string, max = 280) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Member: your coach replied. */
export function CoachReplyEmail({ firstName, replyText }: { firstName?: string | null; replyText: string }) {
  return (
    <Layout preview="Your Zari coach replied to your message." headline="Your coach replied." unsubscribeUrl={NO_UNSUB} transactional>
      <Text style={p()}>Hi {firstName || "there"},</Text>
      <Text style={p()}>Your Zari coach just answered your message. Here is the start of the reply:</Text>
      <Blockquote>{excerpt(replyText)}</Blockquote>
      <CtaButton href={`${APP}/coaching`}>Read the full reply</CtaButton>
      <Text style={muted({ marginTop: "24px" })}>Reply inside Zari so everything stays in one thread.</Text>
      <Signature {...TEAM_SIGNATURE} />
    </Layout>
  );
}

/** Coaching team: a member sent a new message. */
export function CoachNewMessageEmail({
  memberLabel,
  planName,
  dueLabel,
  messageText,
  reviewLabel,
  adminUrl,
}: {
  memberLabel: string;
  planName: string;
  dueLabel: string;
  messageText: string;
  reviewLabel?: string | null;
  adminUrl: string;
}) {
  return (
    <Layout preview={`New coach message from ${memberLabel}`} headline="New member message" unsubscribeUrl={NO_UNSUB} transactional>
      <Text style={p()}>
        <strong>{memberLabel}</strong> · {planName}
        <br />
        Reply due: <strong>{dueLabel}</strong>
        {reviewLabel ? (
          <>
            <br />
            Review requested: <strong>{reviewLabel}</strong>
          </>
        ) : null}
      </Text>
      <Blockquote>{excerpt(messageText, 600)}</Blockquote>
      <CtaButton href={adminUrl}>Open in coach admin</CtaButton>
    </Layout>
  );
}

export function BookingConfirmedEmail({
  firstName,
  whenLabel,
  durationMinutes,
  included,
  priceLabel,
  meetingUrl,
}: {
  firstName?: string | null;
  whenLabel: string;
  durationMinutes: number;
  included: boolean;
  priceLabel?: string | null;
  meetingUrl?: string | null;
}) {
  return (
    <Layout preview={`Your ${durationMinutes}-minute coaching session is booked for ${whenLabel}.`} headline="Your session is booked." unsubscribeUrl={NO_UNSUB} transactional>
      <Text style={p()}>Hi {firstName || "there"},</Text>
      <Text style={p()}>
        You are booked for a {durationMinutes}-minute 1:1 video session with your Zari coach.
      </Text>
      <Blockquote>
        {whenLabel}
        <br />
        {included ? "Included with your Executive plan" : priceLabel ? `Paid: ${priceLabel}` : ""}
      </Blockquote>
      <Text style={p()}>
        {meetingUrl
          ? <>Join here when it is time: {meetingUrl}</>
          : <>Your coach will add the video link before the session. You will see it on your Coach page, and we will include it in your reminder email.</>}
      </Text>
      <Text style={p()}>
        A calendar invite is attached. Need to move it? You can cancel or reschedule from your Coach page up to 24 hours before the start.
      </Text>
      <CtaButton href={`${APP}/coaching`}>View my booking</CtaButton>
      <Signature {...TEAM_SIGNATURE} />
    </Layout>
  );
}

export function BookingReminderEmail({
  firstName,
  whenLabel,
  meetingUrl,
}: {
  firstName?: string | null;
  whenLabel: string;
  meetingUrl?: string | null;
}) {
  return (
    <Layout preview={`Reminder: your coaching session is ${whenLabel}.`} headline="Your session is tomorrow." unsubscribeUrl={NO_UNSUB} transactional>
      <Text style={p()}>Hi {firstName || "there"},</Text>
      <Text style={p()}>A quick reminder that your 1:1 session with your Zari coach is coming up:</Text>
      <Blockquote>{whenLabel}</Blockquote>
      <Text style={p()}>
        {meetingUrl
          ? <>Video link: {meetingUrl}</>
          : <>Your coach will post the video link on your Coach page before the session.</>}
      </Text>
      <Text style={p()}>
        To get the most from it, bring the one thing you most want help with: a resume section, a LinkedIn draft, or an interview answer you want to rehearse.
      </Text>
      <CtaButton href={`${APP}/coaching`}>Open my Coach page</CtaButton>
      <Signature {...TEAM_SIGNATURE} />
    </Layout>
  );
}

/** Coaching team: booking events (new, canceled, needs attention). */
export function CoachBookingAlertEmail({ title, lines, adminUrl }: { title: string; lines: string[]; adminUrl: string }) {
  return (
    <Layout preview={title} headline={title} unsubscribeUrl={NO_UNSUB} transactional>
      {lines.map((line) => (
        <Text key={line} style={p({ margin: "0 0 8px" })}>{line}</Text>
      ))}
      <CtaButton href={adminUrl}>Open bookings</CtaButton>
    </Layout>
  );
}
