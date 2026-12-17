'use client';

import { useId, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Clock, Mail, Send, ShieldCheck, Sparkles } from 'lucide-react';
import {
  FUTURE_SELF_THEMES,
  MAX_EMAIL_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
} from '@/lib/new-year/schema';
import { validateFutureSelfSubmission, type ValidationField } from '@/lib/new-year/validation';
import { SealedLetterStage } from './SealedLetterStage';

const SUBMIT_ENDPOINT =
  process.env.NEXT_PUBLIC_NEW_YEAR_API_URL?.trim() || '/api/new-year-messages';

type FieldErrors = Partial<Record<ValidationField, string>>;

const labelClass = 'block text-sm font-tech font-bold text-[#3D246C] tracking-tight';
const inputBaseClass =
  'mt-1.5 w-full min-h-[44px] rounded-xl border border-[#3D246C]/25 bg-white px-3.5 py-2.5 font-body text-sm sm:text-base text-[#3D246C] placeholder:text-[#3D246C]/45 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99] focus-visible:border-[#5C4B99]';

/**
 * Accessible "Send a Message to Your Future Self — New Year 2027" capsule section
 * featuring mandatory validation and an interactive 2D sealed-letter confirmation ceremony.
 */
export function FutureSelfSection() {
  const uid = useId();
  const [name, setName] = useState('');
  const [theme, setTheme] = useState('');
  const [email, setEmail] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState('');

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    id: string;
    recipientEmail: string;
    senderName: string;
    theme: string;
  } | null>(null);

  const messageLength = message.length;
  const remainingChars = MAX_MESSAGE_LENGTH - messageLength;

  function clearFieldError(field: ValidationField) {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setConfirmation(null);

    const clientCheck = validateFutureSelfSubmission({
      name,
      email,
      confirmEmail,
      theme,
      message,
      consent,
      website,
    });

    if (!clientCheck.ok) {
      setFieldErrors(clientCheck.fieldErrors);
      setSubmitError(clientCheck.error);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const response = await fetch(SUBMIT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: clientCheck.data.name,
          email: clientCheck.data.email,
          confirmEmail: confirmEmail.trim(),
          theme: clientCheck.data.theme,
          message: clientCheck.data.message,
          consent: true,
          website,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        id?: string;
        error?: string;
        fieldErrors?: FieldErrors;
      } | null;

      if (!response.ok || !payload?.ok) {
        if (payload?.fieldErrors) {
          setFieldErrors(payload.fieldErrors);
        }
        setSubmitError(
          payload?.error || 'Could not save your note right now. Please try again.',
        );
        return;
      }

      setConfirmation({
        id: payload.id || 'scheduled',
        recipientEmail: clientCheck.data.email,
        senderName: clientCheck.data.name,
        theme: clientCheck.data.theme,
      });
      setName('');
      setTheme('');
      setEmail('');
      setConfirmEmail('');
      setMessage('');
      setConsent(false);
      setWebsite('');
    } catch {
      setSubmitError('Network error while saving your note. Please check your connection and retry.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      id="future-self"
      aria-labelledby="future-self-heading"
      className="pt-20 pb-8 sm:pt-28 sm:pb-10 bg-[#9F91CC]/15 scroll-mt-28 sm:scroll-mt-32"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Editorial Intro & Guarantees */}
          <div className="lg:col-span-5 space-y-5">
            <span className="text-xs uppercase tracking-[0.2em] text-[#4C3C82] font-tech font-bold block">
              Time Capsule &bull; New Year 2027
            </span>
            <h2
              id="future-self-heading"
              className="font-angular text-3xl sm:text-4xl font-extrabold text-[#3D246C] tracking-tight"
            >
              Send a Message to Your Future Self — New Year 2027
            </h2>
            <p className="font-body text-sm sm:text-base text-[#3D246C]/90 leading-relaxed max-w-[56ch]">
              Write a letter from Blossoms 2026–27 to greet you on New Year 2027. Seal your
              reflections, goals for the year ahead, and a reminder of who you were today.
            </p>

            <div className="pt-4 border-t border-[#3D246C]/15 space-y-3.5 text-sm font-body text-[#3D246C]/85">
              <div className="flex items-start gap-3">
                <Clock className="w-4 h-4 mt-0.5 shrink-0 text-[#5C4B99]" aria-hidden="true" />
                <p>
                  <strong className="font-semibold text-[#3D246C]">Arrives on New Year 2027:</strong>{' '}
                  All approved notes are automatically queued for midnight New Year 2027 dispatch.
                </p>
              </div>
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 mt-0.5 shrink-0 text-[#5C4B99]" aria-hidden="true" />
                <p>
                  <strong className="font-semibold text-[#3D246C]">Email typo protection:</strong>{' '}
                  Confirming your email prevents typos so your scheduled note reaches your inbox.
                </p>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-[#5C4B99]" aria-hidden="true" />
                <p>
                  <strong className="font-semibold text-[#3D246C]">One-time private delivery:</strong>{' '}
                  Delivered solely once for New Year 2027 — zero mailing lists or sharing.
                </p>
              </div>
            </div>
          </div>

          {/* Paper Form / Sealed Letter Ceremony Card */}
          <div className="lg:col-span-7">
            <div className="rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/20 p-6 sm:p-8 shadow-xl">
              <AnimatePresence mode="wait">
                {confirmation ? (
                  <motion.div
                    key="sealed-stage"
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={{ duration: 0.25 }}
                  >
                    <SealedLetterStage
                      confirmation={confirmation}
                      onWriteAnother={() => setConfirmation(null)}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="capsule-form"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    {submitError ? (
                      <div
                        role="alert"
                        className="mb-6 rounded-xl border border-rose-700/30 bg-rose-50 p-4 text-sm font-body font-medium text-rose-900"
                      >
                        {submitError}
                      </div>
                    ) : null}

                    <form onSubmit={handleSubmit} noValidate className="space-y-5">
                      {/* Honeypot field for bots */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden opacity-0"
                      >
                        <label htmlFor={`${uid}-website`}>Website</label>
                        <input
                          id={`${uid}-website`}
                          name="website"
                          type="text"
                          tabIndex={-1}
                          autoComplete="off"
                          value={website}
                          onChange={(e) => setWebsite(e.target.value)}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                        <div>
                          <label htmlFor={`${uid}-name`} className={labelClass}>
                            Your full name <span className="text-[#E11D48]">*</span>
                          </label>
                          <input
                            id={`${uid}-name`}
                            name="name"
                            type="text"
                            required
                            maxLength={MAX_NAME_LENGTH}
                            autoComplete="name"
                            placeholder="e.g. Ananya Rao"
                            value={name}
                            onChange={(e) => {
                              setName(e.target.value);
                              clearFieldError('name');
                            }}
                            aria-invalid={Boolean(fieldErrors.name)}
                            aria-describedby={fieldErrors.name ? `${uid}-name-error` : undefined}
                            className={inputBaseClass}
                          />
                          {fieldErrors.name ? (
                            <p id={`${uid}-name-error`} className="mt-1.5 text-xs font-medium text-rose-700">
                              {fieldErrors.name}
                            </p>
                          ) : null}
                        </div>

                        <div>
                          <label htmlFor={`${uid}-theme`} className={labelClass}>
                            2027 focus <span className="text-[#E11D48]">*</span>
                          </label>
                          <select
                            id={`${uid}-theme`}
                            name="theme"
                            required
                            value={theme}
                            onChange={(e) => {
                              setTheme(e.target.value);
                              clearFieldError('theme');
                            }}
                            aria-invalid={Boolean(fieldErrors.theme)}
                            aria-describedby={fieldErrors.theme ? `${uid}-theme-error` : undefined}
                            className={inputBaseClass}
                          >
                            <option value="">Choose a theme...</option>
                            {FUTURE_SELF_THEMES.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                          {fieldErrors.theme ? (
                            <p id={`${uid}-theme-error`} className="mt-1.5 text-xs font-medium text-rose-700">
                              {fieldErrors.theme}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                        <div>
                          <label htmlFor={`${uid}-email`} className={labelClass}>
                            Email address <span className="text-[#E11D48]">*</span>
                          </label>
                          <input
                            id={`${uid}-email`}
                            name="email"
                            type="email"
                            required
                            maxLength={MAX_EMAIL_LENGTH}
                            autoComplete="email"
                            placeholder="you@example.com"
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              clearFieldError('email');
                            }}
                            aria-invalid={Boolean(fieldErrors.email)}
                            aria-describedby={fieldErrors.email ? `${uid}-email-error` : undefined}
                            className={inputBaseClass}
                          />
                          {fieldErrors.email ? (
                            <p id={`${uid}-email-error`} className="mt-1.5 text-xs font-medium text-rose-700">
                              {fieldErrors.email}
                            </p>
                          ) : null}
                        </div>

                        <div>
                          <label htmlFor={`${uid}-confirm-email`} className={labelClass}>
                            Confirm email <span className="text-[#E11D48]">*</span>
                          </label>
                          <input
                            id={`${uid}-confirm-email`}
                            name="confirmEmail"
                            type="email"
                            required
                            maxLength={MAX_EMAIL_LENGTH}
                            autoComplete="email"
                            placeholder="Re-enter your email"
                            value={confirmEmail}
                            onChange={(e) => {
                              setConfirmEmail(e.target.value);
                              clearFieldError('confirmEmail');
                            }}
                            aria-invalid={Boolean(fieldErrors.confirmEmail)}
                            aria-describedby={
                              fieldErrors.confirmEmail ? `${uid}-confirm-email-error` : undefined
                            }
                            className={inputBaseClass}
                          />
                          {fieldErrors.confirmEmail ? (
                            <p
                              id={`${uid}-confirm-email-error`}
                              className="mt-1.5 text-xs font-medium text-rose-700"
                            >
                              {fieldErrors.confirmEmail}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-baseline justify-between gap-2">
                          <label htmlFor={`${uid}-message`} className={labelClass}>
                            Message to your future self <span className="text-[#E11D48]">*</span>
                          </label>
                          <span
                            aria-live="polite"
                            className={`text-xs font-tech font-bold tabular-nums ${
                              remainingChars < 150 ? 'text-rose-700' : 'text-[#4C3C82]'
                            }`}
                          >
                            {messageLength.toLocaleString()} / {MAX_MESSAGE_LENGTH.toLocaleString()}
                          </span>
                        </div>
                        <textarea
                          id={`${uid}-message`}
                          name="message"
                          required
                          rows={5}
                          maxLength={MAX_MESSAGE_LENGTH}
                          placeholder="Dear 2027 me, by the time you open this..."
                          value={message}
                          onChange={(e) => {
                            setMessage(e.target.value);
                            clearFieldError('message');
                          }}
                          aria-invalid={Boolean(fieldErrors.message)}
                          aria-describedby={fieldErrors.message ? `${uid}-message-error` : undefined}
                          className={`${inputBaseClass} min-h-[140px] resize-y leading-relaxed`}
                        />
                        {fieldErrors.message ? (
                          <p id={`${uid}-message-error`} className="mt-1.5 text-xs font-medium text-rose-700">
                            {fieldErrors.message}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label className="flex items-start gap-3 cursor-pointer select-none min-h-[44px] py-1">
                          <input
                            id={`${uid}-consent`}
                            name="consent"
                            type="checkbox"
                            required
                            checked={consent}
                            onChange={(e) => {
                              setConsent(e.target.checked);
                              clearFieldError('consent');
                            }}
                            aria-invalid={Boolean(fieldErrors.consent)}
                            aria-describedby={fieldErrors.consent ? `${uid}-consent-error` : undefined}
                            className="mt-1 h-4 w-4 shrink-0 rounded border-[#3D246C]/40 accent-[#5C4B99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
                          />
                          <span className="font-body text-xs sm:text-sm text-[#3D246C]/90 leading-relaxed">
                            I confirm my email address is right and consent to receive this one-time
                            New Year 2027 note. <span className="text-[#E11D48]">*</span>
                          </span>
                        </label>
                        {fieldErrors.consent ? (
                          <p id={`${uid}-consent-error`} className="mt-1 text-xs font-medium text-rose-700">
                            {fieldErrors.consent}
                          </p>
                        ) : null}
                      </div>

                      <div className="pt-4 border-t border-[#3D246C]/15 flex flex-wrap items-center justify-between gap-4">
                        <p className="inline-flex items-center gap-2 text-xs font-body text-[#4C3C82]">
                          <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>All fields marked * are required</span>
                        </p>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="clay-btn-primary bg-[#5C4B99] hover:bg-[#4C3C82] disabled:opacity-60 disabled:cursor-not-allowed text-white font-tech min-h-[48px] px-7 py-3 rounded-2xl font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-xl transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D246C] w-full sm:w-auto"
                        >
                          <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{submitting ? 'Sealing your letter...' : 'Send Note for 2027'}</span>
                        </button>
                      </div>
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
