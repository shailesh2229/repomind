import type { Message, Retrieval } from "@/lib/api";

/** A message in the UI: the API message plus live streaming state. */
export interface UiMessage extends Message {
  live?: {
    stage: string; // retrieving | generating | fallback | validating
    label: string;
    retrieval?: Retrieval;
    startedAt: number;
  };
}

export interface OpenTarget {
  path: string;
  from?: number;
  to?: number;
  key?: string; // citation key that opened it, for active styling
}
