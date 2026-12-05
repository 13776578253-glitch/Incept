import 'server-only';
import { collectCodexEvents, type CodexSourcePolicy } from './codex';
import { collectGeminiEvents } from './gemini';
import { collectAntigravityEvents } from './antigravity';
import { collectClaudeEvents } from './claude';
import { collectOpenCodeEvents } from './opencode-usage';
import { collectZCodeEvents } from './zcode';
import { collectDeepSeekHarnessEvents } from './deepseek-harness';
import { collectKimiCodeEvents } from './kimi-code';
import { normalizeFile } from './common';

export function collectNativeAgentEvents(home: string, codexPolicy: CodexSourcePolicy = {}) {
  const codex = collectCodexEvents(home, codexPolicy);
  const gemini = collectGeminiEvents(home);
  const harness = collectDeepSeekHarnessEvents(home);
  const native = [
    collectAntigravityEvents(home),
    collectClaudeEvents(home),
    collectOpenCodeEvents(home),
    collectZCodeEvents(home),
    harness,
    collectKimiCodeEvents(home),
  ];
  const coveredSessions = new Set(native.flatMap(result => [...result.coveredSessions]));
  for (const event of [...codex.events, ...gemini.events]) {
    coveredSessions.add(event.sourceId + ':' + event.sessionId);
  }
  const parsedFiles = new Set([...codex.parsedFiles, ...gemini.parsedFiles].map(normalizeFile));
  for (const result of native) {
    for (const path of result.parsedFiles) parsedFiles.add(path);
  }

  return {
    events: [...codex.events, ...gemini.events, ...native.flatMap(result => result.events)],
    coveredSessions,
    parsedFiles,
    sessionIntegrity: codex.sessionIntegrity,
    independentUsage: codex.independentUsage,
    sessionReadIssues: native.flatMap(result => result.sessionReadIssues),
    harnessDiagnostics: harness.diagnostics,
    errors: [...codex.errors, ...gemini.errors, ...native.flatMap(result => result.errors)],
    latestMtimeMs: Math.max(codex.latestMtimeMs, gemini.latestMtimeMs, ...native.map(result => result.latestMtimeMs)),
  };
}
