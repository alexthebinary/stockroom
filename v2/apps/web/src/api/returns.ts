import { ApiError, get, post } from "../lib/api";
import type { IssueVendorReturnLine, PendingReturns, ReceiveReturnLine } from "../lib/types";

const emptyPending = (): PendingReturns => ({ customerReturns: [], vendorReturns: [] });

/** Lists posted returns that still need a warehouse document. An unexpected body, or a missing route, counts as none. */
export async function loadPendingReturns(): Promise<PendingReturns> {
  let data: unknown;
  try {
    data = await get<unknown>("/returns/pending");
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return emptyPending();
    throw error;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return emptyPending();
  const body = data as Partial<PendingReturns>;
  return {
    customerReturns: Array.isArray(body.customerReturns) ? body.customerReturns : [],
    vendorReturns: Array.isArray(body.vendorReturns) ? body.vendorReturns : [],
  };
}

/** Warehouse receipt for a posted customer return. Writes no journal entry. */
export function receiveCustomerReturn(returnId: number, lines: ReceiveReturnLine[]) {
  return post<{ number: string }>(`/sales-returns/${returnId}/receive`, { lines });
}

/** Warehouse issue for a posted vendor return of received goods. Writes no journal entry. */
export function issueVendorReturn(creditId: number, lines: IssueVendorReturnLine[]) {
  return post<{ number: string }>(`/vendor-credits/${creditId}/issue`, { lines });
}
