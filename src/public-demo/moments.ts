import type { BudgetSnapshot } from "@julius-money/core";
import { momentsDue, OutreachLog, type Moment, type MomentKind, type MomentSources } from "../outreach";
import { sampleMonth } from "./sample-month";

function moment(kind: MomentKind, today: string, budget: BudgetSnapshot, sources: Pick<MomentSources, "notices" | "open">): Moment {
  const log = new OutreachLog(":memory:");
  try {
    const found = momentsDue({ today, hour: 12 }, { ...sources, budget, personId: "visitor", sourceId: "sample" }, log)
      .find((item) => item.kind === kind);
    if (!found) throw new Error(`The sample month has no ${kind} moment.`);
    return found;
  } finally {
    log.close();
  }
}

/** What Julius would say on the sample month's last day, from the rules that send it. */
export function monthEndMoment(): Moment {
  return moment("month-end", sampleMonth.closingDate, sampleMonth.closing, { notices: [], open: [] });
}

/** The alert on the day before HBO renews, if its check-in is still open. */
export function lastCallMoment(card: { key: string; text: string }): Moment {
  const { renewal, snapshot } = sampleMonth;
  const dayBefore = new Date(Date.parse(`${renewal.renewalDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return moment("last-call", dayBefore, snapshot, { notices: [renewal], open: [{ id: "hbo", ...card }] });
}
