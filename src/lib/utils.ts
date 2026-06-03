import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    minimumFractionDigits: 0,
  }).format(amount).replace(/,/g, '.'); // Ensure dot separator for thousands if Intl behaves weirdly, though vi-VN should be dot by default.
}

export function getSingleLineCurrencyTextClass(value: string) {
  const length = value.replace(/\s/g, '').length;
  if (length >= 22) return 'text-[0.72rem] sm:text-sm';
  if (length >= 18) return 'text-[0.82rem] sm:text-base';
  if (length >= 15) return 'text-sm sm:text-lg';
  if (length >= 12) return 'text-base sm:text-xl';
  return 'text-xl sm:text-2xl';
}

export function parseAmount(input: string): number {
  if (!input) return 0;
  
  const normalized = input.toLowerCase().trim();
  
  const match = normalized.match(/([\d.,]+)\s*(k)?/);
  if (match) {
    let numStr = match[1];
    const hasK = match[2] === 'k';
    
    if (hasK) {
       numStr = numStr.replace(',', '.');
       const value = parseFloat(numStr);
       if (!isNaN(value)) {
         return value * 1000;
       }
    } else {
       const value = parseFloat(numStr.replace(/[.,]/g, ''));
       if (!isNaN(value)) return value;
    }
  }

  const fallback = parseFloat(normalized.replace(/[.,]/g, ''));
  return isNaN(fallback) ? 0 : fallback;
}

export function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isValidDateParts(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function parseFlexibleDate(input: string, baseDate = new Date()): string | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  if (['today', 'hom nay', 'hôm nay'].includes(raw)) {
    return toIsoDate(baseDate);
  }

  if (['yesterday', 'hom qua', 'hôm qua'].includes(raw)) {
    const date = new Date(baseDate);
    date.setDate(date.getDate() - 1);
    return toIsoDate(date);
  }

  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch.map(Number);
    return isValidDateParts(year, month, day) ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null;
  }

  const slashMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    let year = slashMatch[3] ? Number(slashMatch[3]) : baseDate.getFullYear();
    if (year < 100) year += 2000;
    return isValidDateParts(year, month, day) ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null;
  }

  return null;
}

export function dateToTimestamp(date: string, time = '00:00:00') {
  return new Date(`${date}T${time}`).getTime();
}
