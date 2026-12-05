/** Ready-made journeys: picking one opens it in the builder, where every card can be changed. */
import Link from "next/link";

import { PRESETS, PRESET_GROUPS } from "@/lib/whatsapp-campaigns/journey-tree";

export function JourneyTemplates({ builderHref }: { builderHref: string }) {
  return (
    <>
      {PRESET_GROUPS.map((group) => (
        <section key={group} className="mb-5">
          <h2 className="mb-2 font-display text-[15px] font-bold">{group}</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {PRESETS.filter((p) => p.group === group).map((p) => (
              <Link key={p.key} href={`${builderHref}?start=${p.key}`} className="wa-tile block px-4 py-3 font-display text-[14px] font-bold">
                {p.title}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
