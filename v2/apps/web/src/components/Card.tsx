import { IconArrowDownRight, IconArrowUpRight, IconMinus } from "@tabler/icons-react";
import { type ReactNode, useId } from "react";
import { Link } from "react-router-dom";
import { TweenFigure } from "./ui";

export function Card({ title, subtitle, action, icon, tone, className, children }: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  tone?: "ok" | "warn" | "go";
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={`pi-card${className ? ` ${className}` : ""}`} aria-labelledby={title ? id : undefined}>
      {title || subtitle || action || icon ? (
        <header className="pi-card-heading">
          <div className="pi-card-lead">
            {icon ? <span className="pi-card-icon" data-tone={tone}>{icon}</span> : null}
            <div className="pi-card-titles">
              {title ? <h2 id={id}>{title}</h2> : null}
              {subtitle ? <p>{subtitle}</p> : null}
            </div>
          </div>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export type Delta = { current: number; previous: number; comparison: string; lowerIsBetter?: boolean };

function DeltaChip({ current, previous, comparison, lowerIsBetter }: Delta) {
  const difference = current - previous;
  const Icon = difference > 0 ? IconArrowUpRight : difference < 0 ? IconArrowDownRight : IconMinus;
  const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
  const amount = previous === 0 && difference !== 0
    ? "From zero"
    : difference === 0 ? "No change" : percent.format(Math.abs(difference / previous));
  const tone = difference === 0 ? undefined : (difference < 0) === Boolean(lowerIsBetter) ? "good" : "warn";
  return (
    <span className="pi-delta" data-tone={tone}>
      <span className="pi-delta-figure">
        <Icon size={15} aria-hidden="true" />
        {difference !== 0 && <span className="visually-hidden">{difference > 0 ? "Up " : "Down "}</span>}
        {amount}{lowerIsBetter && difference !== 0 ? (difference < 0 ? " lower" : " higher") : ""}
      </span>
      <span>vs {comparison}</span>
    </span>
  );
}

export function KpiCard({ label, value, figure, delta, sparkline, to, tone }: {
  label: string;
  value: ReactNode;
  /** Cents. When set, the shown amount eases from the previous figure. */
  figure?: number;
  delta?: Delta;
  sparkline?: ReactNode;
  to?: string;
  tone?: "warn";
}) {
  const content = (
    <>
      <span className="pi-kpi-label">{label}</span>{" "}
      <span className="pi-kpi-value" data-tone={tone}>{figure != null ? <TweenFigure cents={figure} /> : value}</span>{" "}
      {delta ? <DeltaChip {...delta} /> : null}
      {sparkline}
    </>
  );
  return to ? <Link to={to} className="pi-card pi-kpi">{content}</Link> : <div className="pi-card pi-kpi">{content}</div>;
}

export function HeroCard({ label, subtitle, value, figure, delta, sparkline, actions, icon }: {
  label: string;
  subtitle?: string;
  value: ReactNode;
  figure?: number;
  delta: Delta;
  sparkline?: ReactNode;
  actions?: [ReactNode] | [ReactNode, ReactNode];
  icon?: ReactNode;
}) {
  return (
    <Card title={label} subtitle={subtitle} className="pi-hero" icon={icon}>
      <div className="pi-hero-figure">
        <div>
          <div className="pi-hero-value">{figure != null ? <TweenFigure cents={figure} /> : value}</div>
          <DeltaChip {...delta} />
        </div>
        {sparkline}
      </div>
      {actions ? <div className="pi-hero-actions">{actions.map((action, index) => <div key={index}>{action}</div>)}</div> : null}
    </Card>
  );
}

export function AlertBanner({ children, action, tone = "warn" }: {
  children: ReactNode;
  action: ReactNode;
  tone?: "warn" | "ok" | "error";
}) {
  return <div className="pi-banner" data-tone={tone} role={tone === "error" ? "alert" : "status"}><span>{children}</span>{action}</div>;
}
