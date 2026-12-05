"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Textarea } from "@/components/ui/textarea";
import { saveWaSettingsAction } from "@/lib/whatsapp-campaigns/automation-actions";
import { MAX_CUSTOM_REPLY, UNSUBSCRIBE_REPLIES } from "@/lib/whatsapp-campaigns/unsubscribe";

export type UnsubscribeSettings = { unsubscribeReplyEnabled: boolean; unsubscribeReplyText: string | null };

export function UnsubscribeCard({ initial }: { initial: UnsubscribeSettings }) {
  const [enabled, setEnabled] = useState(initial.unsubscribeReplyEnabled);
  const [text, setText] = useState(initial.unsubscribeReplyText ?? "");
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const r = await saveWaSettingsAction({ unsubscribeReplyEnabled: enabled, unsubscribeReplyText: text });
      if ("error" in r) toast.error(r.error);
      else toast.success("Saved.");
    });

  return (
    <section className="wa-card border border-border p-5">
      <h2 className="font-display text-base font-bold">Unsubscribe confirmation</h2>
      <p className="mt-1 max-w-2xl text-[13.5px] text-muted-foreground">Customers who received a campaign and reply STOP are removed from all campaigns automatically - that always happens. Your AI agent answers them like any other message. Turn this on only if you also want a short, standard confirmation sent automatically.</p>
      <label className="mt-3 flex items-center gap-2 text-[13.5px]">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="size-4" />
        Also send a confirmation when someone unsubscribes
      </label>
      {enabled ? (
        <div className="mt-3 max-w-2xl">
          <Textarea className="dashboard-input min-h-[80px]" value={text} maxLength={MAX_CUSTOM_REPLY} onChange={(e) => setText(e.target.value)} placeholder={`Leave blank to use the built-in wording: “${UNSUBSCRIBE_REPLIES.en}”`} />
          <p className="mt-1.5 text-[12.5px] text-muted-foreground">Blank = built-in wording in English, Arabic or Hindi, matching what the customer wrote. Your own text is sent as written to everyone, so write it in the language your customers use. Don&apos;t include an offer. Your AI agent may also answer the STOP message; if customers see two replies, switch this off.</p>
        </div>
      ) : null}
      <button type="button" className="btn-secondary mt-3" disabled={pending} onClick={save}>Save</button>
    </section>
  );
}
