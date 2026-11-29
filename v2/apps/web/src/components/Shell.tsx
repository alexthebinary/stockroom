import { ActionIcon, AppShell, Avatar, Box, Drawer, Group, Menu, NavLink, ScrollArea, Stack, Text, useMantineColorScheme } from "@mantine/core";
import {
  IconBarcode,
  IconBook2,
  IconBuilding,
  IconBox,
  IconMenu2,
  IconClipboardList,
  IconChartBar,
  IconFileInvoice,
  IconHome,
  IconMessageReport,
  IconMoon,
  IconReceipt2,
  IconArrowBackUp,
  IconSettings,
  IconSun,
  IconSunMoon,
  IconUserCircle,
} from "@tabler/icons-react";
import { useState, type ReactNode } from "react";
import { Link, NavLink as RouterNavLink } from "react-router-dom";
import { CompaniesModal } from "../features/settings/Companies";
import type { Job } from "../lib/api";
import { JOB_LABEL, useProfile } from "../lib/profile";
import { HelpPanel } from "../features/help/HelpPanel";
import { GlobalSearch } from "./GlobalSearch";

type Section = { to: string; label: string; icon: typeof IconHome };

const SECTIONS: Record<string, Section> = {
  home: { to: "/", label: "Home", icon: IconHome },
  receive: { to: "/receive", label: "Receive", icon: IconBarcode },
  salesOrders: { to: "/sales/orders", label: "Sales orders", icon: IconReceipt2 },
  invoices: { to: "/sales/invoices", label: "Invoices", icon: IconFileInvoice },
  salesReturns: { to: "/sales/returns", label: "Returns", icon: IconArrowBackUp },
  orders: { to: "/orders", label: "Purchase orders", icon: IconReceipt2 },
  bills: { to: "/bills", label: "Bills", icon: IconFileInvoice },
  items: { to: "/items", label: "Stock", icon: IconBox },
  stocktake: { to: "/stocktake", label: "Stock count", icon: IconClipboardList },
  reports: { to: "/reports", label: "Reports", icon: IconChartBar },
  settings: { to: "/settings", label: "Settings", icon: IconSettings },
  guide: { to: "/guide", label: "About", icon: IconBook2 },
  feedback: { to: "/feedback", label: "Feedback", icon: IconMessageReport },
};

/** The phone's bottom tabs: the three or four things this job does all day. */
const TABS: Record<Job, (keyof typeof SECTIONS)[]> = {
  CLERK: ["home", "receive", "items", "stocktake"],
  ACCOUNTING: ["home", "bills", "reports"],
  ADMIN: ["home", "orders", "bills", "reports"],
};

/** The desktop rail: everything, grouped, the job's own work first. */
const RAIL: Record<Job, (keyof typeof SECTIONS)[]> = {
  CLERK: ["home", "receive", "stocktake", "items", "salesOrders", "orders"],
  ACCOUNTING: ["home", "salesOrders", "invoices", "salesReturns", "orders", "bills", "items", "reports", "receive", "settings", "guide", "feedback"],
  ADMIN: ["home", "salesOrders", "invoices", "salesReturns", "orders", "bills", "receive", "items", "stocktake", "reports", "settings", "guide", "feedback"],
};

const SALES = ["salesOrders", "invoices", "salesReturns"];
const PURCHASES = ["orders", "bills"];
const STOCK = ["items", "receive", "stocktake"];

const isActive = (pathname: string, to: string) => (to === "/" ? pathname === "/" : pathname.startsWith(to));

export function Shell({ children, pagePath: pathname }: { children: ReactNode; pagePath: string }) {
  const { profile, choose } = useProfile();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const job = profile?.job ?? "CLERK";
  const [companiesOpen, setCompaniesOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const more = RAIL[job].filter((key) => !TABS[job].includes(key));
  const sales = SALES.filter((key) => RAIL[job].includes(key));
  const purchases = PURCHASES.filter((key) => RAIL[job].includes(key));

  const sectionLink = (key: keyof typeof SECTIONS) => {
    const s = SECTIONS[key]!;
    return <NavLink key={key} component={RouterNavLink} to={s.to} label={s.label} leftSection={<s.icon size={18} />} active={isActive(pathname, s.to)} style={{ borderRadius: "var(--radius-control)" }} />;
  };
  const sectionGroup = (heading: string, keys: string[]) => keys.length > 0 && (
    <Stack component="section" aria-label={heading} gap={2} mt="xs">
      <Text component="h2" size="xs" fw={600} c="dimmed" px="xs">{heading}</Text>
      {keys.map(sectionLink)}
    </Stack>
  );
  const stockKeys = STOCK.filter((key) => RAIL[job].includes(key));
  const stockGrouped = stockKeys.length > 1;

  return (
    <>
    <a href="#main" className="skip-link">Skip to content</a>
    <AppShell header={{ height: 56 }} navbar={{ width: 232, breakpoint: "sm", collapsed: { mobile: true } }} padding="md">
      <AppShell.Header className="shell-topbar no-print">
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <div className="shell-identity">
          <Link to="/" className="brand-link" aria-label="ProfitIndex, home">
            <Group gap={8} wrap="nowrap">
              <img src="/icon.svg" width={28} height={28} alt="" style={{ borderRadius: 7 }} />
              <Text fw={700} size="lg">
                ProfitIndex
              </Text>
            </Group>
          </Link>
          <div id="shell-page-title" aria-hidden="true" />
          </div>
          <Group gap={4} wrap="nowrap">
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
          </Group>
        </Group>
        <CompaniesModal opened={companiesOpen} onClose={() => setCompaniesOpen(false)} />
      </AppShell.Header>

      <AppShell.Navbar visibleFrom="sm" p="xs" className="shell-rail no-print" aria-label="Sections">
        <AppShell.Section grow component={ScrollArea} type="auto" scrollbarSize={8} offsetScrollbars="y">
        <Stack gap={2}>
          {job === "CLERK" ? RAIL.CLERK.map(sectionLink) : <>
          {sectionLink("home")}
          {sectionGroup("Sales", sales)}
          {sectionGroup("Purchases", purchases)}
          {stockGrouped ? sectionGroup("Warehouse", stockKeys) : null}
          {RAIL[job].filter((key) => key !== "home" && !SALES.includes(key) && !PURCHASES.includes(key) && !(stockGrouped && STOCK.includes(key))).map((key) => sectionLink(key))}
          </>}
        </Stack>
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main id="main" tabIndex={-1} className="shell-canvas">
        <Box maw={1280} mx="auto" pb={{ base: 136, sm: 32 }} key={pathname} className="route-fade">
          {children}
        </Box>
      </AppShell.Main>

      <Drawer opened={moreOpen} onClose={() => setMoreOpen(false)} position="bottom" size="min(70dvh, 460px)" title="More sections" closeButtonProps={{ "aria-label": "Close more sections" }} hiddenFrom="sm" zIndex={1100} radius="lg">
        <Stack gap={2} pb="md">
          {more.map((key) => {
            const s = SECTIONS[key]!;
            return <NavLink key={key} component={RouterNavLink} to={s.to} label={s.label} leftSection={<s.icon size={20} />} active={isActive(pathname, s.to)} onClick={() => setMoreOpen(false)} style={{ borderRadius: "var(--radius-control)", minHeight: 48 }} />;
          })}
        </Stack>
      </Drawer>
      <Box component="nav" className="tabbar no-print" hiddenFrom="sm" aria-label="Main">
        {TABS[job].map((key) => {
          const s = SECTIONS[key]!;
          return (
            <Link key={key} to={s.to} aria-current={isActive(pathname, s.to) ? "page" : undefined}>
              <s.icon size={24} stroke={1.75} />
              {s.label}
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
    </>
  );
}
