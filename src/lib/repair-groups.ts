// A quoted repair is one labor line plus the parts saved under it. Parts are
// stored as "<repair name> · <part name>", so the repair a part belongs to is
// recovered from that prefix. Every underlying line keeps its own ID.
type Line = {
  id: string;
  description: string;
  kind: "part" | "labor";
  totalCents: number;
};

export type RepairGroup<T extends Line> = {
  id: string;
  label: string;
  lines: T[];
  totalCents: number;
};

const SEPARATOR = " · ";

export function repairGroups<T extends Line>(lines: T[]): RepairGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const line of lines) {
    const parent =
      line.kind === "part"
        ? lines.find(
            (other) =>
              other.kind === "labor" &&
              (line.description === other.description ||
                line.description.startsWith(
                  other.description.slice(0, 130) + SEPARATOR,
                )),
          )
        : undefined;
    const id = parent?.id ?? line.id;
    groups.set(id, [...(groups.get(id) ?? []), line]);
  }
  // Order repairs by where their labor line sits, not by whichever part
  // happened to be saved first, so the customer's request stays on top.
  const position = (grouped: T[]) =>
    lines.indexOf(grouped.find((line) => line.kind === "labor") ?? grouped[0]);
  return [...groups.entries()]
    .sort(([, a], [, b]) => position(a) - position(b))
    .map(([id, grouped]) => ({
      id,
      lines: grouped,
      label:
        grouped.find((line) => line.kind === "labor")?.description ??
        grouped[0].description,
      totalCents: grouped.reduce((total, line) => total + line.totalCents, 0),
    }));
}

/** The part's own name, without its repair name in front. */
export function lineName(line: Line, group: { label: string }) {
  if (line.kind === "labor") return "Labor";
  const prefix = group.label.slice(0, 130) + SEPARATOR;
  return line.description.startsWith(prefix)
    ? line.description.slice(prefix.length)
    : line.description;
}
