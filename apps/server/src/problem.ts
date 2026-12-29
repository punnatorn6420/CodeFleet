import type { FailReason } from '@adm/shared';
import { redact } from './redact.ts';

/** Something the user can understand and act on; becomes an answer with this status. */
export class Problem extends Error {
  readonly status: number;
  /** When it ends a run: why. */
  readonly reason: FailReason;
  constructor(status: number, message: string, reason: FailReason = 'NOT_READY') {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}
export const messageOf = (error: unknown) => redact(error instanceof Error ? error.message : String(error));
