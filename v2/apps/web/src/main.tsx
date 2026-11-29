import "@fontsource-variable/funnel-sans";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "./theme.css";
import "./components/cards.css";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { watchCompanyChanges } from "./lib/api";
import { watchProblems } from "./lib/diagnostics";
import { watchDom } from "./lib/domPolish";
import { ProfileProvider } from "./lib/profile";
import { cssVariablesResolver, theme } from "./theme";

watchProblems();
watchDom();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => count < 1 && !/not found|forbidden|unauthori/i.test(error instanceof Error ? error.message : ""), staleTime: 5_000, refetchOnWindowFocus: true } },
});

watchCompanyChanges(() => queryClient.clear());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">
      <Notifications position="top-center" />
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ProfileProvider>
            <App />
          </ProfileProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
);
