import { Alert, Button, Center, Loader, Stack } from "@mantine/core";
import { lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, type Location, matchPath, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { FormSheet } from "./components/FormSheet";
import { Shell } from "./components/Shell";
import { PageHeader } from "./components/ui";
import { BillDesk } from "./features/bills/BillDesk";
import { BillPage, NewFreightBill } from "./features/bills/BillPage";
import { FeedbackLayer } from "./features/feedback/FeedbackLayer";
import { FeedbackPage } from "./features/feedback/FeedbackPage";
import { Guide } from "./features/home/Guide";
import { HomePage } from "./features/home/Homes";
import { ProfilePicker } from "./features/home/ProfilePicker";
import { TestCompanyPill } from "./features/settings/Companies";
import { NewOrder, OrderDetail, Orders } from "./features/orders/Orders";
import { InvoiceDetail, Invoices, NewSalesOrder, SalesOrderDetail, SalesOrders } from "./features/sales/Sales";
import { NewSalesReturn, SalesReturnDetail, SalesReturns } from "./features/sales/Returns";
import { ReceiveWizard } from "./features/receive/ReceiveWizard";
import { Stocktake } from "./features/stocktake/Stocktake";
import { LabelSheet } from "./features/labels/LabelSheet";
import { Items, NewAdjustment } from "./features/settings/Items";
import { AdjustmentDetail, ReceiptDetail } from "./features/stock/Documents";
import { NewTransfer, TransferDocument } from "./features/stock/Transfers";
import { get } from "./lib/api";

// Screens a clerk's phone rarely or never opens load on demand.
const Reports = lazy(() => import("./features/reports/Reports").then((m) => ({ default: m.Reports })));
const Practice = lazy(() => import("./features/scan/Practice").then((m) => ({ default: m.Practice })));
const Settings = lazy(() => import("./features/settings/Settings").then((m) => ({ default: m.Settings })));
const SetupWizard = lazy(() => import("./features/setup/SetupWizard").then((m) => ({ default: m.SetupWizard })));

const spinner = (
  <Center h="60dvh">
    <Loader />
  </Center>
);
import { useProfile } from "./lib/profile";
import type { Setup } from "./lib/types";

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
      <FeedbackLayer inShell={profile != null && !setup.data.required && pathname !== "/setup"} />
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
  if (!profile) return <ProfilePicker />;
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
