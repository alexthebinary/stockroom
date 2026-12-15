import { Alert, Button, Center, Loader, Stack } from "@mantine/core";
import { lazy, Suspense, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, type Location, matchPath, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { FormSheet } from "./components/FormSheet";
import { Shell } from "./components/Shell";
import { PageHeader } from "./components/ui";
import { TestCompanyPill } from "./features/settings/Companies";
import { Items, NewAdjustment } from "./features/settings/Items";
import { get } from "./lib/api";
import { useProfile } from "./lib/profile";
import type { Setup } from "./lib/types";

const pick = <M extends Record<string, unknown>, K extends keyof M>(load: () => Promise<M>, key: K) =>
  lazy(() => load().then((mod) => ({ default: mod[key] as ComponentType<any> })));

const BillDesk = pick(() => import("./features/bills/BillDesk"), "BillDesk");
const BillPage = pick(() => import("./features/bills/BillPage"), "BillPage");
const NewFreightBill = pick(() => import("./features/bills/BillPage"), "NewFreightBill");
const FeedbackLayer = pick(() => import("./features/feedback/FeedbackLayer"), "FeedbackLayer");
const FeedbackPage = pick(() => import("./features/feedback/FeedbackPage"), "FeedbackPage");
const Guide = pick(() => import("./features/home/Guide"), "Guide");
const HomePage = pick(() => import("./features/home/Homes"), "HomePage");
const ProfilePicker = pick(() => import("./features/home/ProfilePicker"), "ProfilePicker");
const NewOrder = pick(() => import("./features/orders/Orders"), "NewOrder");
const OrderDetail = pick(() => import("./features/orders/Orders"), "OrderDetail");
const Orders = pick(() => import("./features/orders/Orders"), "Orders");
const InvoiceDetail = pick(() => import("./features/sales/Sales"), "InvoiceDetail");
const Invoices = pick(() => import("./features/sales/Sales"), "Invoices");
const NewSalesOrder = pick(() => import("./features/sales/Sales"), "NewSalesOrder");
const SalesOrderDetail = pick(() => import("./features/sales/Sales"), "SalesOrderDetail");
const SalesOrders = pick(() => import("./features/sales/Sales"), "SalesOrders");
const NewSalesReturn = pick(() => import("./features/sales/Returns"), "NewSalesReturn");
const SalesReturnDetail = pick(() => import("./features/sales/Returns"), "SalesReturnDetail");
const SalesReturns = pick(() => import("./features/sales/Returns"), "SalesReturns");
const CustomerRefunds = pick(() => import("./features/sales/Refunds"), "CustomerRefunds");
const CustomerRefundDetail =pick(() => import("./features/sales/Refunds"), "CustomerRefundDetail");
const ReceiveWizard = pick(() => import("./features/receive/ReceiveWizard"), "ReceiveWizard");
const Stocktake = pick(() => import("./features/stocktake/Stocktake"), "Stocktake");
const LabelSheet = pick(() => import("./features/labels/LabelSheet"), "LabelSheet");
const AdjustmentDetail = pick(() => import("./features/stock/Documents"), "AdjustmentDetail");
const ReceiptDetail = pick(() => import("./features/stock/Documents"), "ReceiptDetail");
const NewTransfer = pick(() => import("./features/stock/Transfers"), "NewTransfer");
const TransferDocument = pick(() => import("./features/stock/Transfers"), "TransferDocument");
const Reports = pick(() => import("./features/reports/Reports"), "Reports");
const Practice = pick(() => import("./features/scan/Practice"), "Practice");
const Settings = pick(() => import("./features/settings/Settings"), "Settings");
const SetupWizard = pick(() => import("./features/setup/SetupWizard"), "SetupWizard");

const spinner = (
  <Center h="60dvh">
    <Loader />
  </Center>
);

/**
 * Fresh install → the setup wizard. Then "who's working?" on each device.
 * Then the home screen for that person's job.
 */
export function App() {
  const { profile } = useProfile();
  const { pathname } = useLocation();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  if (!setup.data) {
    return (
      <>
        <TestCompanyPill />
        <Center h="100dvh">
          {setup.error ? (
            <Stack>
              <Alert color="red" title="Couldn't open this company">{setup.error.message}</Alert>
              <Button onClick={() => void setup.refetch()}>Try again</Button>
            </Stack>
          ) : <Loader />}
        </Center>
      </>
    );
  }
  return (
    <>
      <Screens profile={profile != null} required={setup.data.required} pathname={pathname} />
      <Suspense fallback={null}>
        <FeedbackLayer inShell={profile != null && !setup.data.required && pathname !== "/setup"} />
      </Suspense>
      <TestCompanyPill />
    </>
  );
}

function Screens({ profile, required, pathname }: { profile: boolean; required: boolean; pathname: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const returnInvoice = matchPath("/sales/invoices/:id/return", pathname)?.params.id;
  const origin = (location.state as { formFrom?: Location } | null)?.formFrom;
  const staticForms = {
    "/bills/freight/new": "/bills",
    "/transfers/new": "/items?tab=transfers",
    "/adjustments/new": "/items?tab=adjustments",
  };
  const formBackground = returnInvoice
    ? `/sales/invoices/${returnInvoice}`
    : Object.entries(staticForms).find(([route]) => matchPath(route, pathname))?.[1];
  const closeForm = () => {
    if (origin) navigate(-1);
    else if (formBackground) navigate(formBackground, { replace: true });
  };
  const background = formBackground ? origin ?? formBackground : location;
  const pagePath = typeof background === "string" ? background.split("?")[0]! : background.pathname;
  if (required || pathname === "/setup") return <Suspense fallback={spinner}><SetupWizard /></Suspense>;
  if (!profile) return <Suspense fallback={spinner}><ProfilePicker /></Suspense>;
  return (
    <Shell pagePath={pagePath}>
      <Suspense fallback={spinner}>
      <Routes location={background}>
        <Route path="/" element={<HomePage />} />
        <Route path="/receive" element={<ReceiveWizard />} />
        <Route path="/receive/practice" element={<Practice />} />
        <Route path="/sales/orders" element={<SalesOrders />} />
        <Route path="/sales/orders/new" element={<NewSalesOrder />} />
        <Route path="/sales/orders/:id" element={<SalesOrderDetail />} />
        <Route path="/sales/invoices" element={<Invoices />} />
        <Route path="/sales/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/sales/returns" element={<SalesReturns />} />
        <Route path="/sales/returns/:id" element={<SalesReturnDetail />} />
        <Route path="/sales/refunds" element={<CustomerRefunds />} />
        <Route path="/sales/refunds/:id" element={<CustomerRefundDetail />} />
        <Route path="/orders" element={<Orders />} />
        <Route path="/orders/new" element={<NewOrder />} />
        <Route path="/orders/:id" element={<OrderDetail />} />
        <Route path="/bills" element={<BillDesk />} />
        <Route path="/bills/:id" element={<BillPage />} />
        <Route path="/items" element={<Items />} />
        <Route path="/stocktake" element={<Stocktake />} />
        <Route path="/labels" element={<LabelSheet />} />
        <Route path="/receipts/:id" element={<ReceiptDetail />} />
        <Route path="/adjustments/:number" element={<AdjustmentDetail />} />
        <Route path="/transfers/:id" element={<TransferDocument />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/guide" element={<Guide />} />
        <Route path="/feedback" element={<FeedbackPage />} />
        <Route path="*" element={<PageHeader title="Page not found" action={<Button component={Link} to="/">Go to home</Button>} />} />
      </Routes>
      {formBackground ? (
        <Routes>
          <Route path="/bills/freight/new" element={<FormSheet title="Freight bill" onClose={closeForm}><NewFreightBill /></FormSheet>} />
          <Route path="/sales/invoices/:id/return" element={<FormSheet title="Return items" onClose={closeForm}><NewSalesReturn /></FormSheet>} />
          <Route path="/transfers/new" element={<FormSheet title="New transfer" onClose={closeForm}><NewTransfer /></FormSheet>} />
          <Route path="/adjustments/new" element={<FormSheet title="New adjustment" onClose={closeForm}><NewAdjustment onClose={closeForm} /></FormSheet>} />
        </Routes>
      ) : null}
      </Suspense>
    </Shell>
  );
}
