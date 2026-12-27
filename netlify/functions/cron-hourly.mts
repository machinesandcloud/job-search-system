import type { Config } from "@netlify/functions";

// Runs at :15 past every hour. Processes abandoned-checkout recovery and other
// time-sensitive email steps (daily sequences stay on cron-daily).
export const config: Config = {
  schedule: "15 * * * *",
};

export default async function handler() {
  const baseUrl = process.env.URL;

  if (!baseUrl) {
    console.error("[cron-hourly] URL env var is not set");
    return;
  }

  const headers: Record<string, string> = {};
  if (process.env.CRON_SECRET) headers["Authorization"] = `Bearer ${process.env.CRON_SECRET}`;

  const res = await fetch(`${baseUrl}/api/cron/sequences-hourly`, {
    method: "GET",
    headers,
  });

  const body = await res.json().catch(() => ({}));
  console.log(`[cron-hourly] status=${res.status}`, body);
}
