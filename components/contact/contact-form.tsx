"use client";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { useState, type SubmitEvent } from "react";

const INQUIRY_TYPES = [
  { value: "general", label: "General inquiry" },
  { value: "sales", label: "Sales" },
  { value: "support", label: "Technical support" },
  { value: "billing", label: "Billing" },
  { value: "partnership", label: "Partnership" },
  { value: "other", label: "Other" },
] as const;

const fieldClassName =
  "h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy shadow-sm transition-all duration-200 placeholder:text-rc-gray-400 data-[placeholder]:text-rc-gray-400 dark:bg-rc-off-white dark:hover:bg-rc-off-white [&_svg:not([class*='text-'])]:text-rc-gray-400 autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

const textareaClassName =
  "min-h-[140px] resize-y rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy shadow-sm transition-all duration-200 placeholder:text-rc-gray-400 dark:bg-rc-off-white focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

type FormFields = {
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
};

type FormErrors = Partial<Record<keyof FormFields, string>>;

const INITIAL_FIELDS: FormFields = {
  fullName: "",
  companyName: "",
  email: "",
  phone: "",
  subject: "",
  message: "",
};

function validate(fields: FormFields): FormErrors {
  const errors: FormErrors = {};

  if (!fields.fullName.trim()) {
    errors.fullName = "Full name is required.";
  } else if (fields.fullName.trim().length < 2) {
    errors.fullName = "Please enter at least 2 characters.";
  }

  if (!fields.email.trim()) {
    errors.email = "Email address is required.";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) {
    errors.email = "Please enter a valid email address.";
  }

  if (fields.phone.trim() && !/^[\d\s()+-]{7,}$/.test(fields.phone.trim())) {
    errors.phone = "Please enter a valid phone number.";
  }

  if (!fields.subject) {
    errors.subject = "Please select an inquiry type.";
  }

  if (!fields.message.trim()) {
    errors.message = "Message is required.";
  } else if (fields.message.trim().length < 10) {
    errors.message = "Please enter at least 10 characters.";
  }

  return errors;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="text-xs text-red-600" role="alert">
      {message}
    </p>
  );
}

export function ContactForm() {
  const [fields, setFields] = useState<FormFields>(INITIAL_FIELDS);
  const [errors, setErrors] = useState<FormErrors>({});
  const [touched, setTouched] = useState<
    Partial<Record<keyof FormFields, boolean>>
  >({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Honeypot — hidden from humans; bots that fill it are silently dropped.
  // Deliberately named without autofill semantics ("website", "email", "url"…)
  // so browser autofill never fills it and swallows a real submission.
  const [botcheck, setBotcheck] = useState("");

  const updateField = (key: keyof FormFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleBlur = (key: keyof FormFields) => {
    setTouched((prev) => ({ ...prev, [key]: true }));
    const nextErrors = validate(fields);
    if (nextErrors[key]) {
      setErrors((prev) => ({ ...prev, [key]: nextErrors[key] }));
    }
  };

  const handleSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitError(null);
    const nextErrors = validate(fields);
    setErrors(nextErrors);
    setTouched({
      fullName: true,
      email: true,
      phone: true,
      subject: true,
      message: true,
    });

    if (Object.keys(nextErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, botcheck }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setSubmitError(
          data?.error ||
            "We couldn't send your message right now. Please try again, or email support@replycleverly.com directly.",
        );
        return;
      }
      setIsSuccess(true);
      setFields(INITIAL_FIELDS);
      setTouched({});
      setErrors({});
    } catch {
      setSubmitError(
        "We couldn't send your message right now. Please check your connection and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isSuccess) {
    return (
      <Card className="rounded-[20px] border-rc-gray-100 bg-white shadow-[0_4px_32px_rgba(15,31,61,0.08)]">
        <CardContent className="pt-8">
          <Alert className="border-rc-green/30 bg-rc-green/10 text-rc-navy">
            <CheckCircle2 className="h-4 w-4 text-rc-green" />
            <AlertTitle className="font-display text-lg font-bold text-rc-navy">
              Message sent successfully
            </AlertTitle>
            <AlertDescription className="text-rc-gray-400">
              Thank you for reaching out. Our team typically responds within one
              business day. For urgent matters, email{" "}
              <a
                href="mailto:support@replycleverly.com"
                className="font-medium text-rc-navy underline-offset-4 hover:underline"
              >
                support@replycleverly.com
              </a>
              .
            </AlertDescription>
          </Alert>
          <Button
            type="button"
            className="mt-6 h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
            onClick={() => setIsSuccess(false)}
          >
            Send another message
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="rounded-[20px] border-rc-gray-100 bg-white shadow-[0_4px_32px_rgba(15,31,61,0.08)]">
      <CardHeader className="pb-4">
        <CardTitle className="font-display text-xl font-bold text-rc-navy">
          Send us a message
        </CardTitle>
        <CardDescription className="text-rc-gray-400">
          Fill out the form below and we&apos;ll get back to you shortly.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {submitError && (
          <Alert
            variant="destructive"
            className="mb-5 rounded-[10px] border-red-200 bg-red-50 text-red-600 [&>svg]:text-red-600"
          >
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Message not sent</AlertTitle>
            <AlertDescription className="text-red-600/90">
              {submitError}
            </AlertDescription>
          </Alert>
        )}
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <input
            type="text"
            name="botcheck"
            value={botcheck}
            onChange={(e) => setBotcheck(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="absolute -left-[9999px] h-0 w-0 opacity-0"
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="grid gap-2 sm:col-span-2">
              <Label htmlFor="fullName" className="text-rc-navy">
                Full Name <span className="text-red-500">*</span>
              </Label>
              <Input
                id="fullName"
                name="fullName"
                type="text"
                autoComplete="name"
                placeholder="Jane Smith"
                className={cn(
                  fieldClassName,
                  touched.fullName &&
                    errors.fullName &&
                    "border-red-300 bg-red-50/50 focus-visible:ring-red-100",
                )}
                value={fields.fullName}
                onChange={(e) => updateField("fullName", e.target.value)}
                onBlur={() => handleBlur("fullName")}
                aria-invalid={
                  touched.fullName && errors.fullName ? "true" : "false"
                }
                disabled={isSubmitting}
              />
              {touched.fullName && <FieldError message={errors.fullName} />}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="companyName" className="text-rc-navy">
                Company Name{" "}
                <span className="font-normal text-rc-gray-400">(optional)</span>
              </Label>
              <Input
                id="companyName"
                name="companyName"
                type="text"
                autoComplete="organization"
                placeholder="Acme Inc."
                className={fieldClassName}
                value={fields.companyName}
                onChange={(e) => updateField("companyName", e.target.value)}
                disabled={isSubmitting}
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="phone" className="text-rc-navy">
                Phone Number{" "}
                <span className="font-normal text-rc-gray-400">(optional)</span>
              </Label>
              <Input
                id="phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+1 (555) 000-0000"
                className={cn(
                  fieldClassName,
                  touched.phone &&
                    errors.phone &&
                    "border-red-300 bg-red-50/50 focus-visible:ring-red-100",
                )}
                value={fields.phone}
                onChange={(e) => updateField("phone", e.target.value)}
                onBlur={() => handleBlur("phone")}
                aria-invalid={touched.phone && errors.phone ? "true" : "false"}
                disabled={isSubmitting}
              />
              {touched.phone && <FieldError message={errors.phone} />}
            </div>

            <div className="grid gap-2 sm:col-span-2">
              <Label htmlFor="email" className="text-rc-navy">
                Email Address <span className="text-red-500">*</span>
              </Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                className={cn(
                  fieldClassName,
                  touched.email &&
                    errors.email &&
                    "border-red-300 bg-red-50/50 focus-visible:ring-red-100",
                )}
                value={fields.email}
                onChange={(e) => updateField("email", e.target.value)}
                onBlur={() => handleBlur("email")}
                aria-invalid={touched.email && errors.email ? "true" : "false"}
                disabled={isSubmitting}
              />
              {touched.email && <FieldError message={errors.email} />}
            </div>

            <div className="grid gap-2 sm:col-span-2">
              <Label htmlFor="subject" className="text-rc-navy">
                Inquiry Type <span className="text-red-500">*</span>
              </Label>
              <Select
                value={fields.subject}
                onValueChange={(value) => {
                  updateField("subject", value);
                  setTouched((prev) => ({ ...prev, subject: true }));
                }}
                disabled={isSubmitting}
              >
                <SelectTrigger
                  id="subject"
                  className={cn(
                    "w-full",
                    fieldClassName,
                    touched.subject &&
                      errors.subject &&
                      "border-red-300 bg-red-50/50 focus-visible:ring-red-100",
                  )}
                  aria-invalid={
                    touched.subject && errors.subject ? "true" : "false"
                  }
                >
                  <SelectValue placeholder="Select an inquiry type" />
                </SelectTrigger>
                <SelectContent className="rounded-[10px] border-rc-gray-100">
                  {INQUIRY_TYPES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {touched.subject && <FieldError message={errors.subject} />}
            </div>

            <div className="grid gap-2 sm:col-span-2">
              <Label htmlFor="message" className="text-rc-navy">
                Message <span className="text-red-500">*</span>
              </Label>
              <Textarea
                id="message"
                name="message"
                rows={5}
                placeholder="Tell us how we can help..."
                className={cn(
                  textareaClassName,
                  touched.message &&
                    errors.message &&
                    "border-red-300 bg-red-50/50 focus-visible:ring-red-100",
                )}
                value={fields.message}
                onChange={(e) => updateField("message", e.target.value)}
                onBlur={() => handleBlur("message")}
                aria-invalid={
                  touched.message && errors.message ? "true" : "false"
                }
                disabled={isSubmitting}
              />
              {touched.message && <FieldError message={errors.message} />}
            </div>
          </div>

          <Button
            type="submit"
            disabled={isSubmitting}
            className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="animate-spin" aria-hidden />
                Sending...
              </>
            ) : (
              "Send message"
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
