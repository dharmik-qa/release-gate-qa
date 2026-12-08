/**
 * Knowledge-graph schema. Facts layer rather than overwrite: writing a new
 * fact about a node appends a row, and the reader resolves the winner by
 * provenance rank then recency. Nothing is ever lost, so drift is visible.
 */

export const PROVENANCE_RANK: Record<string, number> = {
  confirmed: 4, // a human or a passing oracle verified it
  observed: 3,  // we saw it in the DOM / on the wire
  declared: 2,  // a PRD, ticket or spec says so
  inferred: 1,  // we worked it out
};

export type NodeKind =
  | 'route' | 'element' | 'flow' | 'module'
  | 'persona' | 'ticket' | 'finding' | 'testcase';

export const DDL = `
CREATE TABLE IF NOT EXISTS node (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  engagement  TEXT NOT NULL,
  label       TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_node_kind ON node(engagement, kind);

-- Append-only. One row per assertion; never UPDATEd, never DELETEd.
CREATE TABLE IF NOT EXISTS fact (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id     TEXT NOT NULL REFERENCES node(id),
  key         TEXT NOT NULL,
  value       TEXT NOT NULL,
  provenance  TEXT NOT NULL,
  source      TEXT NOT NULL,
  confidence  REAL NOT NULL,
  run_id      TEXT,
  at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fact_node ON fact(node_id, key);

CREATE TABLE IF NOT EXISTS edge (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  src         TEXT NOT NULL REFERENCES node(id),
  dst         TEXT NOT NULL REFERENCES node(id),
  rel         TEXT NOT NULL,
  provenance  TEXT NOT NULL,
  source      TEXT NOT NULL,
  at          TEXT NOT NULL,
  UNIQUE(src, dst, rel)
);
CREATE INDEX IF NOT EXISTS idx_edge_src ON edge(src, rel);

-- How often a node has been seen across runs. Drives stability scoring.
CREATE TABLE IF NOT EXISTS sighting (
  node_id     TEXT NOT NULL REFERENCES node(id),
  run_id      TEXT NOT NULL,
  present     INTEGER NOT NULL,
  at          TEXT NOT NULL,
  PRIMARY KEY (node_id, run_id)
);
`;
