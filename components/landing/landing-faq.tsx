"use client";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { FAQ_ITEMS } from "@/lib/public/landing-content";

export function LandingFaq() {
  return (
    <Accordion
      type="single"
      collapsible
      defaultValue="item-0"
      className="mx-auto mt-12 max-w-3xl space-y-1"
    >
      {FAQ_ITEMS.map(([question, answer], index) => (
        <AccordionItem
          key={question}
          value={`item-${index}`}
          className="overflow-hidden rounded-xl border border-rc-gray-100 border-b bg-white"
        >
          <AccordionTrigger className="px-6 py-5 text-[0.93rem] font-semibold text-rc-navy hover:bg-rc-off-white/50 hover:no-underline [&>svg]:size-5 [&>svg]:text-rc-yellow">
            {question}
          </AccordionTrigger>
          <AccordionContent className="px-6 pb-5 text-[0.87rem] leading-relaxed text-rc-gray-600">
            {answer}
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
