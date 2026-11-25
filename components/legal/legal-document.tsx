import type { LegalSection } from "@/lib/public/legal-content";

export function LegalDocument({ sections }: { sections: LegalSection[] }) {
  return (
    <div className="space-y-10 md:space-y-12">
      {sections.map((section, index) => (
        <section
          key={section.id}
          id={section.id}
          className="scroll-mt-28 border-b border-rc-gray-100 pb-10 last:border-b-0 last:pb-0 md:pb-12"
        >
          <h2 className="font-display text-xl font-bold tracking-tight text-rc-navy md:text-2xl">
            <span className="mr-2 text-rc-yellow">{String(index + 1).padStart(2, "0")}.</span>
            {section.title}
          </h2>
          <div className="mt-4 space-y-4">
            {section.paragraphs.map((paragraph, paragraphIndex) => (
              <p
                key={`${section.id}-${paragraphIndex}`}
                className="text-sm leading-relaxed text-rc-gray-400 md:text-[0.95rem]"
              >
                {paragraph}
              </p>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
