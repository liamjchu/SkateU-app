import type { Metadata } from "next";

import { playStoreUrl } from "../../constants/site";
import {
  confirmSubscription,
  waitlistTokenFromSearchParam,
} from "../../lib/confirm-subscription";
import { SiteShell } from "../_components/site-shell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Confirm your email — SkateU",
  robots: "noindex",
};

type ConfirmPageProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export default async function ConfirmPage({ searchParams }: ConfirmPageProps) {
  const { token } = await searchParams;
  const confirmed = await confirmSubscription(waitlistTokenFromSearchParam(token));
  const androidStoreUrl = playStoreUrl();
  const title = confirmed
    ? "Your email is confirmed."
    : "This confirmation link is invalid or expired.";
  const message = confirmed
    ? "You’re confirmed. The Android beta is available on Google Play."
    : "The Android beta is available on Google Play. You no longer need to confirm by email.";

  return (
    <SiteShell>
      <main
        id="main-content"
        tabIndex={-1}
        className="relative z-10 focus:outline-none"
      >
        <section
          aria-labelledby="confirm-title"
          className="mx-auto flex min-h-[calc(100svh-5rem)] w-full max-w-[760px] flex-col items-center justify-center px-5 py-12 text-center sm:min-h-[calc(100vh-6rem)] sm:py-16"
        >
          <div className="flex w-full flex-col items-center rounded-2xl border border-border-soft bg-field p-6 text-center sm:p-10">
            <p className="mb-5 text-xs font-bold uppercase tracking-[0.2em] text-muted sm:tracking-[0.26em]">
              SkateU beta
            </p>
            <h1
              id="confirm-title"
              className="max-w-xl text-[clamp(1.75rem,6vw,3rem)] font-black uppercase leading-[0.95] tracking-[-0.04em] text-ink"
            >
              {title}
            </h1>
            <p className="mx-auto mt-6 max-w-md text-pretty text-base leading-7 text-muted sm:text-lg">
              {message}
            </p>
            {androidStoreUrl ? (
              <a
                href={androidStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-8 inline-flex min-h-14 items-center justify-center rounded-xl bg-accent px-6 text-sm font-bold text-brand transition-colors hover:bg-accent-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-field motion-reduce:transition-none"
              >
                Download SkateU beta for Android
              </a>
            ) : null}
            <a
              href="/"
              className="mt-4 inline-flex min-h-11 items-center justify-center text-sm font-bold text-brand transition-colors hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-field motion-reduce:transition-none"
            >
              Back to SkateU
            </a>
          </div>
        </section>
      </main>
    </SiteShell>
  );
}
