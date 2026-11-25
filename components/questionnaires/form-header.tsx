import type { FormLook } from "@/lib/questionnaires/definitions";

/**
 * The top of a questionnaire form: logo, business name, title and
 * description, in the layout the business chose. Used by the public form and
 * the builder's preview, so both look identical. Needs the `.rcx` styles.
 */
export function FormHeader({
  look,
  businessName,
  title,
  description,
}: {
  look: FormLook;
  businessName: string;
  title: string;
  description?: string | null;
}) {
  const company = look.company?.trim() || businessName;
  const layout = look.layout === "centered" ? "center" : look.layout;

  return (
    <div className={`fhead ${layout}`}>
      <div className="brandrow">
        {look.logo && (
          // eslint-disable-next-line @next/next/no-img-element -- a small data-URL logo uploaded by the business
          <img className="logo" src={look.logo} alt={`${company} logo`} />
        )}
        {company && <span className="brandname">{company}</span>}
      </div>
      <h1 className="ftitle">{title}</h1>
      {description && (
        <p className="fdesc" style={{ margin: "8px 0 0", whiteSpace: "pre-line" }}>
          {description}
        </p>
      )}
    </div>
  );
}
