import type { ReactNode } from "react";
import { PageHeader, Surface } from "../components/ui";

/** A section that's planned but not built yet. It says what's coming so the navigation stays honest. */
export function PlaceholderPage({
  title,
  description,
  planned,
  footer,
}: {
  title: string;
  description: string;
  planned: string[];
  footer?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <Surface className="p-6">
        <p className="font-serif text-lg">Coming soon</p>
        <ul className="mt-3 space-y-1.5 text-sm text-muted">
          {planned.map((item) => (
            <li key={item} className="flex gap-2.5">
              <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-dim" />
              {item}
            </li>
          ))}
        </ul>
      </Surface>
      {footer && <div className="mt-6 text-xs text-dim">{footer}</div>}
    </>
  );
}
