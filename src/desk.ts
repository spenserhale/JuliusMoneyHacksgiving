import type { Approval, Approvals } from "./approvals";
import { categoryChange, keptResult, type ChangeWriter } from "./changes";
import type { Inbox } from "./inbox";
import type { JobQueue } from "./queue";
import type { Register } from "./register";
import type { AgentMessage } from "./brain";
import type { AgentOutcome } from "./agent";
import type { RunLog } from "./runs";

export const applyJob = "apply-change";
const answerWithinMs = 7 * 86_400_000;

interface DeskOptions {
  approvals: Approvals;
  queue: JobQueue;
  runs: RunLog<AgentMessage, AgentOutcome>;
  inbox: Inbox;
  personId: string;
  writer: ChangeWriter;
  readRegister(): Promise<Register>;
  /** Starts the worker once a change is queued. */
  kick(): void;
  /** Tells the owner what happened. `late` means it did not finish while they were looking. */
  notify(approval: Approval, result: string, late: boolean): Promise<void>;
}

/** Where a change becomes real: the owner answers here, and only an answered yes reaches a writer. */
export function createDesk({ approvals, queue, runs, inbox, personId, writer, readRegister, kick, notify }: DeskOptions) {
  function decide(id: string, approved: boolean, by: string): Approval | undefined {
    const decided = approvals.decide(id, approved, by, (approval) => {
      if (approved) queue.enqueue(applyJob, `apply:${approval.id}`, { approvalId: approval.id });
    });
    if (decided && !approved && decided.runId) {
      runs.settle(decided.runId, "owner said no", decided.text, approvals.waitingFor(decided.runId) > 0);
    }
    if (decided && approved) kick();
    return decided;
  }

  async function ask(cardId: string, category: string): Promise<Approval | undefined> {
    const purchaseId = inbox.purchaseId(personId, cardId);
    const { budget } = await readRegister();
    const proposal = budget && purchaseId ? categoryChange(budget, purchaseId, category) : undefined;
    return proposal && approvals.propose(`card:${cardId}`, proposal.change, proposal.text);
  }

  async function settle(approval: Approval, applied: boolean, result: string, late: boolean): Promise<void> {
    approvals.settle(approval.id, applied ? "applied" : "refused", result);
    if (approval.runId) {
      runs.settle(approval.runId, applied ? "change made" : "change refused", result, approvals.waitingFor(approval.runId) > 0);
    }
    await notify(approval, result, late);
  }

  return {
    get: (id: string) => approvals.get(id),
    decide,
    /** Asks about a category that a model picked for a card. */
    ask,
    /** The owner named this category themselves, so their choice is the approval. */
    async file(cardId: string, category: string, by: string): Promise<boolean> {
      const approval = await ask(cardId, category);
      return Boolean(approval && decide(approval.id, true, by));
    },
    /** Makes one approved change. Safe to repeat after an interruption. */
    async apply(payload: unknown, late: boolean): Promise<void> {
      const id = (payload as { approvalId?: unknown } | null)?.approvalId;
      const approval = typeof id === "string" ? approvals.get(id) : undefined;
      if (!approval) return;
      if (approval.status === "applied" || approval.status === "refused") {
        // The change settled but the message may not have been sent.
        return notify(approval, approval.result ?? "", late);
      }
      if (approval.status !== "approved") return;
      const { change } = approval;
      if (change.kind === "keep") {
        const decision = await inbox.correlateDecision({ id: change.cardId, personId });
        if (decision) inbox.keep(decision);
        return settle(approval, Boolean(decision), decision ? keptResult(change.service) : "That renewal is no longer here.", late);
      }
      const result = await writer.apply(change, {
        plan: approval.plan,
        save: (plan) => approvals.savePlan(approval.id, plan),
      }, approval.id);
      await settle(approval, result.applied, result.text, late);
    },
    /** A change that failed every attempt. The owner hears it did not finish. */
    async abandon(payload: unknown): Promise<void> {
      const id = (payload as { approvalId?: unknown } | null)?.approvalId;
      const approval = typeof id === "string" ? approvals.get(id) : undefined;
      if (approval?.status !== "approved") return;
      await settle(approval, false, "I could not confirm that change. Check it in your budget before you ask me again.", true);
    },
    expire(): void {
      for (const approval of approvals.expire(answerWithinMs)) {
        if (approval.runId) runs.settle(approval.runId, "nobody answered", approval.text, approvals.waitingFor(approval.runId) > 0);
      }
    },
  };
}

export type Desk = ReturnType<typeof createDesk>;
