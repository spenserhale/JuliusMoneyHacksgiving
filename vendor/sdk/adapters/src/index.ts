import type { RenewalNotice } from "@julius-money/core";

/** A renewal source configured for one account. */
export interface RenewalSource {
  /** Identifies this connection across runs and namespaces its occurrence IDs. */
  readonly sourceId: string;
  readUpcoming(): Promise<readonly RenewalNotice[]>;
}

export interface RenewalCheckInPrompt {
  readonly key: string;
  readonly personId: string;
  readonly text: string;
}

export interface RenewalCheckInDecision {
  readonly key: string;
  readonly personId: string;
  readonly decision: "keep";
}

/** Delivers a prompt and maps a channel-specific reply back to it. */
export interface RenewalMessenger<Reply> {
  deliver(prompt: RenewalCheckInPrompt): Promise<void>;
  /** Return a decision only when the sender and original prompt both match. */
  correlateDecision(reply: Reply): Promise<RenewalCheckInDecision | undefined>;
}
