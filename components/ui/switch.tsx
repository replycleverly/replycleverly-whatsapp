"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        // Two fixes to the class list as shipped by the shadcn registry, both
        // from it being the Tailwind v4 build in a Tailwind 3.4 project:
        //
        //  * `shadow-xs` is a v4 utility (v3 stops at `shadow-sm`), so it
        //    emitted nothing and the control had no edge at all.
        //  * the OFF track was `bg-input`, which resolves to `--bg-input`
        //    (#f8fafc) — the exact same colour as `--bg-body` in light mode.
        //    With the thumb on `bg-background` too, an unchecked switch was a
        //    white pill with a white thumb on a white page: completely
        //    invisible. Dark mode was fine (#1e293b on #0b1220), which is why
        //    it only showed up in light.
        //
        // The OFF track is `slate-500`, chosen by measurement rather than by
        // eye. WCAG 1.4.11 wants 3:1 for a control against its background, and
        // a mid-tone is the only way one value clears that against a near-white
        // page AND a near-black one, so the off state needs no dark: override:
        //
        //   #f8fafc (`--bg-input`, what shipped)  1.00 light  — invisible
        //   #d1d5db (`--border-soft`)             1.41 light / 1.49 dark — fails
        //   #9ca3af (`--text-dim`)                2.43 light — fails
        //   #64748b (slate-500)                   4.55 light / 3.93 dark — passes
        //
        // The white thumb sits at 4.76:1 on that track, so the on/off state is
        // legible from the thumb position as well as the fill.
        //
        // Repointing `--bg-input` itself was the other option and was rejected:
        // it is what every real input in the app is filled with, so the fix
        // would have repainted far more than a switch.
        "peer group/switch inline-flex shrink-0 items-center rounded-full border border-transparent shadow-sm transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-[1.15rem] data-[size=default]:w-8 data-[size=sm]:h-3.5 data-[size=sm]:w-6 data-[state=checked]:bg-primary data-[state=unchecked]:bg-slate-500",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-background ring-0 transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
