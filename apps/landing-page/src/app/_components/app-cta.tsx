import { appStoreUrl, playStoreUrl } from "../../constants/site";

export function AppCta() {
  const storeUrl = appStoreUrl();
  const androidStoreUrl = playStoreUrl();

  return (
    <section aria-labelledby="app-cta-title" className="mt-8 w-full text-left">
      <h2
        id="app-cta-title"
        className="text-lg font-black uppercase tracking-[-0.03em] text-ink"
      >
        Get SkateU on your phone
      </h2>
      <p className="mt-2 text-sm leading-6 text-muted">
        Search a campus here. In the app you can explore the map, add spots, and share photos.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {storeUrl ? (
          <a
            href={storeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-5 text-center text-sm font-bold text-brand"
          >
            Download SkateU for iOS
          </a>
        ) : (
          <p className="text-sm font-medium text-muted">
            The App Store link is not on this site yet. Check back shortly.
          </p>
        )}
        {androidStoreUrl ? (
          <a
            href={androidStoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-5 text-center text-sm font-bold text-brand"
          >
            Download SkateU beta for Android
          </a>
        ) : (
          <p className="text-sm font-medium text-muted">
            The Play Store link is not on this site yet. Check back shortly.
          </p>
        )}
      </div>
    </section>
  );
}
