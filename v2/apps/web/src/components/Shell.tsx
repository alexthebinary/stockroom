import { BrandLogo } from "./BrandLogo";
import { ActionIcon, AppShell, Avatar, Box, Button, Drawer, Group, Menu, Modal, NavLink, Stack, Text, TextInput, Tooltip, useMantineColorScheme } from "@mantine/core";
import {
  IconArrowBackUp,
  IconBarcode,
  IconBook2,
  IconBox,
  IconBuilding,
  IconCashBanknote,
  IconChartBar,
  IconClipboardList,
  IconFileInvoice,
  IconHelp,
  IconHome,
  IconMenu2,
  IconMessageReport,
  IconMoon,
  IconPencil,
  IconReceipt2,
  IconSettings,
  IconSun,
  IconSunMoon,
  IconUserCircle,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink as RouterNavLink } from "react-router-dom";
import { CompaniesModal } from "../features/settings/Companies";
import { HelpPanel } from "../features/help/HelpPanel";
import { get, put, type Job, type Profile } from "../lib/api";
import { JOB_LABEL, useProfile } from "../lib/profile";
import { GlobalSearch } from "./GlobalSearch";
import { toastErr } from "./ui";
import {
  NAV,
  SHELL_BAR_HEIGHT,
  TABS,
  activePage,
  activePrimary,
  avatarLinks,
  isActive,
  phoneMore,
  phoneTabLabel,
  primaryNav,
  wideTail,
  type NavItem,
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
  salesRefunds: IconCashBanknote,
  orders: IconReceipt2,
  bills: IconFileInvoice,
  items: IconBox,
  stocktake: IconClipboardList,
  reports: IconChartBar,
  settings: IconSettings,
  guide: IconBook2,
  feedback: IconMessageReport,
};

const viewTransition = typeof document !== "undefined" && "startViewTransition" in document;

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

/** About stays in the profile menu. Feedback is appended on the wide row, as its own group after Settings. */
const UTILITY = new Set(["guide"]);
type Tab = { key: string; label: string; to: string; groupStart: boolean };

function ProfileEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const profiles = useQuery({
    queryKey: ["profiles", "edit", id],
    queryFn: () => get<(Profile & { email?: string | null })[]>("/profiles"),
  });
  const current = profiles.data?.find((person) => person.id === id);
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const email = draft ?? current?.email ?? "";
  const canSave = current && email.trim() && email.trim() !== current.email;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy(true);
    try {
      await put(`/profiles/${id}`, { email: email.trim() });
      await queryClient.invalidateQueries({ queryKey: ["profiles"] });
      onClose();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Edit profile">
      <form onSubmit={save}>
        <TextInput
          label="Email" type="email" autoComplete="email" value={email} disabled={!current || busy}
          onChange={(event) => setDraft(event.currentTarget.value)}
          error={profiles.isError ? "Couldn't load your profile." : undefined}
        />
        <Group justify="flex-end" mt="md">
          <Button variant="subtle" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!canSave} loading={busy}>Save</Button>
        </Group>
      </form>
    </Modal>
  );
}

export function Shell({ children, pagePath: pathname }: { children: ReactNode; pagePath: string }) {
  const { profile, choose } = useProfile();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const job = profile?.job ?? "CLERK";
  const mode = useShellMode();
  const phone = mode === "phone";
  const navHidden = (kind: typeof mode) => mode === undefined ? undefined : mode !== kind;
  const [companiesOpen, setCompaniesOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [actionsHost, setActionsHost] = useState<HTMLElement | null>(null);
  const [titleHost, setTitleHost] = useState<HTMLElement | null>(null);
  const actionsRef = useCallback((node: HTMLDivElement | null) => {
    setActionsHost((current) => (current === node ? current : node));
  }, []);
  const titleRef = useCallback((node: HTMLDivElement | null) => {
    setTitleHost((current) => (current === node ? current : node));
  }, []);

  const sections = primaryNav(job);
  const current = activePrimary(pathname, job);
  const section = sections.find((item) => item.id === current);
  const pages = section?.pages ?? [];
  const top = mode === "top";
  // Wide screens: every page but About is one continuous row of folder tabs under the glass bar.
  // Feedback is its own group at the end (Home | … | Reports, Settings | Feedback). Phone and the rail
  // keep the section's own pages, the same way they omit Settings.
  const allTabs: Tab[] = [
    ...sections.flatMap((item): Tab[] => {
      if (UTILITY.has(item.id)) return [];
      if (item.pages.length === 0) return [{ key: item.id, label: item.label, to: item.to, groupStart: item.id === "reports" }];
      return item.pages.map((page, index) => ({ key: page.key, label: page.label, to: page.to, groupStart: index === 0 }));
    }),
    ...wideTail(job).map((page) => ({ key: page.key, label: page.label, to: page.to, groupStart: true })),
  ];
  const tabs: Tab[] = top ? allTabs : pages.map((page) => ({ key: page.key, label: page.label, to: page.to, groupStart: false }));
  const showSub = tabs.length > 0;
  const pageTo = activePage(pathname, tabs as NavItem[]);
  const folderTitled = phone === false && (top ? pageTo != null : showSub);
  const reviewCount = useReviewCount(job);
  const more = phoneMore(job);
  const menu = avatarLinks(job);
  const avatarPage = menu.find((item) => isActive(pathname, item.to));

  useLayoutEffect(() => {
    const nav = document.querySelector<HTMLElement>(".shell-page-nav:not([hidden])");
    if (!nav) return;
    const align = () => {
      const current = nav.querySelector<HTMLElement>('.pi-folder-tab[aria-current="page"]');
      if (!current) return;
      const navRect = nav.getBoundingClientRect();
      const tabRect = current.getBoundingClientRect();
      if (tabRect.right > navRect.right - 1) nav.scrollLeft += tabRect.right - navRect.right + 8;
      else if (tabRect.left < navRect.left + 1) nav.scrollLeft -= navRect.left - tabRect.left + 8;
    };
    align();
    let cancelled = false;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(align);
    observer?.observe(nav);
    document.fonts?.ready.then(() => { if (!cancelled) align(); }).catch(() => {});
    return () => { cancelled = true; observer?.disconnect(); };
  }, [pageTo, mode]);

  useLayoutEffect(() => {
    const main = document.getElementById("main");
    const onScroll = () => setScrolled((main?.scrollTop ?? 0) > 0 || window.scrollY > 0);
    onScroll();
    main?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      main?.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const sectionLinks = (kind: "top" | "rail") => sections.map((item, index) => {
    const Icon = ICONS[item.icon];
    const currentPage = item.id === current;
    if (kind === "rail") {
      return (
        <Tooltip key={item.id} label={item.label} position="right" openDelay={400}>
          <Link to={item.to} className="shell-rail-link" aria-label={item.label} aria-current={currentPage ? "page" : undefined} viewTransition={viewTransition || undefined}>
            <Icon size={22} stroke={1.75} />
            <span className="visually-hidden">{item.label}</span>
          </Link>
        </Tooltip>
      );
    }
    return (
      <Link key={item.id} to={item.to} className="shell-section" aria-current={currentPage ? "page" : undefined} viewTransition={viewTransition || undefined}>
        {/* The logo is cell A1, so sections are columns B, C, D… of row 1. */}
        <span className="shell-section-col" aria-hidden="true">{String.fromCharCode(66 + index)}</span>
        <span className="shell-section-cell">{item.label}</span>
      </Link>
    );
  });

  const profileMenu = (
    <Menu position="bottom-end" width={240}>
      <Menu.Target>
        <ActionIcon variant="subtle" size={44} aria-label="Profile menu" className={avatarPage ? "shell-profile shell-avatar-here" : "shell-profile"} data-current={avatarPage?.key}>
          <Avatar size={32} color="ink" radius="xl">
            {profile?.name.slice(0, 1) ?? <IconUserCircle />}
          </Avatar>
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          {profile?.name} · {JOB_LABEL[job]}
        </Menu.Label>
        {profile ? (
          <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setProfileOpen(true)}>
            Edit profile
          </Menu.Item>
        ) : null}
        <Menu.Item leftSection={<IconHelp size={16} />} onClick={() => window.dispatchEvent(new Event("pi:help"))}>
        Help
      </Menu.Item>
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
  );

  return (
    <PageActionsProvider value={{ dock: folderTitled, host: folderTitled ? actionsHost : null, titleHost: phone ? null : titleHost }}>
    <a href="#main" className="skip-link">Skip to content</a>
    <AppShell data-job={job} header={{ height: SHELL_BAR_HEIGHT }} padding={0}>
      <AppShell.Header className="shell-topbar no-print" data-scrolled={scrolled || undefined}>
        <div className="shell-bar-wrap">
          {/* One markup for every width (the first render can't know the width). At 1100px and up, CSS turns
              .shell-glass into the centred glass bar and shows the Reports / Settings / About links. */}
          <div className="shell-bar">
            <div className="shell-glass">
              <div className="shell-identity">
                <Link to="/" className="brand-link" aria-label="Profit.Doctor, home" viewTransition={viewTransition || undefined}>
                  <span className="brand-mark">
                    <BrandLogo bare height={17} />
                  </span>
                </Link>
                <div id="shell-page-title" aria-hidden="true" />
              </div>
              <div className="shell-tools">
                <GlobalSearch />
                <HelpPanel />
                <div id="shell-feedback" />
                <div id="shell-phone-feedback" />
                {profileMenu}
              </div>
            </div>
          </div>
        </div>
      </AppShell.Header>

      <nav className="shell-rail no-print" aria-label="Sections" hidden={navHidden("rail")}>
        <Link to="/" className="shell-rail-logo" aria-label="Profit.Doctor, home">
          <img src="/icon.svg" width={28} height={28} alt="" />
        </Link>
        {sectionLinks("rail")}
      </nav>

      <AppShell.Main id="main" tabIndex={-1} className="shell-canvas">
        <div className="shell-column">
          {/* With folder tabs the tabs are the page title: the H1 stays for screen readers only, and the page action
              sits at the right end of the tab row. Pages without tabs keep their visible title. */}
          <div className={folderTitled ? "pi-title-row visually-hidden" : "pi-title-row"}>
            <div id="shell-title-slot" ref={titleRef} />
            {folderTitled ? null : <div id="shell-page-actions" ref={showSub ? actionsRef : undefined} />}
          </div>
          <div className="pi-folder">
            {showSub ? (
              <div className="pi-folder-head" data-page={pageTo === "/feedback" ? "feedback" : undefined}>
              <nav className="pi-folder-tabs shell-page-nav" aria-label={top ? "Pages" : section ? `${section.label} pages` : "Pages"} hidden={mode === undefined ? undefined : phone}>
                {tabs.map((item, index) => {
                  const count = item.key === "bills" && reviewCount ? reviewCount : undefined;
                  return (
                    <Link
                      key={item.key}
                      to={item.to}
                      className="pi-folder-tab"
                      data-first={index === 0 ? "" : undefined}
                      data-group={item.groupStart && index > 0 ? "" : undefined}
                      aria-current={pageTo === item.to ? "page" : undefined}
                      aria-label={count != null ? `${item.label}, ${count} to review` : undefined}
                      viewTransition={viewTransition || undefined}
                    >
                      {item.label}
                      {count != null ? <span className="pi-folder-count" data-attention="">{count}</span> : null}
                    </Link>
                  );
                })}
              </nav>
              {folderTitled ? <div id="shell-page-actions" ref={actionsRef} /> : null}
              </div>
            ) : null}
            <section className="pi-folder-sheet route-fade" key={pathname}>{children}</section>
          </div>
        </div>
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
                style={{ borderRadius: 12, minHeight: 48 }}
              />
            );
          })}
        </Stack>
      </Drawer>
      <Box component="nav" className="tabbar no-print" hidden={navHidden("phone")} aria-label="Main">
        {TABS[job].map((key) => {
          const item = NAV[key];
          const Icon = ICONS[key];
          const currentTab = item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`);
          return (
            <Link key={key} to={item.to} aria-current={currentTab ? "page" : undefined} viewTransition={viewTransition || undefined}>
              <Icon size={24} stroke={1.75} />
              {phoneTabLabel(key, item.label)}
            </Link>
          );
        })}
        {more.length > 0 ? (
          <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog">
            <IconMenu2 size={24} stroke={1.75} />
            More
          </button>
        ) : null}
      </Box>
    </AppShell>
    <CompaniesModal opened={companiesOpen} onClose={() => setCompaniesOpen(false)} />
    {profileOpen && profile ? <ProfileEditor id={profile.id} onClose={() => setProfileOpen(false)} /> : null}
    </PageActionsProvider>
  );
}
