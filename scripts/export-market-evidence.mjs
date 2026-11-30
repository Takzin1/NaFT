#!/usr/bin/env node
/**
 * Export a research evidence bundle for the NaFT Market sandbox (offline, read-only hand-off).
 *
 *   node scripts/export-market-evidence.mjs --claims 8 --out bundle.json --pins pins.json
 *
 * Contents: Compiler Package Envelopes ({package_hash, document}) for synthetic Claims under
 * NAFT-SYNTHETIC@1, NaFT's own impact analysis of the synthetic v1 -> v2 transition
 * (analyzeImpact) with successor envelopes, an evidence withdrawal analysed by the
 * Evidence Intelligence engine, and an evidence replacement successor.
 *
 * Boundaries: synthetic Claims only; no certified quantity (calculation.result stays null);
 * envelopes are research packages, not credits; the market must pin hashes through its own
 * reviewed trust path. Deterministic for a given source commit and arguments.
 */
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';

const require = createRequire(import.meta.url);
require('./lib/evidence-intel-load.cjs').loadEvidenceIntel();
const G = globalThis;

function arg(name, fallback) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; }
const count = Number(arg('--claims', '8'));
if (!Number.isInteger(count) || count < 3 || count > 5000) throw new Error('EXPORT_CLAIMS_RANGE_3_TO_5000');

function sourceCommit() {
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'src', 'scripts'], {encoding: 'utf8'}).trim().length > 0;
    return {commit, dirty};
  } catch { return {commit: 'UNKNOWN', dirty: true}; }
}
const variants = ['standard', 'standard', 'intensive', 'intensive_complete'];
const claims = Array.from({length: count}, (_, i) => G.syntheticClaim('NFTM-CLM-' + String(i + 1).padStart(4, '0'), variants[i % variants.length]));
const v1 = G.COMPILER_REGISTRY['NAFT-SYNTHETIC@1'], v2 = G.COMPILER_REGISTRY['NAFT-SYNTHETIC@2'];
function envelope(input, pack, options) {
  const pkg = G.compileEvidence(input, pack, options);
  return JSON.parse(G.exportCompilerPackage(pkg, input, pack, options));
}
const packages = claims.map(c => ({claim_id: c.activity.id, methodology_key: G.compilerKey(c.activity), envelope: envelope(c, v1)}));
const byClaim = new Map(packages.map(p => [p.claim_id, p]));

// 1. Methodology transition analysed by NaFT's selective analyzer.
const change = {type: 'methodology', old_key: 'NAFT-SYNTHETIC@1', new_key: 'NAFT-SYNTHETIC@2'};
const impact = G.analyzeImpact(claims, change);
const successors = [];
const methodologyRows = impact.claims.map(row => {
  let successor = null;
  if (row.potentially_affected) {
    const options = {supersedes: row.previous_package_hash};
    successor = {claim_id: row.claim_id, methodology_key: 'NAFT-SYNTHETIC@2', supersedes: row.previous_package_hash, envelope: envelope(row.next_input, row.next_pack, options)};
    successors.push(successor);
  }
  return {claim_id: row.claim_id, previous_package_hash: row.previous_package_hash,
    classification: row.requires_reverification ? 'SEMANTIC_CHANGE' : row.previous_package_stale ? 'PROVENANCE_ONLY' : 'UNAFFECTED',
    requires_reverification: row.requires_reverification, previous_package_stale: row.previous_package_stale,
    status_after: successor ? successor.envelope.document.evaluation.status : null, successor_package_hash: successor ? successor.envelope.package_hash : null};
});

// 2. Evidence withdrawal analysed by the Evidence Intelligence engine (node-level).
const target = claims[0], ctx = G.eiDefaultContext(), state = G.eiBuild([target], ctx);
const withdrawn = G.eiApplyChange(state, {type: 'evidence_withdraw', activity_id: target.activity.id, evidence_id: target.evidence[0].id}, ctx);
const revocationRows = withdrawn.delta.claims.map(r => ({claim_id: r.claim_id, previous_package_hash: byClaim.get(r.claim_id).envelope.package_hash,
  classification: r.classification, status_after: r.status_after, revoked_evidence_ids: [target.evidence[0].id], successor_package_hash: null}));

// 3. Replacement evidence for the same Claim: a successor package that is complete again.
const replaced = structuredClone(target), replacement = replaced.evidence[0];
replacement.content = JSON.stringify({provenance: 'synthetic', claim: target.activity.id, category: replacement.category, observation: 'engineering fixture', revision: 2});
replacement.expected_hash = G.digestText(replacement.content);
const replacementSuccessor = {claim_id: target.activity.id, methodology_key: 'NAFT-SYNTHETIC@1', supersedes: byClaim.get(target.activity.id).envelope.package_hash,
  envelope: envelope(replaced, v1, {supersedes: byClaim.get(target.activity.id).envelope.package_hash})};
successors.push(replacementSuccessor);

const source = sourceCommit();
const bundle = {
  schema: 'naft-market-evidence-bundle/1',
  source_repository: 'Takzin1/NaFT', source_commit: source.commit, source_tree_dirty: source.dirty,
  generator: 'scripts/export-market-evidence.mjs', compiler_schema: 'naft-evidence-compiler-package-1', claim_count: count,
  boundary: {synthetic_only: true, formal_certification: false, certified_result: null, credits_issued: 0,
    statement: 'Research evidence packages for a market sandbox. Hash consistency is not authenticity, scientific validity or legal rights.'},
  packages, successors,
  impact_events: [
    {event_id: 'naft-export-0001', sequence: 1, type: 'METHODOLOGY_CHANGED', change, analysis: 'analyzeImpact', claims: methodologyRows},
    {event_id: 'naft-export-0002', sequence: 2, type: 'EVIDENCE_REVOKED', change: {type: 'evidence_withdraw', activity_id: target.activity.id, evidence_id: target.evidence[0].id},
      analysis: 'eiApplyChange', claims: revocationRows},
    {event_id: 'naft-export-0003', sequence: 3, type: 'EVIDENCE_UPDATED', change: {type: 'evidence', activity_id: target.activity.id, evidence_id: replacement.id},
      analysis: 'compileEvidence-successor', claims: [{claim_id: target.activity.id, previous_package_hash: replacementSuccessor.supersedes, classification: 'SEMANTIC_CHANGE',
        status_after: replacementSuccessor.envelope.document.evaluation.status, successor_package_hash: replacementSuccessor.envelope.package_hash}]}
  ]
};
const text = JSON.stringify(bundle);
const bundleHash = G.digestText(G.canonicalize(bundle));
const outPath = arg('--out'), pinsPath = arg('--pins');
if (outPath) writeFileSync(outPath, text + '\n'); else process.stdout.write(text + '\n');
if (pinsPath) {
  const pins = {schema: 'nftm-trusted-evidence-pins/1', source_repository: bundle.source_repository, source_commit: bundle.source_commit, bundle_sha256: bundleHash,
    note: 'Produced by the same export run. A reviewer must confirm these values through an independent channel before trusting them.',
    packages: packages.concat(successors).map(p => ({package_hash: p.envelope.package_hash, claim_id: p.claim_id, methodology_key: p.methodology_key}))};
  writeFileSync(pinsPath, JSON.stringify(pins, null, 2) + '\n');
}
if (outPath) process.stderr.write(JSON.stringify({claims: count, packages: packages.length, successors: successors.length, bundle_sha256: bundleHash, source_commit: source.commit, dirty: source.dirty}) + '\n');
