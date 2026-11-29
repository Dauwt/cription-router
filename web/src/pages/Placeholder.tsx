import { Card, PageHeader } from "../components/ui";

/** Sections that are planned but not built yet. Each says what it will do so the nav is honest. */
export function PlaceholderPage({ title, description, planned }: { title: string; description: string; planned: string[] }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <Card className="p-6">
        <p className="text-sm font-medium">Coming next</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-500">
          {planned.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-zinc-500">
          Until then, the inherited panel at <a className="text-indigo-600 underline" href="/management.html">/management.html</a>{" "}
          still has every setting.
        </p>
      </Card>
    </>
  );
}
