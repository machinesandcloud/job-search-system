export type PricingPlanId = "search" | "growth" | "executive";
export type PricingBilling = "monthly" | "annual";

export type PricingPlan = {
  id: PricingPlanId;
  name: string;
  priceCents: number;
  annualPriceCents: number;      // total billed annually
  annualMonthlyPriceCents: number; // shown as $/month when billed annually
  price: string;
  annualPrice: string;           // e.g. "$399/year"
  annualMonthlyPrice: string;    // e.g. "$33/mo"
  annualSavings: string;         // e.g. "Save $69"
  period: string;
  tag: string;
  accessLabel: string;
  summary: string;
  description: string;
  includedCredits: number;
  tokenLine: string;
  cta: string;
  featured?: boolean;
  features: string[];
};

export const PRICING_PLANS: PricingPlan[] = [
  {
    id: "search",
    name: "Search",
    priceCents: 2900,
    annualPriceCents: 27600,        // $276/yr — saves $72 vs monthly (20% off)
    annualMonthlyPriceCents: 2300,  // $23/mo
    price: "$29",
    annualPrice: "$276/year",
    annualMonthlyPrice: "$23/mo",
    annualSavings: "Save $72",
    period: "/month",
    tag: "Job search only",
    accessLabel: "Resume, LinkedIn, cover letter, interview prep, and action plans",
    summary: "For candidates actively applying right now.",
    description: "All of the core job-search workflows, without promotion, salary, career-change, or executive surfaces.",
    includedCredits: 120,
    tokenLine: "120 credits every month",
    cta: "Choose Search",
    features: [
      "Job-search workspace only",
      "Resume Review and Magic Rewrite",
      "LinkedIn optimization",
      "Mock interviews and answer scoring",
      "Cover-letter generation",
      "Buy more tokens anytime",
      "Book a 1:1 coach session when you want one ($149)",
    ],
  },
  {
    id: "growth",
    name: "Growth",
    priceCents: 9900,
    annualPriceCents: 94800,        // $948/yr — saves $240 vs monthly (20% off)
    annualMonthlyPriceCents: 7900,  // $79/mo
    price: "$99",
    annualPrice: "$948/year",
    annualMonthlyPrice: "$79/mo",
    annualSavings: "Save $240",
    period: "/month",
    tag: "Most popular",
    accessLabel: "Everything except executive leadership tools",
    summary: "For people navigating job search plus the next move after it.",
    description: "Adds coach messages with a real Zari coach, plus promotion, salary, and career-change workflows.",
    includedCredits: 1000,
    tokenLine: "1,000 credits every month",
    cta: "Choose Growth",
    featured: true,
    features: [
      "Everything in Search",
      "Coach messages: a real Zari coach replies within 1 business day",
      "4 coach reviews a month: resume, LinkedIn or interview answer",
      "Promotion, salary and career-change workflows",
      "Zari Live Coach (AI) access",
      "1:1 coach sessions at $119 member price",
      "Top-up packs when you need more",
    ],
  },
  {
    id: "executive",
    name: "Executive",
    priceCents: 24900,
    annualPriceCents: 238800,        // $2,388/yr — saves $600 vs monthly (20% off)
    annualMonthlyPriceCents: 19900,  // $199/mo
    price: "$249",
    annualPrice: "$2,388/year",
    annualMonthlyPrice: "$199/mo",
    annualSavings: "Save $600",
    period: "/month",
    tag: "Leadership included",
    accessLabel: "Everything, including leadership and executive positioning",
    summary: "For senior operators, directors, VPs, and exec-track candidates.",
    description: "Adds a monthly 1:1 session with your coach, priority replies, and the leadership and executive surfaces.",
    includedCredits: 3000,
    tokenLine: "3,000 credits every month",
    cta: "Choose Executive",
    features: [
      "Everything in Growth",
      "One 30-minute 1:1 video session with your coach every month",
      "Priority coach replies: same business day before 2pm CT",
      "Extra 1:1 sessions at $99 member price",
      "Leadership and executive positioning",
      "Executive mock interviews",
      "Board / C-suite narrative work",
      "High-stakes comp and negotiation prep",
    ],
  },
];

const PRICING_PLAN_MAP = new Map<PricingPlanId, PricingPlan>(
  PRICING_PLANS.map((plan) => [plan.id, plan]),
);

export function getPricingPlanById(planId?: PricingPlanId | null) {
  if (!planId) return null;
  return PRICING_PLAN_MAP.get(planId) || null;
}

export const FREE_PREVIEW_FEATURES = [
  "1 resume review",
  "1 LinkedIn review",
  "1 mock interview",
  "No card required",
];

export const TOP_UP_PACKS = [
  { tokens: "40 credits", price: "$20" },
  { tokens: "120 credits", price: "$50" },
  { tokens: "300 credits", price: "$120" },
];

export const PRICING_TRUST_ITEMS = [
  "Monthly plans, cancel anytime",
  "Included credits reset each billing cycle",
  "Top-ups last for 90 days",
  "Secure Stripe checkout",
];

export const PRICING_FAQS = [
  {
    q: "Do I still get a free preview before paying?",
    a: "Yes. Every account includes 1 resume review, 1 LinkedIn review, and 1 mock interview before you subscribe. The paid plans are for continued access and deeper workflows.",
  },
  {
    q: "What exactly is a token?",
    a: "In the product, we call them credits. Behind the scenes, every request also burns real model tokens, which we track separately for operations and billing analytics.",
  },
  {
    q: "What happens when I run out of included monthly credits?",
    a: "Your included monthly credit balance resets on your renewal date. If you need more before then, you can buy top-up packs without changing plans.",
  },
  {
    q: "Is the coach a real person?",
    a: "Yes. On Growth and Executive, coach messages and 1:1 sessions are handled by a person on the Zari coaching team. Everything else in Zari, including Zari Live Coach, is AI practice you can use any time.",
  },
  {
    q: "How fast does my coach reply?",
    a: "Within 1 business day (Monday to Friday, US Central). On Executive, messages sent before 2pm CT on a business day get a reply the same day.",
  },
  {
    q: "How do 1:1 sessions work?",
    a: "Pick an open time on your Coach page and meet over video. A 45-minute session is $149, or $119 on Growth and $99 on Executive. Executive also includes one 30-minute session each month, which does not roll over. Cancel or reschedule up to 24 hours before the start for a full refund.",
  },
  {
    q: "Which plan includes Zari Live Coach?",
    a: "Growth and Executive include Zari Live Coach, our AI practice coach. Search is limited to the job-search workspace.",
  },
  {
    q: "Which plan includes the executive and leadership tools?",
    a: "Executive. Growth includes everything except the leadership and executive surfaces.",
  },
];

export const PRICING_TESTIMONIALS = [
  {
    name: "Priya M.",
    role: "PM → Senior PM at Notion",
    company: "Search plan",
    initials: "PM",
    photo: "/avatars/1.jpg",
    accent: "#4361EE",
    tag: "Job search",
    quote:
      "The resume feedback was specific enough to be uncomfortable, which is exactly why it worked. I fixed the story, then the callbacks showed up.",
  },
  {
    name: "Sofia L.",
    role: "IC → Engineering Manager",
    company: "Growth plan",
    initials: "SL",
    photo: "/avatars/3.jpg",
    accent: "#06B6D4",
    tag: "Promotion",
    quote:
      "I used Zari to rehearse my manager pitch every day for two weeks. By the real conversation, the weak parts of the case were already gone.",
  },
  {
    name: "Ryan O.",
    role: "Sales Lead → Google APM",
    company: "Growth plan",
    initials: "RO",
    photo: "/avatars/39.jpg",
    accent: "#059669",
    tag: "Salary",
    quote:
      "The negotiation workflow paid for itself immediately. I stopped reacting emotionally, made a cleaner counter, and landed more than the original offer.",
  },
  {
    name: "Camille D.",
    role: "Finance → Stripe PM",
    company: "Growth plan",
    initials: "CD",
    photo: "/avatars/4.jpg",
    accent: "#8B5CF6",
    tag: "Career change",
    quote:
      "Career-change advice is usually vague. Zari made it concrete: which story to lead with, which proof to cut, and which gaps still needed real work.",
  },
  {
    name: "James T.",
    role: "Director → VP Engineering",
    company: "Executive plan",
    initials: "JT",
    photo: "/avatars/38.jpg",
    accent: "#F59E0B",
    tag: "Leadership",
    quote:
      "At my level, the issue was not a resume bullet. It was positioning, judgment, and how the story reads to other executives. Zari understood that immediately.",
  },
  {
    name: "Nadia F.",
    role: "COO → Advisor & Board",
    company: "Executive plan",
    initials: "NF",
    photo: "/avatars/15.jpg",
    accent: "#DC2626",
    tag: "Executive",
    quote:
      "Most tools collapse at executive level because they don't understand governance, positioning, or narrative risk. This one didn't.",
  },
];
