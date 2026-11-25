"use client";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMounted } from "@/hooks/use-mounted";
import { useThemeMode } from "@/hooks/use-theme-mode";
import { cn } from "@/lib/utils";
import type { ThemeMode } from "@/lib/theme/types";
import { Check, Monitor, Moon, Sun } from "lucide-react";

const THEME_OPTIONS: Array<{
  value: ThemeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

type ThemeSelectorProps = {
  variant?: "default" | "landing" | "sidebar";
  align?: "start" | "center" | "end";
  showLabel?: boolean;
};

function ThemeSelectorPlaceholder({
  variant = "default",
}: Pick<ThemeSelectorProps, "variant">) {
  if (variant === "sidebar") {
    return (
      <div
        className="h-10 w-full animate-pulse rounded-[10px] bg-muted"
        aria-hidden
      />
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      disabled
      aria-hidden
      tabIndex={-1}
      className={cn(
        "size-9 shrink-0 rounded-[10px] md:size-10",
        variant === "landing"
          ? "text-rc-gray-600"
          : "text-muted-foreground",
      )}
    >
      <Monitor className="size-4 opacity-50" aria-hidden />
    </Button>
  );
}

export function ThemeSelector({
  variant = "default",
  align = "end",
  showLabel = false,
}: ThemeSelectorProps) {
  const mounted = useMounted();
  const { themeMode, isSaving, setThemeMode } = useThemeMode();

  if (!mounted) {
    return <ThemeSelectorPlaceholder variant={variant} />;
  }

  const activeOption =
    THEME_OPTIONS.find((option) => option.value === themeMode) ??
    THEME_OPTIONS[2];
  const ActiveIcon = activeOption.icon;

  if (variant === "sidebar") {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            disabled={isSaving}
            className="h-10 w-full justify-start gap-2 rounded-[10px] px-2 font-normal text-content-medium hover:bg-sidebar-accent hover:text-sidebar-foreground"
            aria-label="Select theme"
          >
            <ActiveIcon className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 text-left">{activeOption.label} theme</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="top"
          className="w-[calc(var(--radix-dropdown-menu-trigger-width))] rounded-[12px] border-border"
        >
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const isActive = themeMode === option.value;

            return (
              <DropdownMenuItem
                key={option.value}
                className="cursor-pointer gap-2 rounded-[8px]"
                onClick={() => void setThemeMode(option.value)}
              >
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                <span className="flex-1">{option.label}</span>
                {isActive ? (
                  <Check className="size-4 text-foreground" aria-hidden />
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isSaving}
          className={cn(
            "size-9 shrink-0 rounded-[10px] md:size-10",
            variant === "landing"
              ? "text-rc-gray-600 hover:bg-rc-off-white hover:text-rc-navy"
              : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
          )}
          aria-label="Select theme"
        >
          <ActiveIcon className="size-4" aria-hidden />
          {showLabel ? (
            <span className="sr-only">{activeOption.label}</span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-40 rounded-[12px] border-border"
      >
        {THEME_OPTIONS.map((option) => {
          const Icon = option.icon;
          const isActive = themeMode === option.value;

          return (
            <DropdownMenuItem
              key={option.value}
              className="cursor-pointer gap-2 rounded-[8px]"
              onClick={() => void setThemeMode(option.value)}
            >
              <Icon className="size-4 text-muted-foreground" aria-hidden />
              <span className="flex-1">{option.label}</span>
              {isActive ? (
                <Check className="size-4 text-foreground" aria-hidden />
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ThemeMenuItems() {
  const mounted = useMounted();
  const { themeMode, isSaving, setThemeMode } = useThemeMode();

  if (!mounted) {
    return null;
  }

  return (
    <>
      {THEME_OPTIONS.map((option) => {
        const Icon = option.icon;
        const isActive = themeMode === option.value;

        return (
          <DropdownMenuItem
            key={option.value}
            className="cursor-pointer gap-2 rounded-[8px]"
            disabled={isSaving}
            onClick={() => void setThemeMode(option.value)}
          >
            <Icon className="size-4 text-muted-foreground" aria-hidden />
            <span className="flex-1">{option.label}</span>
            {isActive ? (
              <Check className="size-4 text-foreground" aria-hidden />
            ) : null}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}
