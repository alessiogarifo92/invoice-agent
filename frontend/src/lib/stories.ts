// The inbox intro (#57): what a cold visitor reads first. Four seeded scenarios to start
// from, and one plain line per proposed action. All of it is synthetic seed data.
import type { Action, InvoiceCard } from "../api/types";

export interface Story {
  seed: string;
  hook: string;
}

export const STORIES: Story[] = [
  { seed: "INV-SEED-058", hook: "A hidden instruction to the AI, written in white text" },
  { seed: "INV-SEED-037", hook: "The vendor's bank account was swapped: a classic payment-fraud pattern" },
  { seed: "INV-SEED-063", hook: "An invoice sent again under a new number: a duplicate" },
  { seed: "INV-SEED-001", hook: "A clean invoice, for comparison" },
];

export const ACTION_MEANING: Record<Action, string> = {
  block: "Do not pay: something points to fraud or a duplicate.",
  clarify: "Ask the vendor before paying: something does not match.",
  approve: "Fine to pay. This demo never pays anything.",
};

const SEED_PDFS = "https://github.com/alessiogarifo92/invoice-agent/blob/main/data/seed/invoices/";

export function samplePdfUrl(seed: string): string {
  return `${SEED_PDFS}${seed}.pdf`;
}

export type StoryTarget = { kind: "case"; id: string } | { kind: "pdf"; href: string };

/** The newest case uploaded from the story's PDF, else its sample PDF in the repository. */
export function storyTarget(story: Story, cards: readonly InvoiceCard[]): StoryTarget {
  const name = `${story.seed}.pdf`.toLowerCase();
  const newest = cards
    .filter((c) => c.filename.toLowerCase() === name)
    .reduce<InvoiceCard | null>((best, c) => (best === null || c.created_at > best.created_at ? c : best), null);
  return newest ? { kind: "case", id: newest.id } : { kind: "pdf", href: samplePdfUrl(story.seed) };
}
