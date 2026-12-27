import type { Metadata } from "next";
import { TryLander } from "@/components/try-lander";

export const metadata: Metadata = {
  title: "Rewrite your LinkedIn headline free",
  description: "Paste your LinkedIn headline and get a rewrite recruiters understand at a glance. Free, no card.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/try/linkedin-headline" },
};

export default function TryLinkedinHeadlinePage() {
  return <TryLander tool="linkedin-headline" />;
}
