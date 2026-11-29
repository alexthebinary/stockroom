import { createContext, useContext } from "react";

/** Where a page's header actions sit. The shell docks them on the section row when that row is open. */
export type PageActions = { dock: boolean; host: HTMLElement | null };

const PageActionsContext = createContext<PageActions>({ dock: false, host: null });

export const PageActionsProvider = PageActionsContext.Provider;

export function usePageActions() {
  return useContext(PageActionsContext);
}
