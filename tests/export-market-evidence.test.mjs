// The market evidence bundle exporter: contract, determinism and research boundary.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
require('../scripts/lib/evidence-intel-load.cjs').loadEvidenceIntel();
const G = globalThis, dir = mkdtempSync(join(tmpdir(), 'naft-market-export-'));
function run(name) { execFileSync(process.execPath, ['scripts/export-market-evidence.mjs', '--claims', '6', '--out', join(dir, name + '.json'), '--pins', join(dir, name + '.pins.json')], {stdio: 'pipe'}); return readFileSync(join(dir, name + '.json'), 'utf8'); }
let passed = 0;
const ok = (v, label) => { assert.ok(v, label); passed++; };
const a = run('a'), b = run('b'), bundle = JSON.parse(a), pins = JSON.parse(readFileSync(join(dir, 'a.pins.json'), 'utf8'));
ok(a === b, 'export is deterministic');
ok(bundle.schema === 'naft-market-evidence-bundle/1' && bundle.claim_count === 6 && bundle.packages.length === 6, 'bundle shape');
ok(bundle.boundary.formal_certification === false && bundle.boundary.certified_result === null && bundle.boundary.credits_issued === 0, 'research boundary');
for (const p of bundle.packages.concat(bundle.successors)) {
  const e = p.envelope;
  ok(Object.keys(e).sort().join() === 'document,package_hash' && e.package_hash === G.hashObject(e.document), 'envelope hash is SHA-256 of canonical document: ' + p.claim_id);
  ok(e.document.calculation.result === null && e.document.formal_certification === false, 'no certified result: ' + p.claim_id);
  ok(e.document.provenance_graph_reference === G.hashObject(e.document.provenance_graph), 'graph reference: ' + p.claim_id);
}
for (const s of bundle.successors) ok(s.envelope.document.provenance_graph.edges.some(x => x.type === 'supersedes' && x.from === 'package:' + s.supersedes), 'successor links its predecessor: ' + s.claim_id);
const method = bundle.impact_events.find(e => e.type === 'METHODOLOGY_CHANGED');
const legacy = G.analyzeImpact(bundle.packages.map(p => G.syntheticClaim(p.claim_id, ['standard', 'standard', 'intensive', 'intensive_complete'][Number(p.claim_id.slice(-4)) - 1 & 3])), method.change);
ok(JSON.stringify(method.claims.map(c => [c.claim_id, c.requires_reverification])) === JSON.stringify(legacy.claims.map(c => [c.claim_id, c.requires_reverification])), 'methodology event equals analyzeImpact');
ok(method.claims.some(c => c.classification === 'SEMANTIC_CHANGE') && method.claims.some(c => c.classification === 'PROVENANCE_ONLY'), 'methodology event distinguishes semantic and provenance-only changes');
const revoked = bundle.impact_events.find(e => e.type === 'EVIDENCE_REVOKED');
ok(revoked.claims.length === 1 && revoked.claims[0].status_after === 'EVIDENCE_REQUIRED', 'revocation affects exactly one Claim and blocks it');
ok(pins.packages.length === bundle.packages.length + bundle.successors.length && pins.bundle_sha256 === G.hashObject(bundle), 'pins cover every envelope and the bundle');
ok(/^[0-9a-f]{40}$|^UNKNOWN$/.test(bundle.source_commit), 'source commit recorded');
console.log('EXPORT MARKET EVIDENCE RESULT: ' + passed + ' passed, 0 failed');
