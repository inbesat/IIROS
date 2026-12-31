import type { Dependency } from "../schemas/ports.ts";

/** The environment marker of a Python requirement. The parser keeps it in declaredRange, as in "==1.0 ; os_name == 'nt'". */
export function markerOf(d: Pick<Dependency, "ecosystem" | "declaredRange">): string | null {
  return d.ecosystem === "PyPI" ? /;\s*(.+)$/.exec(d.declaredRange ?? "")?.[1] ?? null : null;
}
