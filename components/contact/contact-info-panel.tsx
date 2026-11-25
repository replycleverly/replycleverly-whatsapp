import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Calendar, Clock, Mail, MessageSquare, Phone } from "lucide-react";
import Link from "next/link";

const CONTACT_ITEMS = [
  {
    icon: Mail,
    label: "Email",
    value: "support@replycleverly.com",
    href: "mailto:support@replycleverly.com",
  },
  {
    icon: MessageSquare,
    label: "Sales",
    value: "sales@replycleverly.com",
    href: "mailto:sales@replycleverly.com",
  },
  {
    icon: Phone,
    label: "Phone",
    value: "+974 xxxx xxxx",
    href: "tel:+974xxxxxxx",
  },
] as const;

export function ContactInfoPanel() {
  return (
    <aside className="flex flex-col gap-6">
      <Card className="rounded-[20px] border-rc-gray-100 bg-white shadow-[0_4px_32px_rgba(15,31,61,0.06)]">
        <CardHeader>
          <CardTitle className="font-display text-xl font-bold text-rc-navy">
            Contact information
          </CardTitle>
          <CardDescription className="text-rc-gray-400">
            Reach our team for product questions, onboarding help, or
            partnership opportunities.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {CONTACT_ITEMS.map((item) => (
            <a
              key={item.label}
              href={item.href}
              className="group flex items-start gap-3 rounded-[12px] border border-transparent p-2 transition-all duration-200 hover:border-rc-gray-100 hover:bg-rc-off-white"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rc-yellow/20 text-rc-navy transition-colors group-hover:bg-rc-yellow/30">
                <item.icon className="h-4 w-4" aria-hidden />
              </span>
              <span>
                <span className="block text-xs font-semibold uppercase tracking-wider text-rc-gray-400">
                  {item.label}
                </span>
                <span className="text-sm font-medium text-rc-navy transition-colors group-hover:text-rc-navy-light">
                  {item.value}
                </span>
              </span>
            </a>
          ))}

          <div className="flex items-start gap-3 rounded-[12px] border border-rc-gray-100 bg-rc-off-white px-4 py-3">
            <Clock
              className="mt-0.5 h-4 w-4 shrink-0 text-rc-navy"
              aria-hidden
            />
            <div>
              <p className="text-sm font-semibold text-rc-navy">
                Business hours
              </p>
              <p className="mt-1 text-sm text-rc-gray-400">
                Sunday – Thursday, 8:00 AM – 4:00 PM (Asia/Qatar)
              </p>
              <p className="text-xs text-rc-gray-400">
                Weekend requests are answered on the next business day.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-[20px] border-rc-yellow/30 bg-gradient-to-br from-rc-yellow/15 via-white to-rc-off-white shadow-[0_4px_24px_rgba(245,200,66,0.12)]">
        <CardHeader>
          <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-rc-yellow/25">
            <Calendar className="h-5 w-5 text-rc-navy" aria-hidden />
          </div>
          <CardTitle className="font-display text-lg font-bold text-rc-navy">
            Book a Demo
          </CardTitle>
          <CardDescription className="text-rc-gray-400">
            See ReplyCleverly in action with a personalized walkthrough for your
            team and use case.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            asChild
            className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none transition-all duration-200 hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
          >
            <Link href="/#setup">Schedule a demo →</Link>
          </Button>
        </CardContent>
      </Card>
    </aside>
  );
}
