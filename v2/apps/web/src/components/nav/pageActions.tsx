import { createContext, useContext } from "react";

/** Where a page's title and actions sit. Actions dock beside the title when the section has folder tabs. */
export type PageActions = { dock: boolean; host: HTMLElement | null; titleHost: HTMLElement | null };

const PageActionsContext = createContext<PageActions>({ dock: false, host: null, titleHost: null });

export const PageActionsProvider = PageActionsContext.Provider;

export function usePageActions() {
  return useContext(PageActionsContext);
}
