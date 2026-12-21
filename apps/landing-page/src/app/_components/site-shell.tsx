import Image from "next/image";
import type { ReactNode } from "react";

import { IMAGES } from "../../constants/images";

export function SiteShell({
  children,
  variant = "page",
}: {
  children: ReactNode;
  variant?: "page" | "campus";
}) {
  const campus = variant === "campus";

  return (
    <div
      className={`relative flex flex-col bg-surface text-ink ${campus ? "h-dvh overflow-hidden" : "min-h-screen overflow-hidden"}`}
    >
      <a
        href="#main-content"
        className="fixed left-4 top-4 z-50 -translate-y-24 rounded-xl bg-field px-4 py-3 text-sm font-bold text-brand transition-transform focus:translate-y-0 focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 motion-reduce:transition-none"
      >
        Skip to content
      </a>

      {campus ? null : (
        <>
          <Image
            aria-hidden
            src={IMAGES.campusMap}
            alt=""
            fill
            priority
            sizes="100vw"
            className="pointer-events-none object-cover object-[58%_center] opacity-80"
          />
          <div aria-hidden className="absolute inset-0 bg-surface/80" />
        </>
      )}

      <header className="relative z-10 bg-brand">
        <div
          className={`mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-5 sm:px-10 lg:px-16 ${campus ? "h-16" : "h-20 sm:h-24"}`}
        >
          <a
            href="/"
            className="flex h-7 shrink-0 items-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            aria-label="SkateU home"
          >
            <Image
              src={IMAGES.brandLockup}
              alt=""
              className="h-6 w-[130px] object-contain object-left"
              priority
            />
          </a>
          <nav aria-label="Site" className="flex items-center gap-1">
            {campus ? (
              <a
                href="/"
                className="rounded-xl px-3 py-2 text-sm font-bold uppercase tracking-[0.16em] text-white transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand motion-reduce:transition-none"
              >
                Search
              </a>
            ) : null}
            {campus ? null : (
              <a
                href="/map"
                className="rounded-xl px-3 py-2 text-sm font-bold uppercase tracking-[0.16em] text-white transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand motion-reduce:transition-none"
              >
                Map
              </a>
            )}
            <a
              href="/shop"
              className="rounded-xl px-3 py-2 text-sm font-bold uppercase tracking-[0.16em] text-white transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand motion-reduce:transition-none"
            >
              Shop
            </a>
          </nav>
        </div>
        <div aria-hidden className="h-1 bg-accent" />
      </header>

      <div className={`relative z-10 flex min-h-0 flex-1 flex-col ${campus ? "" : "[&>*]:flex-1"}`}>
        {children}
      </div>

      <footer
        className={`relative z-10 mt-auto border-t border-white/40 bg-brand text-white ${campus ? "hidden md:block" : ""}`}
      >
        <div className="mx-auto flex w-full max-w-7xl flex-col items-center gap-3 px-5 py-5 text-center text-[11px] font-bold uppercase tracking-[0.12em] sm:flex-row sm:justify-between sm:px-10 sm:text-left sm:tracking-[0.16em] lg:px-16">
          <span>© 2026 SkateU</span>
          <nav
            className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 normal-case tracking-normal"
            aria-label="Legal"
          >
            <a
              href="/privacy"
              className="text-white/90 underline-offset-2 transition-colors hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className="text-white/90 underline-offset-2 transition-colors hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            >
              Terms of Use
            </a>
            <a
              href="/support"
              className="text-white/90 underline-offset-2 transition-colors hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            >
              Support
            </a>
            <a
              href="/delete-account"
              className="text-white/90 underline-offset-2 transition-colors hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            >
              Delete account
            </a>
          </nav>
          <div className="flex items-center gap-2" aria-label="Follow SkateU on social media">
            <a
              href="https://www.instagram.com/skateuapp/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Follow SkateU on Instagram"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/40 text-white transition-colors hover:bg-white hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand motion-reduce:transition-none"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
              </svg>
            </a>
            <a
              href="https://www.youtube.com/@skateuapp"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Follow SkateU on YouTube"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/40 text-white transition-colors hover:bg-white hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand motion-reduce:transition-none"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                <path d="M23.5 6.19a3 3 0 0 0-2.11-2.12C19.51 3.5 12 3.5 12 3.5s-7.51 0-9.39.57A3 3 0 0 0 .5 6.19C0 8.08 0 12 0 12s0 3.92.5 5.81a3 3 0 0 0 2.11 2.12c1.88.57 9.39.57 9.39.57s7.51 0 9.39-.57a3 3 0 0 0 2.11-2.12C24 15.92 24 12 24 12s0-3.92-.5-5.81ZM9.55 15.57V8.43L15.82 12l-6.27 3.57Z" />
              </svg>
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
