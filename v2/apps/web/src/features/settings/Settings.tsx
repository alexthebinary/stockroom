import { Button, Group, NumberInput, Select, Stack, Switch, Text, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertBanner, Card } from "../../components/Card";
import { DataTable, type Column } from "../../components/DataTable";
import { useBlurErrors } from "../../components/form";
import { PageTabPanel, PageTabs } from "../../components/PageTabs";
import { StatusPill } from "../../components/StatusPill";
import { Loading, PageHeader, Problem, toastErr, toastOk } from "../../components/ui";
import { del, get, post, type Profile, put } from "../../lib/api";
import { JOB_LABEL } from "../../lib/profile";
import type { Setup, Vendor, Warehouse } from "../../lib/types";
import { formatAccount, postingAccountOptions, type PostingAccount, useAccountAssignments } from "./accountAssignments";
import { CompaniesPanel, TestCompanyNotice, useCompanies } from "./Companies";
import { SalesChannels } from "./SalesChannels";
import { TransactionMap } from "./TransactionMap";
import { VendorImport } from "./VendorImport";

type ChartAccount = PostingAccount & { parentId: number | null };

const SETTINGS_TABS = [
  { value: "team", label: "Team" },
  { value: "places", label: "Warehouses & vendors" },
  { value: "accounts", label: "Accounts" },
  { value: "txmap", label: "Transaction map" },
  { value: "company", label: "Company" },
  { value: "channels", label: "Sales channels" },
];

const JOB_STATUS: Record<Profile["job"], string> = {
  ADMIN: "OPEN",
  ACCOUNTING: "PAID",
  CLERK: "NONE",
};

const accountTypeLabel = (type: string) => type.charAt(0) + type.slice(1).toLowerCase();

export function Settings() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "";
  const active = SETTINGS_TABS.some(({ value }) => value === tab) ? tab : "team";
  return (
    <div className="pi-pilot">
      <PageHeader title="Settings" subtitle="Team, places, accounts, posting rules and company." />
      <PageTabs tabs={SETTINGS_TABS} value={active} label="Settings views" keepMounted onChange={(value) => setParams((previous) => {
        const next = new URLSearchParams(previous);
        if (value && value !== "team") next.set("tab", value);
        else next.delete("tab");
        return next;
      }, { replace: true })}>
        <PageTabPanel value="team" className="tab-fade">
          <Team />
        </PageTabPanel>
        <PageTabPanel value="places" className="tab-fade">
          <Places />
        </PageTabPanel>
        <PageTabPanel value="accounts" className="tab-fade">
          <Accounts />
        </PageTabPanel>
        <PageTabPanel value="txmap" className="tab-fade">
          <TransactionMap />
        </PageTabPanel>
        <PageTabPanel value="company" className="tab-fade">
          <Company />
        </PageTabPanel>
        <PageTabPanel value="channels" className="tab-fade">
          {active === "channels" ? <SalesChannels /> : null}
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}

function Team() {
  const profiles = useQuery({ queryKey: ["profiles"], queryFn: () => get<Profile[]>("/profiles") });
  const remove = async (p: Profile) => {
    try {
      await put(`/profiles/${p.id}`, { isActive: false });
      toastOk(`${p.name} removed`);
      await profiles.refetch();
    } catch (error) {
      toastErr(error);
    }
  };
  const columns: Column<Profile>[] = [
    { key: "name", label: "Name", primary: true, strong: true, render: (p) => p.name },
    { key: "role", label: "Role", width: 160, render: (p) => <StatusPill status={JOB_STATUS[p.job]} label={JOB_LABEL[p.job]} /> },
    {
      key: "actions",
      label: "Actions",
      srOnly: true,
      action: true,
      width: 110,
      render: (p) => (
        <Button size="xs" variant="subtle" color="red" onClick={() => remove(p)}>
          Remove
        </Button>
      ),
    },
  ];
  return (
    <Card title="Team" subtitle='No passwords: each person taps their name on their device. People add themselves from the "Who&#39;s working?" screen.'>
      {profiles.error ? (
        <Problem error={profiles.error} retry={profiles.refetch} />
      ) : profiles.isLoading ? (
        <Loading />
      ) : (
        <DataTable
          label="Team members"
          rows={profiles.data ?? []}
          rowKey={(p) => p.id}
          empty="No team members yet."
          columns={columns}
          phone={(p) => ({
            title: p.name,
            meta: JOB_LABEL[p.job],
            aside: (
              <Button size="xs" variant="subtle" color="red" onClick={() => remove(p)}>
                Remove
              </Button>
            ),
          })}
        />
      )}
    </Card>
  );
}

function Places() {
  const queryClient = useQueryClient();
  const [warehouse, setWarehouse] = useState({ code: "", name: "" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const errors = useBlurErrors();
  const addWarehouse = async () => {
    if (busy || !errors.submit(Boolean(warehouse.code.trim() && warehouse.name.trim()))) return;
    setBusy(true);
    setFailed("");
    try {
      const created = await post<Warehouse>("/warehouses", { code: warehouse.code, name: warehouse.name });
      setWarehouse({ code: "", name: "" });
      errors.reset();
      toastOk(`${created.name} added`);
      await queryClient.invalidateQueries({ queryKey: ["warehouses"] });
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const blankVendor = { name: "", kind: "SUPPLIER" as Vendor["kind"], paymentTermsDays: 30, email: "" };
  const [vendor, setVendor] = useState(blankVendor);
  const [vendorBusy, setVendorBusy] = useState(false);
  const [vendorFailed, setVendorFailed] = useState("");
  const vendorErrors = useBlurErrors();
  const addVendor = async () => {
    if (vendorBusy || !vendorErrors.submit(Boolean(vendor.name.trim()))) return;
    setVendorBusy(true);
    setVendorFailed("");
    try {
      const created = await post<Vendor>("/vendors", { ...vendor, name: vendor.name.trim(), email: vendor.email.trim() || undefined });
      setVendor(blankVendor);
      vendorErrors.reset();
      toastOk(`${created.name} added`);
      await queryClient.invalidateQueries({ queryKey: ["vendors"] });
    } catch (error) {
      setVendorFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setVendorBusy(false);
    }
  };
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const vendors = useQuery({ queryKey: ["vendors"], queryFn: () => get<Vendor[]>("/vendors") });

  const warehouseColumns: Column<Warehouse>[] = [
    { key: "code", label: "Code", mono: true, strong: true, width: 120, render: (w) => w.code },
    { key: "name", label: "Warehouse", primary: true, render: (w) => w.name },
    {
      key: "status",
      label: "Status",
      width: 110,
      render: (w) => <StatusPill status={w.isSample ? "DRAFT" : "PAID"} label={w.isSample ? "Sample" : "Active"} />,
    },
  ];
  const vendorColumns: Column<Vendor>[] = [
    { key: "name", label: "Vendor", primary: true, strong: true, render: (v) => v.name },
    {
      key: "kind",
      label: "Kind",
      width: 130,
      render: (v) => <StatusPill status={v.kind === "CARRIER" ? "OPEN" : "NONE"} label={v.kind === "CARRIER" ? "Carrier" : "Supplier"} />,
    },
    { key: "terms", label: "Terms", align: "right", width: 110, render: (v) => `${v.paymentTermsDays} days` },
  ];

  return (
    <Stack gap="md">
      <Card title="Warehouses" subtitle="Stock locations for receiving, counts and transfers.">
        <Stack gap="md">
          {warehouses.error ? (
            <Problem error={warehouses.error} retry={warehouses.refetch} />
          ) : warehouses.isLoading ? (
            <Loading />
          ) : (
            <DataTable
              label="Warehouses"
              rows={warehouses.data ?? []}
              rowKey={(w) => w.id}
              empty="No warehouses yet. Add one below."
              columns={warehouseColumns}
              phone={(w) => ({
                title: w.name,
                meta: w.code,
                aside: <StatusPill status={w.isSample ? "DRAFT" : "PAID"} label={w.isSample ? "Sample" : "Active"} />,
              })}
            />
          )}
          <form aria-label="Add a warehouse" noValidate onSubmit={(e) => { e.preventDefault(); void addWarehouse(); }}>
            <Stack gap="sm">
              {failed ? (
                <AlertBanner tone="error" action={null}>
                  <strong>The warehouse was not added.</strong> {failed} Nothing was saved; fix it and press Add warehouse again.
                </AlertBanner>
              ) : null}
              <Group align="flex-end" wrap="wrap" gap="sm">
                <TextInput
                  label="Code"
                  withAsterisk
                  placeholder="e.g. EAST"
                  value={warehouse.code}
                  maxLength={12}
                  onChange={(e) => setWarehouse({ ...warehouse, code: e.currentTarget.value })}
                  onBlur={errors.blur("code")}
                  error={errors.show("code", warehouse.code.trim() ? null : "Type a short code, like EAST.")}
                  w={{ base: "100%", xs: 120 }}
                />
                <TextInput
                  label="Name"
                  withAsterisk
                  placeholder="e.g. East warehouse"
                  value={warehouse.name}
                  onChange={(e) => setWarehouse({ ...warehouse, name: e.currentTarget.value })}
                  onBlur={errors.blur("name")}
                  error={errors.show("name", warehouse.name.trim() ? null : "Type the warehouse name.")}
                  style={{ flex: "1 1 200px" }}
                />
                <Button type="submit" loading={busy}>
                  Add warehouse
                </Button>
              </Group>
            </Stack>
          </form>
        </Stack>
      </Card>
      <Card
        title="Vendors"
        subtitle="Suppliers and freight carriers."
        action={
          <VendorImport onApplied={() => queryClient.invalidateQueries({ queryKey: ["vendors"] })} />
        }
      >
        <Stack gap="md">
        {vendors.error ? (
          <Problem error={vendors.error} retry={vendors.refetch} />
        ) : vendors.isLoading ? (
          <Loading />
        ) : (
          <DataTable
            label="Vendors"
            rows={vendors.data ?? []}
            rowKey={(v) => v.id}
            empty="No vendors yet. Add one below, or paste rows."
            columns={vendorColumns}
            selectable={{
              filename: "vendors.csv",
              actions: (selected, clear) => <VendorImport vendors={selected} onApplied={async () => {
                clear();
                await queryClient.invalidateQueries({ queryKey: ["vendors"] });
              }} />,
            }}
            phone={(v) => ({
              title: v.name,
              meta: `${v.paymentTermsDays} days`,
              aside: <StatusPill status={v.kind === "CARRIER" ? "OPEN" : "NONE"} label={v.kind === "CARRIER" ? "Carrier" : "Supplier"} />,
            })}
          />
        )}
        <form aria-label="Add a vendor" noValidate onSubmit={(e) => { e.preventDefault(); void addVendor(); }}>
          <Stack gap="sm">
            {vendorFailed ? (
              <AlertBanner tone="error" action={null}>
                <strong>The vendor was not added.</strong> {vendorFailed} Nothing was saved; fix it and press Add vendor again.
              </AlertBanner>
            ) : null}
            <Group align="flex-end" wrap="wrap" gap="sm">
              <TextInput
                label="Name"
                withAsterisk
                placeholder="e.g. Acme Robotics"
                value={vendor.name}
                onChange={(e) => setVendor({ ...vendor, name: e.currentTarget.value })}
                onBlur={vendorErrors.blur("name")}
                error={vendorErrors.show("name", vendor.name.trim() ? null : "Type the vendor name.")}
                style={{ flex: "1 1 200px" }}
              />
              <Select
                label="Kind"
                value={vendor.kind}
                allowDeselect={false}
                data={[{ value: "SUPPLIER", label: "Supplier" }, { value: "CARRIER", label: "Freight carrier" }]}
                onChange={(kind) => setVendor({ ...vendor, kind: (kind ?? "SUPPLIER") as Vendor["kind"] })}
                w={{ base: "100%", xs: 160 }}
              />
              <NumberInput
                label="Terms (days)"
                min={0}
                max={365}
                allowDecimal={false}
                value={vendor.paymentTermsDays}
                onChange={(v) => setVendor({ ...vendor, paymentTermsDays: Number(v) || 0 })}
                w={{ base: "100%", xs: 120 }}
              />
              <TextInput
                label="Email"
                type="email"
                placeholder="Optional"
                value={vendor.email}
                onChange={(e) => setVendor({ ...vendor, email: e.currentTarget.value })}
                style={{ flex: "1 1 200px" }}
              />
              <Button type="submit" loading={vendorBusy}>
                Add vendor
              </Button>
            </Group>
          </Stack>
        </form>
        </Stack>
      </Card>
    </Stack>
  );
}

function Accounts() {
  const { accounts, rules, repoint, saving } = useAccountAssignments();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ code: "", name: "", type: "ASSET" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const errors = useBlurErrors();
  const add = async () => {
    if (busy || !errors.submit(Boolean(form.code && form.name))) return;
    setBusy(true);
    setFailed("");
    try {
      const normalSide = ["ASSET", "EXPENSE"].includes(form.type) ? "DEBIT" : "CREDIT";
      await post("/accounts", { ...form, normalSide });
      setForm({ code: "", name: "", type: "ASSET" });
      errors.reset();
      toastOk("Account added");
      await Promise.all([accounts.refetch(), queryClient.invalidateQueries({ queryKey: ["transaction-map"] })]);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const accountColumns: Column<ChartAccount>[] = [
    { key: "code", label: "Code", mono: true, strong: true, width: 96, render: (a) => a.code },
    {
      key: "name",
      label: "Account",
      primary: true,
      render: (a) => (
        <span style={{ paddingLeft: a.parentId ? "var(--space-4)" : 0, fontWeight: a.isHeader ? 600 : undefined }}>
          {a.name}
        </span>
      ),
    },
    {
      key: "type",
      label: "Type",
      width: 130,
      render: (a) => <StatusPill status={a.isHeader ? "OPEN" : "NONE"} label={accountTypeLabel(a.type)} />,
    },
  ];
  return (
    <Stack gap="md">
      <Card title="Account assignment" subtitle="Choose the default account for each posting role. Changes affect new entries only.">
        {rules.error || accounts.error ? (
          <Problem error={rules.error ?? accounts.error} retry={() => { void rules.refetch(); void accounts.refetch(); }} />
        ) : rules.isLoading ? (
          <Loading />
        ) : (
          <Stack gap={0} role="list" aria-label="Account assignment">
            {(rules.data ?? []).map((r, index, list) => (
              <Group
                key={r.role}
                role="listitem"
                justify="space-between"
                align="center"
                gap="sm"
                wrap="wrap"
                py="xs"
                style={{ borderBottom: index === list.length - 1 ? "0" : "1px solid var(--line)" }}
              >
                <Text size="sm" fw={500} style={{ flex: "1 1 200px" }}>{r.label}</Text>
                <Select
                  aria-label={r.label}
                  placeholder={accounts.isLoading ? "Loading…" : formatAccount(r.account)}
                  disabled={accounts.isLoading || saving}
                  data={postingAccountOptions(accounts.data ?? [], r.role)}
                  value={String(r.account.id)}
                  onChange={(v) => repoint(r.role, v)}
                  allowDeselect={false}
                  w={{ base: "100%", sm: 280 }}
                />
              </Group>
            ))}
          </Stack>
        )}
      </Card>
      <Card title="Chart of accounts" subtitle="Standard and custom general ledger accounts.">
        <Stack gap="md">
          {accounts.error ? (
            <Problem error={accounts.error} retry={accounts.refetch} />
          ) : accounts.isLoading ? (
            <Loading />
          ) : (
            <DataTable
              label="Chart of accounts"
              rows={(accounts.data ?? []) as ChartAccount[]}
              rowKey={(a) => a.id}
              empty="No accounts yet."
              columns={accountColumns}
              phone={(a) => ({
                title: (
                  <span style={{ paddingLeft: a.parentId ? "var(--space-3)" : 0, fontWeight: a.isHeader ? 600 : undefined }}>
                    {a.code} {a.name}
                  </span>
                ),
                meta: a.isHeader ? "Header account" : undefined,
                aside: <StatusPill status={a.isHeader ? "OPEN" : "NONE"} label={accountTypeLabel(a.type)} />,
              })}
            />
          )}
          <form noValidate onSubmit={(e) => { e.preventDefault(); void add(); }}>
            <Stack gap="sm">
              {failed ? (
                <AlertBanner tone="error" action={null}>
                  <strong>The account was not added.</strong> {failed} Nothing was saved; fix it and press Add again.
                </AlertBanner>
              ) : null}
              <Group align="flex-end" wrap="wrap" gap="sm">
                <TextInput
                  label="Code"
                  withAsterisk
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.currentTarget.value })}
                  onBlur={errors.blur("code")}
                  error={errors.show("code", form.code ? null : "Type the account code.")}
                  w={{ base: "100%", xs: 100 }}
                />
                <TextInput
                  label="Name"
                  withAsterisk
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.currentTarget.value })}
                  onBlur={errors.blur("name")}
                  error={errors.show("name", form.name ? null : "Type the account name.")}
                  style={{ flex: "1 1 200px" }}
                />
                <Select
                  label="Type"
                  data={["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]}
                  value={form.type}
                  onChange={(v) => setForm({ ...form, type: v ?? "ASSET" })}
                  allowDeselect={false}
                  w={{ base: "100%", xs: 150 }}
                />
                <Button variant="light" type="submit" loading={busy}>
                  Add
                </Button>
              </Group>
            </Stack>
          </form>
        </Stack>
      </Card>
    </Stack>
  );
}

function Company() {
  const queryClient = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  const companies = useCompanies();
  const [failed, setFailed] = useState("");
  const clear = async () => {
    setFailed("");
    try {
      await del("/setup/sample-data");
      toastOk("Sample data cleared");
      queryClient.invalidateQueries();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    }
  };
  return (
    <Stack gap="md">
      <TestCompanyNotice />
      <Card
        title="Company"
        subtitle="Business details and workspace options."
        action={
          <Button component={Link} to="/setup" variant="light" style={{ flex: "none" }}>
            Open setup
          </Button>
        }
      >
        {setup.error ? (
          <Problem error={setup.error} retry={setup.refetch} />
        ) : setup.isLoading ? (
          <Loading />
        ) : setup.data?.company ? (
          <Stack gap="md">
            <div>
              <Text fw={600} size="lg">{setup.data.company.name}</Text>
              {setup.data.company.address || setup.data.company.homeState ? (
                <Text size="sm" c="dimmed">
                  {[setup.data.company.address, setup.data.company.homeState].filter(Boolean).join(" · ")}
                </Text>
              ) : null}
            </div>
            <Switch
              label="Beta feedback tab"
              description="The Feedback tab on the right edge of every screen, for testers to pin notes."
              checked={setup.data.company.feedbackEnabled}
              onChange={async (event) => {
                const c = setup.data!.company;
                setFailed("");
                try {
                  await put("/setup/company", { name: c.name, address: c.address ?? undefined, homeState: c.homeState ?? undefined, fiscalYearStartMonth: c.fiscalYearStartMonth, feedbackEnabled: event.currentTarget.checked });
                  await queryClient.invalidateQueries({ queryKey: ["setup"] });
                } catch (error) {
                  setFailed(error instanceof Error ? error.message : String(error));
                  toastErr(error);
                }
              }}
            />
            {failed ? (
              <AlertBanner tone="error" action={null}>
                <strong>That change was not saved.</strong> {failed} Nothing was saved.
              </AlertBanner>
            ) : null}
          </Stack>
        ) : null}
      </Card>
      {setup.data?.sample.loaded ? (
        <AlertBanner
          tone="warn"
          action={
            <Button size="xs" color="red" variant="light" style={{ flex: "none" }} onClick={clear} disabled={!setup.data.sample.canClear}>
              Clear sample data
            </Button>
          }
        >
          <strong>Sample data loaded.</strong>{" "}
          {setup.data.sample.canClear
            ? "Remove the sample warehouse, vendors and items before going live."
            : "Sample data can't be cleared once orders, scans or entries exist. For a clean company, reset this install (see the README: npm run fresh)."}
        </AlertBanner>
      ) : null}
      {companies.data?.enabled ? (
        <Card title="Test companies" subtitle="Try Profit.Doctor from the first screen without affecting your main books.">
          <CompaniesPanel />
        </Card>
      ) : null}
    </Stack>
  );
}
