"use client";

import type { ReactNode } from "react";

/** Page title, description and actions shared by every padded WhatsApp Campaigns page (the steps live in the side menu). */
export function WaPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="biz-step-title">{title}</h1>
          <p className="biz-step-desc max-w-2xl" style={{ marginBottom: 0 }}>{description}</p>
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
