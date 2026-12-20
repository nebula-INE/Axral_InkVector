import type { VectorDocument } from "./document";

export interface DocumentHistory {
  past: VectorDocument[];
  present: VectorDocument;
  future: VectorDocument[];
}

function bounded(entries: VectorDocument[], limit: number): VectorDocument[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 100;
  return entries.slice(-safeLimit);
}

export function createDocumentHistory(initial: VectorDocument): DocumentHistory {
  return { past: [], present: initial, future: [] };
}

export function commitDocumentHistory(history: DocumentHistory, next: VectorDocument, limit = 100): DocumentHistory {
  if (next === history.present) return history;
  return { past: bounded([...history.past, history.present], limit), present: next, future: [] };
}

export function recordGestureHistory(history: DocumentHistory, before: VectorDocument, limit = 100): DocumentHistory {
  if (before === history.present) return history;
  return { past: bounded([...history.past, before], limit), present: history.present, future: [] };
}

export function undoDocumentHistory(history: DocumentHistory): DocumentHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redoDocumentHistory(history: DocumentHistory, limit = 100): DocumentHistory {
  if (history.future.length === 0) return history;
  const [next, ...future] = history.future;
  return { past: bounded([...history.past, history.present], limit), present: next, future };
}
