import { expect, test } from "bun:test";
import { renderInbox, stubOf } from "../src/inbox-page";
import type { BudgetEntry } from "../src/inbox";

const entry = (id: string, kind: BudgetEntry["kind"], text: string, changes: Partial<BudgetEntry> = {}): BudgetEntry =>
  ({ id, kind, text, status: "open", action: null, rationale: null, category: null, ...changes });

test("a ticket stub shows only an amount and date the check-in states", () => {
  expect(stubOf("$18.99 at Juniper Books on Nov 24 has no category. Who left this one laying out here? What category?"))
    .toEqual({ currency: "$", amount: "18.99", when: "Nov 24" });
  expect(stubOf("$12.75 at Cafe on 5th from Nov 20 is still sitting here after 5 days."))
    .toEqual({ currency: "$", amount: "12.75", when: "Nov 20" });
  expect(stubOf("CHF 1,200.00 at Corner on Nov 24. Somebody's paying for this one."))
    .toEqual({ currency: "CHF", amount: "1,200.00", when: "Nov 24" });
  expect(stubOf("Groceries is over by $1,023.45 for November. Last one I see: $58.40 at Corner Market on Nov 25."))
    .toEqual({ currency: "$", amount: "1,023.45", when: "November" });
  expect(stubOf("Movie Club renews for $14.99 on Nov 29. You still using it, or is it just sitting there?"))
    .toEqual({ currency: "$", amount: "14.99", when: "Nov 29" });
  expect(stubOf("Something else entirely for $5.00")).toBeUndefined();
});

test("the inbox shares the sidebar with the chat and marks where you are", () => {
  const html = renderInbox([], [entry("a", "purchase", "$5.00 at <b>Shop</b> on Nov 24. Did it fit the plan?")], undefined, { catchUp: true });
  expect(html).toContain('<nav class="views" aria-label="Views">');
  expect(html).toMatch(/<a href="\/" aria-current="page">(?:(?!<\/a>)[\s\S])*Inbox(?:(?!<\/a>)[\s\S])*1 waiting/);
  expect(html).toContain('<a href="/chat">');
  expect(html).toContain('<a href="/catch-up">');
  expect(html).toContain('<julius-face expression="skeptical"');
  expect(html).not.toContain("<b>Shop</b>");
  expect(renderInbox([], [])).not.toContain('href="/catch-up"');
});

test("an empty desk smiles, and answered check-ins are stamped", () => {
  const clear = renderInbox([{ id: "k", text: "Film Club renews.", keptAt: "2026-11-25" }], [
    entry("a", "uncategorized", "One", { status: "resolved", action: "answer", category: "Books", rationale: "" }),
    entry("b", "overbudget", "Two", { status: "resolved", action: "acknowledge" }),
    entry("c", "purchase", "Three", { status: "expired" }),
    entry("d", "overbudget", "Four", { status: "resolved" }),
  ]);
  expect(clear).toContain("Nothing is waiting on you.");
  expect(clear).toContain('<julius-face expression="pleased"');
  expect([...clear.matchAll(/<span class="stamp" aria-hidden="true">(\w+)<\/span>/g)].map(([, stamp]) => stamp))
    .toEqual(["Approved", "Seen", "Expired", "Cleared", "Kept"]);
  expect(clear).toContain("<strong>Approved category</strong> · Books");
  expect(clear).not.toContain('class="ticket');
});

test("a long category list keeps quick picks and lists the rest", () => {
  const names = ["Books", "Dining", "Fun", "Gas", "Gifts", "Groceries", "Home", "Travel"];
  const notes = new Map([["a", { spoken: null, categories: names, confidence: 0.92, suggested: "Books", ranked: true }]]);
  const html = renderInbox([], [entry("a", "uncategorized", "$5.00 at Shop on Nov 24 has no category.")], undefined, { notes });
  expect(html).toContain("Approve Books</button>");
  expect([...html.matchAll(/<button class="chip" name="category" value="([^"]+)"/g)].map(([, name]) => name)).toEqual(["Dining", "Fun", "Gas", "Gifts", "Groceries"]);
  expect([...html.matchAll(/<option value="([^"]+)">/g)].map(([, name]) => name)).toEqual(["Home", "Travel"]);
});
