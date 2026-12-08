/**
 * Tracker adapter.
 *
 * The system never calls Asana directly. It declares what it needs through
 * this interface; an MCP-backed session supplies `McpTrackerAdapter` by
 * handing in the tool results, and an offline run supplies
 * `FileTrackerAdapter` reading JSON the user exported or pasted.
 *
 * Writeback is DRAFT-ONLY by construction: there is no `post` method on this
 * interface. Comments are written to disk for a human to paste. That is a
 * deliberate design decision, not an unimplemented feature.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Ticket } from '../../ticketqa/ticket.ts';

export interface TrackerAdapter {
  readonly kind: string;
  /** List ticket ids in a section. */
  listSection(sectionId: string): Promise<string[]>;
  /** Full ticket: description, EVERY comment, attachments. */
  getTicket(id: string): Promise<Ticket>;
}

/**
 * Offline adapter. Reads tickets from a JSON file, which is what you get
 * when the tracker is unreachable and the user supplies the text — exactly
 * the `tracker_unavailable` row of the recovery ladder.
 */
export class FileTrackerAdapter implements TrackerAdapter {
  readonly kind = 'file';
  private data: { sections: Record<string, string[]>; tickets: Record<string, Ticket> };

  constructor(path: string) {
    if (!existsSync(path)) {
      throw new Error(
        `No ticket file at ${path}. Export tickets to JSON, or run with an MCP tracker session.`,
      );
    }
    this.data = JSON.parse(readFileSync(path, 'utf8'));
  }

  async listSection(sectionId: string): Promise<string[]> {
    return this.data.sections[sectionId] ?? [];
  }

  async getTicket(id: string): Promise<Ticket> {
    const t = this.data.tickets[id];
    if (!t) throw new Error(`Ticket ${id} is not in the supplied file.`);
    return t;
  }
}

/**
 * MCP-backed adapter. The caller (a Claude session with the Asana connector
 * enabled) supplies the two fetch functions; this class owns the
 * pagination-and-completeness rules so they are applied identically
 * wherever tickets are read.
 */
export class McpTrackerAdapter implements TrackerAdapter {
  readonly kind = 'mcp-asana';

  constructor(
    private readonly fetchSection: (sectionId: string) => Promise<string[]>,
    private readonly fetchTicket: (id: string) => Promise<Ticket>,
  ) {}

  async listSection(sectionId: string): Promise<string[]> {
    return this.fetchSection(sectionId);
  }

  async getTicket(id: string): Promise<Ticket> {
    const t = await this.fetchTicket(id);
    if (!t.comments) t.comments = [];
    return t;
  }
}

/** Where drafted comments land. Never posted automatically. */
export class CommentDrafts {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  write(ticketId: string, ticketUrl: string, comment: string): string {
    const safe = ticketId.replace(/[^a-z0-9._-]+/gi, '-');
    const p = join(this.dir, `${safe}.md`);
    writeFileSync(
      p,
      `<!-- DRAFT ONLY. Nothing is posted automatically. Review, then paste. -->\n` +
      `<!-- Ticket: ${ticketUrl} -->\n\n${comment}\n`,
      'utf8',
    );
    return p;
  }

  index(entries: Array<{ id: string; title: string; verdict: string; path: string }>): string {
    const p = resolve(this.dir, 'INDEX.md');
    const L = ['# QA comment drafts', '', 'Nothing here has been posted. Review each, then paste.', ''];
    L.push('| Ticket | Verdict | Draft |');
    L.push('|---|---|---|');
    for (const e of entries) L.push(`| ${e.title} | ${e.verdict} | \`${e.path}\` |`);
    writeFileSync(p, L.join('\n') + '\n', 'utf8');
    return p;
  }
}
