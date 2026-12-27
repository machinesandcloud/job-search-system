import type { Metadata } from "next";
import { TryLander } from "@/components/try-lander";

export const metadata: Metadata = {
  title: "Rewrite one resume bullet free",
  description: "Paste one resume bullet and get a stronger version that keeps your real numbers. Free, no card.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/try/resume-rewrite" },
};

export default function TryResumeRewritePage() {
  return <TryLander tool="resume-rewrite" />;
}
