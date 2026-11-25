/** The artwork class (colour) for each starter template, as in the approved design. */
export const ART_CLASS: Record<string, string> = {
  nps: "a-nps",
  csat: "a-csat",
  ces: "a-ces",
  support: "a-sup",
  service: "a-service",
  cx: "a-cx",
  product: "a-prod",
  event: "a-event",
  reg: "a-reg",
};

export function artClass(template: string | null): string {
  return ART_CLASS[template ?? "nps"] ?? ART_CLASS.nps;
}

const ROW_NPS =
  '<span class="row"><em></em><em></em><em class="d"></em><em class="d"></em><em class="a"></em><em class="a"></em><em class="p"></em><em class="p"></em></span>';
const STARS = '<span class="st">★★★★★</span>';

/** The little sheet of paper on each card. Fixed markup, no user input. */
const PAPER: Record<string, string> = {
  nps: `<i></i>${ROW_NPS}<i></i>`,
  csat: `<i></i>${STARS}<i></i>`,
  ces: '<i></i><span class="row"><em></em><em></em><em></em><em class="p"></em><em></em><em></em><em></em></span><i></i>',
  support:
    '<span class="ck"><u></u><i style="flex:1"></i></span><span class="ck"><u></u><i style="flex:1"></i></span><i></i>',
  service: `${STARS}<i></i><i></i>`,
  cx: `${ROW_NPS}${STARS}`,
  product: '<i></i><i></i><span class="row"><em class="a"></em><em class="a"></em><em></em></span>',
  event: '<i></i><span class="row"><em class="p"></em><em class="p"></em><em></em></span><i></i>',
  reg: '<i></i><i style="height:8px;background:#CBD5E1"></i><i style="height:8px;background:#CBD5E1"></i>',
};

/** The coloured picture on a template card: its name over a small sheet of paper. */
export function TemplateArt({ template, label }: { template: string; label: string }) {
  return (
    <span className={`art ${artClass(template)}`} aria-hidden>
      <b>{label}</b>
      <span className="paper" dangerouslySetInnerHTML={{ __html: PAPER[template] ?? PAPER.nps }} />
    </span>
  );
}
