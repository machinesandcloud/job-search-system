import { NextResponse } from "next/server";
import { groqChatJSON } from "@/lib/llm";
import { openaiChat } from "@/lib/openai";
import { rateLimit } from "@/lib/rate-limit";
import {
  buildTryPrompt,
  findInventedNumbers,
  normalizeTryResult,
  parseTryInput,
  type TryInput,
  type TryResult,
} from "@/lib/try-tools";
import { ensureSameOrigin, getClientIp } from "@/lib/utils";
import { logAppEvent } from "@/lib/billing";
import { attributionSourceKey } from "@/lib/attribution";
import { readAttributionFromRequest } from "@/lib/attribution-server";
import { createTryResultToken } from "@/lib/try-result-token";

export const runtime = "nodejs";
export const maxDuration = 30;

const FALLBACK_MESSAGE =
  "Our coach is busy right now, so we couldn't score this one. Give it a minute and try again, or create a free account to run a full session.";

async function callModel(system: string, user: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const text = await openaiChat(
      [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      {
        model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
        temperature: 0.3,
        maxTokens: 700,
        jsonMode: true,
        usageFeature: "public_try",
      },
      controller.signal,
    );
    if (text) {
      try {
        return JSON.parse(text);
      } catch {
        /* fall through to Groq */
      }
    }
  } finally {
    clearTimeout(timer);
  }
  try {
    return await groqChatJSON(system, user);
  } catch {
    return null;
  }
}

function inventedNumbers(input: TryInput, result: TryResult) {
  if (input.tool === "resume-rewrite" && "rewrite" in result) {
    return findInventedNumbers(input.bullet, result.rewrite);
  }
  if (input.tool === "linkedin-headline" && "headline" in result) {
    return findInventedNumbers(`${input.headline}\n${input.about}`, result.headline);
  }
  return [];
}

export async function POST(request: Request) {
  if (!ensureSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const input = parseTryInput(body);
  if ("error" in input) {
    return NextResponse.json({ error: input.error }, { status: 400 });
  }

  const ip = getClientIp(request);
  const rl = await rateLimit(`try:${ip}`, 5, 60 * 60 * 1000);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "You've used the free tries for this hour. Create a free account to keep going." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((rl.retryAt - Date.now()) / 1000))) } },
    );
  }

  try {
    const prompt = buildTryPrompt(input);
    let result = normalizeTryResult(input.tool, await callModel(prompt.system, prompt.user));

    // Never ship a rewrite with a metric the person didn't write. One repair try, then give up.
    if (result && inventedNumbers(input, result).length > 0) {
      const repairSystem = `${prompt.system}\nYour previous answer added numbers that are not in the person's text (${inventedNumbers(input, result).join(", ")}). Remove every number that is not in their text.`;
      result = normalizeTryResult(input.tool, await callModel(repairSystem, prompt.user));
      if (result && inventedNumbers(input, result).length > 0) result = null;
    }

    if (!result) {
      return NextResponse.json({ error: FALLBACK_MESSAGE, fallback: true }, { status: 503 });
    }
    // Funnel step for the pipeline dashboard. No pasted text is stored.
    const attr = readAttributionFromRequest(request);
    await logAppEvent("try_result", {
      metadataJson: {
        tool: input.tool,
        source: attributionSourceKey(attr),
        ...(input.tool === "interview-score" && "score" in result ? { score: result.score } : {}),
      },
    }).catch(() => null);

    return NextResponse.json({
      ok: true,
      tool: input.tool,
      result,
      resultToken: createTryResultToken(input.tool, result),
    });
  } catch (error) {
    console.error("[api/try] failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: FALLBACK_MESSAGE, fallback: true }, { status: 503 });
  }
}
