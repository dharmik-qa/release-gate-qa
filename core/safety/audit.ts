/**
 * Append-only audit trail. Every denied action, every production read, and
 * every destructive-tier request is written here before it is allowed to
 * proceed. The file is append-only by convention and by API: there is no
 * function in this module that rewrites or truncates it.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { redact } from './redact.ts';

export type AuditEvent =
  | { type: 'url_denied'; url: string; reason: string }
  | { type: 'prod_read'; url: string; reason: string }
  | { type: 'destructive_blocked'; target: string; reason: string }
  | { type: 'destructive_approved'; target: string; approver: string }
  | { type: 'signoff'; denylistHash: string; approver: string }
  | { type: 'fixture_created'; id: string; engagement: string }
  | { type: 'fixture_cleaned'; id: string; outcome: string }
  | { type: 'rate_limit'; detail: string }
  | { type: 'kill_switch'; detail: string };

export class AuditTrail {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  record(event: AuditEvent & { runId?: string }): void {
    const line = JSON.stringify({ at: new Date().toISOString(), ...event });
    appendFileSync(this.path, redact(line) + '\n', 'utf8');
  }
}
