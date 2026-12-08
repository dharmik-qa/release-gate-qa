/**
 * SQLite-backed knowledge graph.
 *
 * `better-sqlite3` is a native module. If it is not installed the graph
 * degrades to a no-op rather than taking the whole run down — discovery and
 * execution do not depend on the graph being present.
 */

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Fact, Provenance } from '../contracts/index.ts';
import { DDL, PROVENANCE_RANK, type NodeKind } from './schema.ts';

export interface GraphNode {
  id: string;
  kind: NodeKind;
  engagement: string;
  label: string;
}

interface Db {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...a: unknown[]): unknown;
    get(...a: unknown[]): unknown;
    all(...a: unknown[]): unknown[];
  };
}

export class KnowledgeGraph {
  private db: Db | null = null;
  readonly available: boolean;

  private constructor(db: Db | null) {
    this.db = db;
    this.available = db !== null;
  }

  static async open(path: string): Promise<KnowledgeGraph> {
    try {
      mkdirSync(dirname(path), { recursive: true });
      const spec = 'better-sqlite3';
      const mod = (await import(/* @vite-ignore */ spec)) as { default?: unknown };
      const Ctor = (mod.default ?? mod) as unknown as new (p: string) => Db;
      const db = new Ctor(path);
      db.exec(DDL);
      return new KnowledgeGraph(db);
    } catch {
      // No native module — run without a graph rather than failing the run.
      return new KnowledgeGraph(null);
    }
  }

  upsertNode(n: GraphNode): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT INTO node (id, kind, engagement, label, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET label = excluded.label`,
    ).run(n.id, n.kind, n.engagement, n.label, new Date().toISOString());
  }

  /** Append a fact. Never overwrites — that is the whole point. */
  assert(nodeId: string, key: string, f: Fact<unknown>, runId?: string): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT INTO fact (node_id, key, value, provenance, source, confidence, run_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      nodeId, key, JSON.stringify(f.value), f.provenance,
      f.source, f.confidence, runId ?? null, f.at,
    );
  }

  /** Resolve the winning fact: highest provenance rank, then most recent. */
  resolve<T>(nodeId: string, key: string): Fact<T> | null {
    if (!this.db) return null;
    const rows = this.db.prepare(
      `SELECT value, provenance, source, confidence, at FROM fact
       WHERE node_id = ? AND key = ?`,
    ).all(nodeId, key) as Array<{
      value: string; provenance: string; source: string; confidence: number; at: string;
    }>;
    if (!rows.length) return null;
    rows.sort((a, b) => {
      const r = (PROVENANCE_RANK[b.provenance] ?? 0) - (PROVENANCE_RANK[a.provenance] ?? 0);
      return r !== 0 ? r : b.at.localeCompare(a.at);
    });
    const w = rows[0]!;
    return {
      value: JSON.parse(w.value) as T,
      provenance: w.provenance as Provenance,
      source: w.source,
      confidence: w.confidence,
      at: w.at,
    };
  }

  /** Every assertion for a key, newest first — the audit view. */
  history(nodeId: string, key: string): Array<Fact<unknown>> {
    if (!this.db) return [];
    const rows = this.db.prepare(
      `SELECT value, provenance, source, confidence, at FROM fact
       WHERE node_id = ? AND key = ? ORDER BY at DESC`,
    ).all(nodeId, key) as Array<{
      value: string; provenance: string; source: string; confidence: number; at: string;
    }>;
    return rows.map((r) => ({
      value: JSON.parse(r.value),
      provenance: r.provenance as Provenance,
      source: r.source,
      confidence: r.confidence,
      at: r.at,
    }));
  }

  link(src: string, dst: string, rel: string, provenance: Provenance, source: string): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT OR IGNORE INTO edge (src, dst, rel, provenance, source, at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(src, dst, rel, provenance, source, new Date().toISOString());
  }

  sight(nodeId: string, runId: string, present: boolean): void {
    if (!this.db) return;
    this.db.prepare(
      `INSERT OR REPLACE INTO sighting (node_id, run_id, present, at) VALUES (?, ?, ?, ?)`,
    ).run(nodeId, runId, present ? 1 : 0, new Date().toISOString());
  }

  /** 0..1 — how reliably this node shows up. Low scores mean flaky or gone. */
  stability(nodeId: string): number {
    if (!this.db) return 1;
    const row = this.db.prepare(
      `SELECT COUNT(*) AS n, SUM(present) AS seen FROM sighting WHERE node_id = ?`,
    ).get(nodeId) as { n: number; seen: number | null } | undefined;
    if (!row || !row.n) return 1;
    return (row.seen ?? 0) / row.n;
  }

  /** Nodes seen before but absent from this run — drift made visible. */
  drift(engagement: string, runId: string): GraphNode[] {
    if (!this.db) return [];
    return this.db.prepare(
      `SELECT n.id, n.kind, n.engagement, n.label FROM node n
       WHERE n.engagement = ?
         AND EXISTS (SELECT 1 FROM sighting s WHERE s.node_id = n.id AND s.present = 1)
         AND NOT EXISTS (SELECT 1 FROM sighting s WHERE s.node_id = n.id AND s.run_id = ? AND s.present = 1)`,
    ).all(engagement, runId) as GraphNode[];
  }

  nodes(engagement: string, kind?: NodeKind): GraphNode[] {
    if (!this.db) return [];
    return (kind
      ? this.db.prepare(`SELECT id, kind, engagement, label FROM node WHERE engagement = ? AND kind = ?`).all(engagement, kind)
      : this.db.prepare(`SELECT id, kind, engagement, label FROM node WHERE engagement = ?`).all(engagement)
    ) as GraphNode[];
  }
}
