import { parseSmartAmount } from './amountParser';
import { dateToTimestamp, parseFlexibleDate } from './utils';

export type ParsedQuickEntryDraft = {
  id: string;
  amount: number;
  categoryId: string;
  date: string;
  timestamp: number;
  note: string;
  needsReview: boolean;
};

type ParseQuickEntryOptions = {
  userId: string;
  defaultDate: string;
  defaultCategoryId: string;
  resolveCategoryId: (note: string) => string;
  baseDate?: Date;
};

const normalizeText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

const removeMatchedText = (value: string, pattern: RegExp) => value
  .replace(pattern, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const extractDateFromNote = (rawNote: string, defaultDate: string, baseDate = new Date()) => {
  let note = rawNote.trim();
  const explicitDate = note.match(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/);
  if (explicitDate) {
    const parsed = parseFlexibleDate(explicitDate[0], baseDate);
    if (parsed) {
      return {
        date: parsed,
        note: removeMatchedText(note, new RegExp(explicitDate[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
      };
    }
  }

  const normalized = normalizeText(note);
  if (/\b(hom qua|yesterday|qua)\b/.test(normalized)) {
    return {
      date: parseFlexibleDate('hom qua', baseDate) || defaultDate,
      note: removeMatchedText(note, /\b(h[oô]m\s+qua|yesterday|qua)\b/gi),
    };
  }

  if (/\b(hom nay|today|nay)\b/.test(normalized)) {
    return {
      date: parseFlexibleDate('hom nay', baseDate) || defaultDate,
      note: removeMatchedText(note, /\b(h[oô]m\s+nay|today|nay)\b/gi),
    };
  }

  return { date: defaultDate, note };
};

const findAmountPrefix = (line: string) => {
  const parts = line.trim().split(/\s+/);
  let best: { amount: number; rest: string; tokenCount: number } | null = null;

  for (let index = 1; index <= Math.min(parts.length, 8); index += 1) {
    const prefix = parts.slice(0, index).join(' ');
    const amount = parseSmartAmount(prefix);
    if (amount > 0) {
      best = {
        amount,
        rest: parts.slice(index).join(' '),
        tokenCount: index,
      };
    }
  }

  return best;
};

export function parseQuickEntryLine(line: string, options: ParseQuickEntryOptions): ParsedQuickEntryDraft | null {
  const raw = line.trim();
  if (!raw) return null;

  const amountPrefix = findAmountPrefix(raw);
  const amount = amountPrefix?.amount || 0;
  const noteSource = amountPrefix ? amountPrefix.rest : raw;
  const { date, note } = extractDateFromNote(noteSource, options.defaultDate, options.baseDate);
  const suggestedCategoryId = note.trim() ? options.resolveCategoryId(note) : '';
  const categoryId = suggestedCategoryId || options.defaultCategoryId;

  return {
    id: crypto.randomUUID(),
    amount,
    categoryId,
    date,
    timestamp: dateToTimestamp(date),
    note: note.trim(),
    needsReview: amount <= 0 || !categoryId || !note.trim() || !amountPrefix,
  };
}

export function parseQuickEntryLines(text: string, options: ParseQuickEntryOptions) {
  return text
    .split(/\r?\n/)
    .map(line => parseQuickEntryLine(line, options))
    .filter((item): item is ParsedQuickEntryDraft => Boolean(item));
}

export function looksLikeMultilineQuickEntry(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  return lines.some(line => Boolean(findAmountPrefix(line)));
}
