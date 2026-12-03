import type { SbeDocument } from './types';
import { parseSbeDocument } from './schema';
import { createWtFemalePreset } from './preset';

export function cloneDoc(doc: SbeDocument): SbeDocument {
  return structuredClone(doc);
}

export interface DocumentHistory {
  past: SbeDocument[];
  present: SbeDocument;
  future: SbeDocument[];
}

export const MAX_UNDO_STEPS = 80;

export function createDocumentHistory(initial?: SbeDocument): DocumentHistory {
  return {
    past: [],
    present: initial ? cloneDoc(initial) : createWtFemalePreset(),
    future: [],
  };
}

export function commitDocument(
  history: DocumentHistory,
  next: SbeDocument
): DocumentHistory {
  const past = [...history.past, history.present];
  if (past.length > MAX_UNDO_STEPS) {
    past.shift();
  }
  return {
    past,
    present: cloneDoc(next),
    future: [],
  };
}

export function replacePresentDocument(
  history: DocumentHistory,
  next: SbeDocument
): DocumentHistory {
  return {
    ...history,
    present: cloneDoc(next),
  };
}

export function undoDocument(history: DocumentHistory): DocumentHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoDocument(history: DocumentHistory): DocumentHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function serializeSbeDocument(doc: SbeDocument): string {
  return JSON.stringify(doc, null, 2);
}

export function deserializeSbeDocument(jsonText: string): SbeDocument {
  const raw = JSON.parse(jsonText);
  return parseSbeDocument(raw);
}
