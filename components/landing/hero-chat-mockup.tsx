"use client";

import { useEffect, useState } from "react";
import {
  CHAT_CHANNELS,
  CHAT_MESSAGES,
} from "@/lib/public/landing-content";

export function HeroChatMockup() {
  const [activeTab, setActiveTab] = useState(0);
  const channel = CHAT_CHANNELS[activeTab];
  const messages = CHAT_MESSAGES[channel] ?? [];

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveTab((prev) => (prev + 1) % CHAT_CHANNELS.length);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="relative">
      <div className="animate-rc-float max-w-[420px] overflow-hidden rounded-[22px] border border-white/10 bg-white/[0.07] backdrop-blur-xl">
        <div className="flex items-center gap-2 border-b border-white/[0.08] bg-white/[0.05] px-4 py-3">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
          <div className="ml-auto flex items-center gap-1.5 text-xs font-semibold text-white/40">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-rc-green" />
            Omnichannel Inbox · Live
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto px-4 py-2.5 scrollbar-none">
          {CHAT_CHANNELS.map((tab, i) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(i)}
              className={`shrink-0 rounded-full px-3 py-1 text-[0.68rem] font-semibold transition-all duration-200 ${
                i === activeTab
                  ? "bg-rc-yellow text-rc-navy"
                  : "bg-white/[0.07] text-white/45"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="flex h-80 flex-col gap-2 overflow-y-auto px-3.5 py-2.5 scrollbar-none">
          {messages.map((msg, i) => (
            <div key={i}>
              <div className="mb-2 flex items-end gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-[0.7rem] font-semibold text-white/70">
                  U
                </div>
                <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-white/10 px-3.5 py-2.5 text-[0.81rem] leading-snug text-white/85">
                  {msg.user}
                </div>
              </div>
              <div className="flex flex-row-reverse items-end gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rc-yellow text-[0.65rem] font-bold text-rc-navy">
                  AI
                </div>
                <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-rc-yellow px-3.5 py-2.5 text-[0.81rem] font-medium leading-snug text-rc-navy">
                  {msg.ai}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-white/[0.08] px-4 py-3 text-center">
          <span className="font-display text-[0.88rem] font-extrabold tracking-tight text-rc-yellow">
            One AI. One Voice. Everywhere.
          </span>
        </div>
      </div>

      <div
        className="absolute -right-1 top-1.5 z-10 flex animate-rc-float items-center gap-2 whitespace-nowrap rounded-[14px] bg-white px-4 py-2.5 text-[0.77rem] font-semibold text-rc-navy shadow-[0_16px_64px_rgba(15,31,61,0.18)]"
        style={{ animationDuration: "3.5s" }}
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-rc-green" />
        Business Trained AI
      </div>
      <div
        className="absolute bottom-1.5 left-3 z-10 flex animate-rc-float items-center gap-2 whitespace-nowrap rounded-[14px] bg-white px-4 py-2.5 text-[0.77rem] font-semibold text-rc-navy shadow-[0_16px_64px_rgba(15,31,61,0.18)]"
        style={{ animationDuration: "4.5s", animationDelay: "1s" }}
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-rc-yellow" />
        98% CSAT Score
      </div>
    </div>
  );
}
