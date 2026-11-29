import { ActionIcon, AppShell, Avatar, Box, Drawer, Menu, NavLink, Stack, Text, Tooltip, useMantineColorScheme } from "@mantine/core";
import {
  IconArrowBackUp,
  IconBarcode,
  IconBook2,
  IconBox,
  IconBuilding,
  IconChartBar,
  IconClipboardList,
  IconFileInvoice,
  IconHome,
  IconMenu2,
  IconMessageReport,
  IconMoon,
  IconReceipt2,
  IconSettings,
  IconSun,
  IconSunMoon,
  IconUserCircle,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";
import { Link, NavLink as RouterNavLink } from "react-router-dom";
import { CompaniesModal } from "../features/settings/Companies";
import { HelpPanel } from "../features/help/HelpPanel";
import { get, type Job } from "../lib/api";
import { JOB_LABEL, useProfile } from "../lib/profile";
import { GlobalSearch } from "./GlobalSearch";
import {
  NAV,
  SHELL_BAR_HEIGHT,
  SHELL_SUB_HEIGHT,
  TABS,
  activePage,
  activePrimary,
  avatarLinks,
  phoneMore,
  primaryNav,
  type NavKey,
} from "./nav/model";
import { PageActionsProvider } from "./nav/pageActions";
import { useShellMode } from "./nav/viewport";

const ICONS: Record<NavKey, typeof IconHome> = {
  home: IconHome,
  receive: IconBarcode,
  salesOrders: IconReceipt2,
  invoices: IconFileInvoice,
  salesReturns: IconArrowBackUp,
  orders: IconReceipt2,
  bills: IconFileInvoice,
  items: IconBox,
  stocktake: IconClipboardList,
  reports: IconChartBar,
  settings: IconSettings,
  guide: IconBook2,
  feedback: IconMessageReport,
};

/** Draft bills already loaded for the desk. The same query key as the Bills page, so the pill reuses that cache. */
function useReviewCount(job: Job) {
  const bills = useQuery({
    queryKey: ["bills"],
    queryFn: () => get<{ status: string }[]>("/bills"),
    enabled: job !== "CLERK",
    refetchInterval: import.meta.env.MODE === "test" ? false : 30_000,
  });
  if (!bills.data) return undefined;
  return bills.data.filter((bill) => bill.status === "DRAFT").length;
}

export function Shell({ children, pagePath: pathname }: { children: ReactNode; pagePath: string }) {
  const { profile, choose } = useProfile();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const job = profile?.job ?? "CLERK";
  const mode = useShellMode();
  const phone = mode === "phone";
  const [companiesOpen, setCompaniesOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [actionsHost, setActionsHost] = useState<HTMLElement | null>(null);
  const actionsRef = useCallback((node: HTMLDivElement | null) => {
    if (typeof window === "undefined") return;
    setActionsHost((current) => (current === node ? current : node));
  }, []);

  const sections = primaryNav(job);
  const current = activePrimary(pathname, job);
  const section = sections.find((item) => item.id === current);
  const pages = section?.pages ?? [];
  const showSub = !phone && pages.length > 0;
  const pageTo = activePage(pathname, pages);
  const reviewCount = useReviewCount(job);
  const more = phoneMore(job);
  const menu = avatarLinks(job);
  const headerHeight = showSub ? SHELL_BAR_HEIGHT + SHELL_SUB_HEIGHT : SHELL_BAR_HEIGHT;
  const rail = mode === "rail";

  const sectionLinks = (kind: "top" | "rail") => sections.map((item) => {
    const Icon = ICONS[item.icon];
    const currentPage = item.id === current;
    if (kind === "rail") {
      return (
        <Tooltip key={item.id} label={item.label} position="right" openDelay={400}>
          <Link to={item.to} className="shell-rail-link" aria-label={item.label} aria-current={currentPage ? "page" : undefined}>
            <Icon size={22} stroke={1.75} />
            <span className="visually-hidden">{item.label}</span>
          </Link>
        </Tooltip>
      );
    }
    return (
      <Link key={item.id} to={item.to} className="shell-section" aria-current={currentPage ? "page" : undefined}>
        {item.label}
      </Link>
    );
  });

  return (
    <PageActionsProvider value={{ dock: showSub, host: actionsHost }}>
    <a href="#main" className="skip-link">Skip to content</a>
    <AppShell header={{ height: headerHeight }} padding="md">
      <AppShell.Header className="shell-topbar no-print" style={{ height: headerHeight, left: rail ? 64 : 0, right: 0, width: "auto" }}>
        <div className="shell-bar">
          <div className="shell-identity">
            <Link to="/" className="brand-link" aria-label="ProfitIndex, home">
              <span className="brand-mark">
                <img src="/icon.svg" width={28} height={28} alt="" />
                <Text fw={700} size="lg">ProfitIndex</Text>
              </span>
            </Link>
            <div id="shell-page-title" aria-hidden="true" />
          </div>
          <nav className="shell-sections" aria-label="Sections" hidden={mode !== "top"}>
            {sectionLinks("top")}
          </nav>
          <div className="shell-tools">
            <GlobalSearch />
            <HelpPanel />
            <div id="shell-feedback" />
            <Menu position="bottom-end" width={240}>
              <Menu.Target>
                <ActionIcon variant="subtle" size={44} aria-label="Who's working and settings">
                  <Avatar size={32} color="ink" radius="xl">
                    {profile?.name.slice(0, 1) ?? <IconUserCircle />}
                  </Avatar>
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>
                  {profile?.name} · {JOB_LABEL[job]}
                </Menu.Label>
                <Menu.Item leftSection={<IconUserCircle size={16} />} onClick={() => choose(null)}>
                  Switch person
                </Menu.Item>
                {job === "ADMIN" ? (
                  <Menu.Item leftSection={<IconBuilding size={16} />} onClick={() => setCompaniesOpen(true)}>
                    Switch company…
                  </Menu.Item>
                ) : null}
                {menu.map((item) => {
                  const Icon = ICONS[item.key];
                  return (
                    <Menu.Item key={item.key} component={Link} to={item.to} leftSection={<Icon size={16} />}>
                      {item.label}
                    </Menu.Item>
                  );
                })}
                <Menu.Divider />
                <Menu.Label>Appearance</Menu.Label>
                {(
                  [
                    ["auto", "Match this device", IconSunMoon],
                    ["light", "Light", IconSun],
                    ["dark", "Dark", IconMoon],
                  ] as const
                ).map(([scheme, label, Icon]) => (
                  <Menu.Item key={scheme} leftSection={<Icon size={16} />} onClick={() => setColorScheme(scheme)} fw={colorScheme === scheme ? 600 : undefined}>
                    {label}
                  </Menu.Item>
                ))}
              </Menu.Dropdown>
            </Menu>
          </div>
        </div>
        <div className="shell-subnav" hidden={!showSub}>
          <span className="shell-subnav-label">{section?.label}</span>
          <nav className="shell-pills" aria-label={section ? `${section.label} pages` : "Pages"}>
            {pages.map((item) => {
              const count = item.key === "bills" && reviewCount ? reviewCount : undefined;
              return (
                <Link key={item.key} to={item.to} className="shell-pill" aria-current={pageTo === item.to ? "page" : undefined} aria-label={count != null ? `${item.label}, ${count} to review` : undefined}>
                  {item.label}
                  {count != null ? <span className="shell-count">{count}</span> : null}
                </Link>
              );
            })}
          </nav>
          <div id="shell-page-actions" ref={actionsRef} />
        </div>
      </AppShell.Header>

      <nav className="shell-rail no-print" aria-label="Sections" hidden={!rail}>
        <Link to="/" className="shell-rail-logo" aria-label="ProfitIndex, home">
          <img src="/icon.svg" width={28} height={28} alt="" />
        </Link>
        {sectionLinks("rail")}
      </nav>

      <AppShell.Main id="main" tabIndex={-1} className="shell-canvas" style={rail ? { paddingLeft: "calc(var(--app-shell-padding) + 64px)" } : undefined}>
        <Box maw={1440} mx="auto" key={pathname} className="shell-content route-fade">
          {children}
        </Box>
      </AppShell.Main>

      <Drawer opened={moreOpen && phone} onClose={() => setMoreOpen(false)} position="bottom" size="min(70dvh, 460px)" title="More sections" closeButtonProps={{ "aria-label": "Close more sections" }} zIndex={1100} radius="lg">
        <Stack className="shell-more" gap={2} pb="md">
          {more.map((item) => {
            const Icon = ICONS[item.key];
            return (
              <NavLink
                key={item.key}
                component={RouterNavLink}
                to={item.to}
                label={item.label}
                leftSection={<Icon size={20} />}
                active={item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`)}
                onClick={() => setMoreOpen(false)}
                style={{ borderRadius: "var(--radius-control)", minHeight: 48 }}
              />
            );
          })}
        </Stack>
      </Drawer>
      <Box component="nav" className="tabbar no-print" hidden={!phone} aria-label="Main">
        {TABS[job].map((key) => {
          const item = NAV[key];
          const Icon = ICONS[key];
          const currentTab = item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`);
          return (
            <Link key={key} to={item.to} aria-current={currentTab ? "page" : undefined}>
              <Icon size={24} stroke={1.75} />
              {item.label}
            </Link>
          );
        })}
        {more.length > 0 ? (
          <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog">
            <IconMenu2 size={24} stroke={1.75} />
            More
          </button>
        ) : null}
        <div id="shell-phone-feedback" />
      </Box>
    </AppShell>
    <CompaniesModal opened={companiesOpen} onClose={() => setCompaniesOpen(false)} />
    </PageActionsProvider>
  );
}
