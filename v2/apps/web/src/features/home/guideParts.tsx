import { Text } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * Building blocks for the About wiki. The diagrams are plain HTML and CSS
 * (guide.css), so the text stays real, reads aloud in order, follows the
 * light and dark tokens, and reflows to one column on a phone.
 */

export type Tone = "none" | "money" | "move" | "review" | "fail";

export function Tag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className="g-tag" data-tone={tone}>{children}</span>;
}

export function WikiSection({ id, kicker, title, lead, children }: {
  id: string; kicker?: string; title: string; lead?: ReactNode; children: ReactNode;
}) {
  return (
    <section id={id} className="g-section" aria-labelledby={`${id}-title`}>
      <header className="g-section-head">
        {kicker ? <span className="g-kicker">{kicker}</span> : null}
        <h2 id={`${id}-title`}>{title}</h2>
        {lead ? <p className="g-lead">{lead}</p> : null}
      </header>
      {children}
    </section>
  );
}

/** A captioned diagram. The caption says what the picture shows in one line. */
export function Figure({ caption, children, wide }: { caption: string; children: ReactNode; wide?: boolean }) {
  return (
    <figure className="g-figure" data-wide={wide || undefined}>
      {children}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export type Step = { code?: string; title: string; body: ReactNode; tag?: { tone: Tone; text: string } };

/** Boxes joined by arrows: left to right on a wide screen, top to bottom on a phone. */
export function Flow({ label, steps }: { label: string; steps: Step[] }) {
  return (
    <ol className="g-flow" aria-label={label} style={{ ["--n" as string]: steps.length }}>
      {steps.map((step) => (
        <li key={step.title} className="g-node">
          {step.code ? <span className="g-code">{step.code}</span> : null}
          <strong className="g-node-title">{step.title}</strong>
          {step.tag ? <Tag tone={step.tag.tone}>{step.tag.text}</Tag> : null}
          <span className="g-node-body">{step.body}</span>
        </li>
      ))}
    </ol>
  );
}

export type Beat = { who: "Shopify" | "Profit.Doctor" | "You"; title: string; body: ReactNode };

/** Who does what, in order. */
export function Timeline({ label, beats }: { label: string; beats: Beat[] }) {
  return (
    <ol className="g-timeline" aria-label={label}>
      {beats.map((beat) => (
        <li key={beat.title}>
          <span className="g-who" data-who={beat.who}>{beat.who}</span>
          <div>
            <strong>{beat.title}</strong>
            <Text size="sm" c="var(--text-muted)">{beat.body}</Text>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Callout({ tone = "none", title, children }: { tone?: "none" | "warn" | "ok"; title: string; children: ReactNode }) {
  return (
    <aside className="g-callout" data-tone={tone}>
      <strong>{title}</strong>
      <div>{children}</div>
    </aside>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="g-facts">
      {items.map(([term, detail]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One folded entry under Screen reference: a native disclosure, so find-in-page and the keyboard just work. */
export function RefItem({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <details className="g-ref-item">
      <summary>
        <span className="g-ref-title">{title}</span>
        {lead ? <span className="g-ref-lead">{lead}</span> : null}
      </summary>
      <div className="g-ref-body">{children}</div>
    </details>
  );
}
