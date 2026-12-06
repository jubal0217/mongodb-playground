#!/usr/bin/env node
// Fails when a commit message, the PR title or the PR body carries AI attribution.
// Env: BASE_SHA, HEAD_SHA, PR_TITLE, PR_BODY. With no env set, checks the last commit.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const AI_TOOLS =
  'claude|anthropic|chatgpt|openai|gpt-?\\d*|copilot|gemini|codex|cursor|devin|llm|ai assistant|ai';

// Keep every pattern here. Matching is case-insensitive.
export const PATTERNS = [
  {
    name: 'Co-authored-by trailer naming an AI assistant',
    re: new RegExp(`^\\s*co-authored-by:.*\\b(${AI_TOOLS})\\b`, 'im'),
  },
  {
    name: 'Co-authored-by trailer with an AI vendor address',
    re: /^\s*co-authored-by:.*@(\w+\.)*(anthropic|openai)\.com/im,
  },
  {
    name: '"Generated with" an AI tool',
    re: new RegExp(`generated\\s+(with|by|using)\\b.{0,40}\\b(${AI_TOOLS})\\b`, 'i'),
  },
  { name: 'Robot emoji', re: /\u{1F916}/u },
  { name: '"AI-generated"', re: /\bai[- ]generated\b/i },
  {
    name: '"Written by" an AI tool',
    re: new RegExp(`written\\s+by\\s+(an?\\s+)?(${AI_TOOLS})\\b`, 'i'),
  },
  { name: 'claude.ai session link', re: /claude\.ai\/(code\/)?session/i },
];

export function findHits(label, text) {
  if (!text) return [];
  const hits = [];
  for (const { name, re } of PATTERNS) {
    const m = text.match(re);
    if (m) hits.push(`${label}: ${name}: "${m[0].trim().slice(0, 100)}"`);
  }
  return hits;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

export function commitMessages(base, head) {
  const range = base && head ? [`${base}..${head}`] : ['-1'];
  const raw = git(['log', '--format=%H%x00%B%x01', ...range]);
  return raw
    .split('\x01')
    .map((s) => s.replace(/^\n+/, ''))
    .filter(Boolean)
    .map((entry) => {
      const [sha, ...rest] = entry.split('\x00');
      return { sha: sha.trim(), message: rest.join('\x00') };
    });
}

export function run(env = process.env) {
  const hits = [];
  for (const { sha, message } of commitMessages(env.BASE_SHA, env.HEAD_SHA)) {
    hits.push(...findHits(`commit ${sha.slice(0, 7)}`, message));
  }
  hits.push(...findHits('PR title', env.PR_TITLE));
  hits.push(...findHits('PR body', env.PR_BODY));
  return hits;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const hits = run();
  if (hits.length > 0) {
    console.error('AI attribution found:');
    for (const h of hits) console.error(`  ${h}`);
    console.error('Remove it and try again. See CONTRIBUTING.md.');
    process.exit(1);
  }
  console.log('No AI attribution found.');
}
