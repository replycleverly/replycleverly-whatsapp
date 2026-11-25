"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type AgentTypeCardProps = {
  title: string;
  description: string;
  icon: LucideIcon;
  iconColor: string;
  iconBg: string;
  iconBorder: string;
  selected: boolean;
  onSelect: () => void;
};

export function AgentTypeCard({
  title,
  description,
  icon: Icon,
  iconColor,
  iconBg,
  iconBorder,
  selected,
  onSelect,
}: AgentTypeCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn("biz-agent-type-opt", selected && "active")}
    >
      <div
        className="mx-auto mb-2.5 flex size-11 items-center justify-center rounded-[12px]"
        style={{
          background: iconBg,
          border: `1.5px solid ${iconBorder}`,
        }}
      >
        <Icon className="size-[22px]" style={{ color: iconColor }} aria-hidden />
      </div>
      <div className="mb-[5px] font-display text-[13.5px] font-bold text-[var(--text-primary)]">
        {title}
      </div>
      <div className="text-[13px] leading-[1.5] text-[var(--text-muted)]">
        {description}
      </div>
    </button>
  );
}
