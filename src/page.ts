import type { BudgetEntry } from "./inbox";

// Shared with the Cloudflare Worker, so this file must not import anything that needs Bun.
export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export const docsUrl = "https://docs.julius.money/";

export const budgetLabels: Record<BudgetEntry["kind"], string> = {
  purchase: "Recent purchase",
  uncategorized: "Uncategorized purchase",
  stale: "Still uncategorized",
  overbudget: "Over budget",
};
