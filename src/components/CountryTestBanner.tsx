import { Link } from "@tanstack/react-router";
import { countryTestBannerText, useCountryTestMode } from "@/lib/countryTestMode";

/**
 * Small red reminder banner shown at the top of the app only for
 * @drewmclawhorn3 when Test As Country is turned on.
 */
export function CountryTestBanner() {
  const { allowed, mode } = useCountryTestMode();
  const label = allowed ? countryTestBannerText(mode) : null;
  if (!label) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-0 z-[9995] flex justify-center pt-[max(0.25rem,env(safe-area-inset-top))]"
    >
      <Link
        to="/admin"
        search={{ tab: "features" }}
        className="pointer-events-auto inline-flex items-center gap-1.5 rounded-md border border-red-400/50 bg-red-600 px-2.5 py-0.5 text-[11px] font-bold tracking-tight text-white shadow-md transition hover:bg-red-500"
      >
        <span>{label}</span>
      </Link>
    </div>
  );
}
