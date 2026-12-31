import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../lib/utils.ts";

export type ReceiptVerdict = "safe" | "unsafe" | "unverified";

export type ReceiptItem = {
  /** Left column, usually a package name and version. */
  label: ReactNode;
  /** Right column, usually the reason it is listed. */
  detail: ReactNode;
  tone?: "advisory" | "suspicious" | "muted";
};

export type ReceiptPrinterProps = {
  title: ReactNode;
  verdict: ReceiptVerdict;
  /** Large stamped word. Defaults to SAFE, UNSAFE or UNVERIFIED. */
  stamp?: ReactNode;
  /** One short sentence saying why. */
  message: ReactNode;
  meta?: ReactNode;
  items?: ReceiptItem[];
  /** Shown under the items, for example "and 3 more". */
  more?: ReactNode;
  totals?: [ReactNode, ReactNode][];
  footer?: ReactNode;
  className?: string;
  id?: string;
};

const STAMPS: Record<ReceiptVerdict, string> = { safe: "SAFE", unsafe: "UNSAFE", unverified: "UNVERIFIED" };

/**
 * A paper receipt that feeds out of a printer slot. Pure markup and CSS, so it renders on the server and without
 * scripts; the feed and stamp animations live in globals.css and only run with prefers-reduced-motion: no-preference.
 */
export function ReceiptPrinter({ title, verdict, stamp, message, meta, items = [], more, totals = [], footer, className, id }:
  ReceiptPrinterProps) {
  const lines = items.length + totals.length + (more ? 1 : 0);
  return (
    <section id={id} className={cn("receipt", className)} data-verdict={verdict} aria-labelledby={id ? id + "-title" : undefined}
      style={{ "--receipt-lines": lines } as CSSProperties}>
      <div className="receipt-printer" aria-hidden="true"><span className="receipt-light" /></div>
      <div className="receipt-feed">
        <div className="receipt-paper">
          <h2 id={id ? id + "-title" : undefined} className="receipt-title">{title}</h2>
          {meta && <p className="receipt-meta">{meta}</p>}
          <p className="receipt-stamp"><span>{stamp ?? STAMPS[verdict]}</span></p>
          <p className="receipt-message">{message}</p>
          {items.length > 0 && (
            <ol className="receipt-items">
              {items.map((item, i) => (
                <li key={i} data-tone={item.tone}>
                  <span className="receipt-label">{item.label}</span>
                  <span className="receipt-detail">{item.detail}</span>
                </li>
              ))}
            </ol>
          )}
          {more && <p className="receipt-more">{more}</p>}
          {totals.length > 0 && (
            <dl className="receipt-totals">
              {totals.map(([label, value], i) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          )}
          {footer && <p className="receipt-footer">{footer}</p>}
        </div>
      </div>
    </section>
  );
}
