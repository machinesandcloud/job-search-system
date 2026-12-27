import type { Metadata } from "next";
import { TryLander } from "@/components/try-lander";

export const metadata: Metadata = {
  title: "Score one interview answer free",
  description: "Answer one interview question and get a score out of 10 with two specific fixes. Free, no card.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/try/interview-score" },
};

export default function TryInterviewScorePage() {
  return <TryLander tool="interview-score" />;
}
