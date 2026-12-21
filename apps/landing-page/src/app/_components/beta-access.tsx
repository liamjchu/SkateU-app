import { appStoreUrl, playStoreUrl } from "../../constants/site";

export function BetaAccess() {
  const storeUrl = appStoreUrl();
  const androidStoreUrl = playStoreUrl();

  return (
    <div className="mt-8 grid w-full gap-4 text-left sm:grid-cols-2">
      <article className="flex flex-col rounded-2xl bg-surface p-5 sm:p-6">
        <p className="text-[11px] font-black uppercase tracking-[0.18em] text-muted">
          iPhone
        </p>
        <h2 className="mt-2 text-xl font-black uppercase tracking-[-0.03em] text-ink">
          Download SkateU for iOS
        </h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          Tap the link to open the App Store and install SkateU on that iPhone.
        </p>
        {storeUrl ? (
          <a
            href={storeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex min-h-14 items-center justify-center rounded-xl bg-accent px-6 text-center text-sm font-bold text-brand transition-colors hover:bg-accent-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface motion-reduce:transition-none"
          >
            Download SkateU for iOS
          </a>
        ) : (
          <p className="mt-5 text-sm font-medium text-muted">
            The App Store link is not on this site yet. Check back shortly.
          </p>
        )}
        <p className="mt-4 text-xs font-medium leading-5 text-muted">
          You must be 13 or older. Apple handles App Store downloads under
          Apple’s privacy policy.
        </p>
      </article>

      <article className="flex flex-col rounded-2xl bg-surface p-5 sm:p-6">
        <p className="text-[11px] font-black uppercase tracking-[0.18em] text-muted">
          Android
        </p>
        <h2 className="mt-2 text-xl font-black uppercase tracking-[-0.03em] text-ink">
          Download SkateU beta for Android
        </h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          Tap the link to open Google Play and install the SkateU Android beta
          on that phone.
        </p>
        {androidStoreUrl ? (
          <a
            href={androidStoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex min-h-14 items-center justify-center rounded-xl bg-accent px-6 text-center text-sm font-bold text-brand transition-colors hover:bg-accent-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface motion-reduce:transition-none"
          >
            Download SkateU beta for Android
          </a>
        ) : (
          <p className="mt-5 text-sm font-medium text-muted">
            The Play Store link is not on this site yet. Check back shortly.
          </p>
        )}
        <p className="mt-4 text-xs font-medium leading-5 text-muted">
          You must be 13 or older. Google handles Play Store downloads under
          Google’s privacy policy.
        </p>
      </article>
    </div>
  );
}
