import raw from "../../../data/resources.json";
import { validateResource, type ResourceRecord } from "./ingest";

/** Validates the curated file with the same checks as the table; a bad record fails the build. */
export function parseResources(value: unknown): ResourceRecord[] {
  if (!Array.isArray(value)) throw new Error("resources.json must be a JSON array");
  const seen = new Set<string>();
  value.forEach((item, index) => {
    const errors = validateResource(item);
    if (errors.length > 0) throw new Error(`resources.json[${index}]: invalid ${errors.join(", ")}`);
    const { slug } = item as ResourceRecord;
    if (seen.has(slug)) throw new Error(`resources.json[${index}]: duplicate slug ${slug}`);
    seen.add(slug);
  });
  return [...(value as ResourceRecord[])].sort((a, b) => a.title.localeCompare(b.title, "id"));
}

const resources = parseResources(raw);

export function getResources(): readonly ResourceRecord[] {
  return resources;
}

export function getResource(slug: string): ResourceRecord | undefined {
  return resources.find((resource) => resource.slug === slug);
}
