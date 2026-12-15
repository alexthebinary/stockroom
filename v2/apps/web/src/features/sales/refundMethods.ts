export const REFUND_METHODS = [
  { value: "CARD", label: "Card" },
  { value: "WALLET", label: "Digital wallet" },
  { value: "BANK", label: "Bank transfer" },
  { value: "CHECK", label: "Check" },
  { value: "CASH", label: "Cash" },
];
export function canRecordRefund(amountCents: number, creditCents: number, method: string | null) {
  return amountCents > 0 && amountCents <= creditCents && Boolean(method);
}
export function refundPayload(amountCents: number, method: string | null, memo: string, actionId: string) {
  return { amountCents, method, memo: memo.trim() || null, actionId };
}
export const refundMethodLabel = (method: string) => REFUND_METHODS.find((item) => item.value === method)?.label ?? method;
