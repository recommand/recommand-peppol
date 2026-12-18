type Totals = {
  taxInclusiveAmount?: string | number | null;
  payableAmount?: string | number | null;
} | null | undefined;

/**
 * The amounts an email shows for a billing document: its total including VAT, and
 * what is still to be paid when that differs, as it does for a prepaid invoice.
 */
export function emailAmounts(totals: Totals): { amount?: string; amountDue?: string } {
  const total = totals?.taxInclusiveAmount ?? totals?.payableAmount;
  const payable = totals?.payableAmount;
  const differs = total != null && payable != null && Number(payable) !== Number(total);
  return {
    amount: total?.toString(),
    amountDue: differs ? payable.toString() : undefined,
  };
}
