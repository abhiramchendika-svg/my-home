// Quote arithmetic in integer paise. Pure and deterministic.
import { invalid } from "@/server/errors";

export interface QuoteLineInput {
  description: string;
  quantity: number;
  unitPricePaise: number;
}

export interface QuoteTotals {
  items: (QuoteLineInput & { amountPaise: number })[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
}

export const MAX_QUOTE_TOTAL_PAISE = 10_00_000_00; // ₹10,00,000 sanity ceiling for a home repair

export function computeQuote(items: QuoteLineInput[], taxRateBps: number): QuoteTotals {
  if (items.length === 0) throw invalid("A quote needs at least one line item.");
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 2800) {
    throw invalid("Tax rate must be between 0% and 28%.");
  }
  const lines = items.map((item, i) => {
    if (!item.description.trim()) throw invalid(`Line ${i + 1}: description is required.`);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 999) {
      throw invalid(`Line ${i + 1}: quantity must be a whole number between 1 and 999.`);
    }
    if (!Number.isInteger(item.unitPricePaise) || item.unitPricePaise < 0) {
      throw invalid(`Line ${i + 1}: unit price must be zero or more.`);
    }
    return { ...item, description: item.description.trim(), amountPaise: item.quantity * item.unitPricePaise };
  });
  const subtotalPaise = lines.reduce((s, l) => s + l.amountPaise, 0);
  if (subtotalPaise <= 0) throw invalid("Quote total must be greater than ₹0. Mark the job as no-charge at review instead.");
  const taxPaise = Math.round((subtotalPaise * taxRateBps) / 10_000);
  const totalPaise = subtotalPaise + taxPaise;
  if (totalPaise > MAX_QUOTE_TOTAL_PAISE) throw invalid("Quote total exceeds the ₹10,00,000 limit for this desk.");
  return { items: lines, subtotalPaise, taxPaise, totalPaise };
}
