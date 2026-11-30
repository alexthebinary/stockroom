import type { Job } from "../../lib/api";

export type NavKey =
  | "home"
  | "receive"
  | "salesOrders"
  | "invoices"
  | "salesReturns"
  | "orders"
  | "bills"
  | "items"
  | "stocktake"
  | "reports"
  | "settings"
  | "guide"
  | "feedback";

export type NavItem = { key: NavKey; label: string; to: string };

export const NAV: Record<NavKey, NavItem> = {
  home: { key: "home", label: "Home", to: "/" },
  receive: { key: "receive", label: "Receive", to: "/receive" },
  salesOrders: { key: "salesOrders", label: "Sales orders", to: "/sales/orders" },
  invoices: { key: "invoices", label: "Invoices", to: "/sales/invoices" },
  salesReturns: { key: "salesReturns", label: "Returns", to: "/sales/returns" },
  orders: { key: "orders", label: "Purchase orders", to: "/orders" },
  bills: { key: "bills", label: "Bills", to: "/bills" },
  items: { key: "items", label: "Stock", to: "/items" },
  stocktake: { key: "stocktake", label: "Stock count", to: "/stocktake" },
  reports: { key: "reports", label: "Reports", to: "/reports" },
  settings: { key: "settings", label: "Settings", to: "/settings" },
  guide: { key: "guide", label: "About", to: "/guide" },
  feedback: { key: "feedback", label: "Feedback", to: "/feedback" },
};

/** The phone's bottom tabs: the three or four things this job does all day. */
export const TABS: Record<Job, NavKey[]> = {
  CLERK: ["home", "receive", "items", "stocktake"],
  ACCOUNTING: ["home", "bills", "reports"],
  ADMIN: ["home", "orders", "bills", "reports"],
};

/** Everything this job can open. The phone's More list is whatever is not a tab. */
export const RAIL: Record<Job, NavKey[]> = {
  CLERK: ["home", "receive", "stocktake", "items", "salesOrders", "orders"],
  ACCOUNTING: ["home", "salesOrders", "invoices", "salesReturns", "orders", "bills", "items", "reports", "receive", "settings", "guide", "feedback"],
  ADMIN: ["home", "salesOrders", "invoices", "salesReturns", "orders", "bills", "receive", "items", "stocktake", "reports", "settings", "guide", "feedback"],
};

const SALES: NavKey[] = ["salesOrders", "invoices", "salesReturns"];
const PURCHASES: NavKey[] = ["orders", "bills"];
const WAREHOUSE: NavKey[] = ["items", "receive", "stocktake"];
const AVATAR: NavKey[] = ["settings", "guide", "feedback"];

export type Primary = {
  id: string;
  label: string;
  to: string;
  /** Which section icon to draw on the compact rail. */
  icon: NavKey;
  pages: NavItem[];
};

const items = (keys: NavKey[], allowed: Set<NavKey>) => keys.filter((key) => allowed.has(key)).map((key) => NAV[key]);

/** Wide and tablet navigation. Clerks keep today's flat menu. Other jobs get the five sections. */
export function primaryNav(job: Job): Primary[] {
  if (job === "CLERK") {
    return RAIL.CLERK.map((key) => {
      const item = NAV[key];
      return { id: key, label: item.label, to: item.to, icon: key, pages: [] };
    });
  }
  const allowed = new Set(RAIL[job]);
  const sales = items(SALES, allowed);
  const purchases = items(PURCHASES, allowed);
  const warehouse = items(WAREHOUSE, allowed);
  const groups: Primary[] = [
    { id: "home", label: "Home", to: "/", icon: "home", pages: [] },
    { id: "sales", label: "Sales", to: sales[0]?.to ?? "/sales/orders", icon: "salesOrders", pages: sales },
    { id: "purchases", label: "Purchases", to: purchases[0]?.to ?? "/orders", icon: "bills", pages: purchases },
    { id: "warehouse", label: "Warehouse", to: warehouse[0]?.to ?? "/items", icon: "items", pages: warehouse },
    { id: "reports", label: "Reports", to: "/reports", icon: "reports", pages: [] },
  ];
  return groups.filter((group) => (group.id === "home" || group.id === "reports" ? allowed.has(group.icon) : group.pages.length > 0));
}

export function isActive(pathname: string, to: string) {
  return to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);
}

const WAREHOUSE_PATH = /^\/(items|receive|stocktake|labels|receipts|adjustments|transfers)(\/|$)/;
const STOCK_PATH = /^\/(labels|receipts|adjustments|transfers)(\/|$)/;

export function activePrimary(pathname: string, job: Job): string | null {
  if (job === "CLERK") {
    const hits = primaryNav(job).filter((item) => isActive(pathname, item.to));
    hits.sort((a, b) => b.to.length - a.to.length);
    return hits[0]?.id ?? null;
  }
  if (pathname === "/") return "home";
  if (pathname.startsWith("/sales")) return "sales";
  if (pathname.startsWith("/orders") || pathname.startsWith("/bills")) return "purchases";
  if (pathname.startsWith("/reports")) return "reports";
  if (WAREHOUSE_PATH.test(pathname)) return "warehouse";
  return null;
}

/** The pill that matches this path. Stock documents stay under Stock. */
export function activePage(pathname: string, pages: NavItem[]): string | null {
  if (pages.some((page) => page.key === "items") && STOCK_PATH.test(pathname)) return "/items";
  const hits = pages.filter((page) => isActive(pathname, page.to));
  hits.sort((a, b) => b.to.length - a.to.length);
  return hits[0]?.to ?? null;
}

export function avatarLinks(job: Job): NavItem[] {
  const allowed = new Set(RAIL[job]);
  return AVATAR.filter((key) => allowed.has(key)).map((key) => NAV[key]);
}

export function phoneMore(job: Job): NavItem[] {
  const tabs = new Set(TABS[job]);
  return RAIL[job].filter((key) => !tabs.has(key)).map((key) => NAV[key]);
}

/** Phone is the same breakpoint as `usePhone` so the feedback slot stays on a visible bar. */
export type ShellMode = "phone" | "rail" | "top";

export function shellMode(width: number): ShellMode {
  if (width <= 640) return "phone";
  if (width < 1100) return "rail";
  return "top";
}

export const SHELL_BAR_HEIGHT = 64;
/** Kept for callers that still read the old second-row height. The folder tabs live in the page column now. */
export const SHELL_SUB_HEIGHT = 0;

/** Phone tab bar only. "Purchase orders" does not fit a five-item bar. */
export function phoneTabLabel(key: NavKey, label: string) {
  return key === "orders" ? "Orders" : label;
}
