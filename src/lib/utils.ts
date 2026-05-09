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

export function parseAmount(input: string): number {
  if (!input) return 0;
  
  const normalized = input.toLowerCase().trim().replace(/\s/g, '');
  
  if (normalized.endsWith('k')) {
    const value = parseFloat(normalized.slice(0, -1).replace(',', '.'));
    if (!isNaN(value)) {
      return value * 1000;
    }
  }

  const value = parseFloat(normalized.replace(/[.,]/g, ''));
  return isNaN(value) ? 0 : value;
}
