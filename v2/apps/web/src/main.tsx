import "@fontsource-variable/funnel-sans";
// Keep the base styles and the controls used across the app, including styles
// shared by composed controls (Input, Combobox, Pill, ModalBase and Overlay).
import "@mantine/core/styles/baseline.css";
import "@mantine/core/styles/default-css-variables.css";
import "@mantine/core/styles/global.css";
import "@mantine/core/styles/ActionIcon.css";
import "@mantine/core/styles/Alert.css";
import "@mantine/core/styles/Anchor.css";
import "@mantine/core/styles/AppShell.css";
import "@mantine/core/styles/Avatar.css";
import "@mantine/core/styles/Button.css";
import "@mantine/core/styles/Card.css";
import "@mantine/core/styles/Center.css";
import "@mantine/core/styles/Checkbox.css";
import "@mantine/core/styles/CloseButton.css";
import "@mantine/core/styles/Combobox.css";
import "@mantine/core/styles/Drawer.css";
import "@mantine/core/styles/FloatingIndicator.css";
import "@mantine/core/styles/Group.css";
import "@mantine/core/styles/Image.css";
import "@mantine/core/styles/InlineInput.css";
import "@mantine/core/styles/Input.css";
import "@mantine/core/styles/List.css";
import "@mantine/core/styles/Loader.css";
import "@mantine/core/styles/Menu.css";
import "@mantine/core/styles/ModalBase.css";
import "@mantine/core/styles/Modal.css";
import "@mantine/core/styles/NavLink.css";
import "@mantine/core/styles/Notification.css";
import "@mantine/core/styles/NumberInput.css";
import "@mantine/core/styles/Overlay.css";
import "@mantine/core/styles/Paper.css";
import "@mantine/core/styles/Pill.css";
import "@mantine/core/styles/PillsInput.css";
import "@mantine/core/styles/Popover.css";
import "@mantine/core/styles/Progress.css";
import "@mantine/core/styles/ScrollArea.css";
import "@mantine/core/styles/SegmentedControl.css";
import "@mantine/core/styles/SimpleGrid.css";
import "@mantine/core/styles/Skeleton.css";
import "@mantine/core/styles/Stack.css";
import "@mantine/core/styles/Switch.css";
import "@mantine/core/styles/Table.css";
import "@mantine/core/styles/Tabs.css";
import "@mantine/core/styles/Text.css";
import "@mantine/core/styles/ThemeIcon.css";
import "@mantine/core/styles/Title.css";
import "@mantine/core/styles/Tooltip.css";
import "@mantine/core/styles/UnstyledButton.css";
import "@mantine/notifications/styles.css";
import "./theme.css";
import "./components/cards.css";
import { MantineProvider } from "@mantine/core";
import type { Overview } from "@pi/domain";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { get, storedProfile, watchCompanyChanges } from "./lib/api";
import { watchProblems } from "./lib/diagnostics";
import { watchDom } from "./lib/domPolish";
import { ProfileProvider } from "./lib/profile";
import type { Setup } from "./lib/types";
import { cssVariablesResolver, theme } from "./theme";

watchProblems();
watchDom();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => count < 1 && !/not found|forbidden|unauthori/i.test(error instanceof Error ? error.message : ""), staleTime: 5_000, refetchOnWindowFocus: true } },
});

watchCompanyChanges(() => queryClient.clear());

const landing = location.pathname;
const profile = storedProfile();
const setup = queryClient.fetchQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
void setup.then(({ required }) => {
  if (required || landing !== "/" || (profile?.job !== "ADMIN" && profile?.job !== "ACCOUNTING")) return;
  // The dashboard can use this as soon as it mounts, including on a warm load.
  return queryClient.prefetchQuery({
    queryKey: ["overview", "30d"],
    queryFn: () => get<Overview>("/overview?period=30d"),
  });
}, () => { /* App renders the setup query error. */ });

// Fetch the landing route while the setup request is in flight. React.lazy
// reuses these modules once App has confirmed that this company is ready.
if (import.meta.env.PROD && profile) {
  if (landing === "/") void import("./features/home/Homes").catch(() => {});
  if (landing === "/bills") void import("./features/bills/BillDesk").catch(() => {});
}

// On the first visit, keep route assets that loaded before the worker claimed
// the page. Later visits populate the same cache as their requests happen.
if (import.meta.env.PROD && "serviceWorker" in navigator && !navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const urlsToCache = performance.getEntriesByType("resource").map(({ name }) => name).filter((name) => {
      const url = new URL(name);
      return url.origin === location.origin && url.pathname.startsWith("/assets/");
    });
    navigator.serviceWorker.controller?.postMessage({ type: "CACHE_URLS", payload: { urlsToCache } });
  }, { once: true });
}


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
