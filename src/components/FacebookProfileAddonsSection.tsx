import {
  AtSign,
  Briefcase,
  CalendarHeart,
  Clock,
  ExternalLink,
  Film,
  Gamepad2,
  GraduationCap,
  Heart,
  Home,
  Mail,
  MapPin,
  Music,
  Pencil,
  Pin,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  hasSectionContent,
  hasVisibleFacebookPageAddons,
  LIFE_EVENT_CATEGORIES,
  sanitizePageHttpUrl,
  type FacebookPageAddons,
  type LifeEventCategory,
} from "@/lib/facebookProfileAddons";

function eventIcon(category: LifeEventCategory) {
  switch (category) {
    case "work":
      return Briefcase;
    case "education":
      return GraduationCap;
    case "relationship":
      return Heart;
    case "home":
      return Home;
    case "milestone":
    default:
      return Sparkles;
  }
}

export function FacebookProfileAddonsSection({
  addons,
  isOwn,
  isLockedPrivate,
  accentColor = "#fe2c55",
  textColor,
  needsDarkPanel = false,
  hasMediaBackground = false,
  onEdit,
}: {
  addons: FacebookPageAddons;
  isOwn: boolean;
  isLockedPrivate: boolean;
  accentColor?: string | undefined;
  textColor?: string | undefined;
  needsDarkPanel?: boolean | undefined;
  hasMediaBackground?: boolean | undefined;
  onEdit?: (() => void) | undefined;
}) {
  if (isLockedPrivate) return null;
  if (!hasVisibleFacebookPageAddons(addons)) return null;

  const panelBg = hasMediaBackground
    ? "bg-black/25"
    : needsDarkPanel
      ? "bg-black/45"
      : "bg-secondary/35";
  const borderStyle = { borderColor: `${accentColor}44` };
  const bodyColorStyle = textColor ? { color: textColor } : undefined;

  const showCategory =
    addons.enabledSections.page_category && hasSectionContent(addons, "page_category");
  const showIntro = addons.enabledSections.intro && hasSectionContent(addons, "intro");
  const showFeatured = addons.enabledSections.featured && hasSectionContent(addons, "featured");
  const showHobbies = addons.enabledSections.hobbies && hasSectionContent(addons, "hobbies");
  const showLifeEvents =
    addons.enabledSections.life_events && hasSectionContent(addons, "life_events");
  const showFavorites = addons.enabledSections.favorites && hasSectionContent(addons, "favorites");
  const showPageAction =
    addons.enabledSections.page_action && hasSectionContent(addons, "page_action");

  const featuredUrl = sanitizePageHttpUrl(addons.featured.linkUrl);
  const actionUrl = sanitizePageHttpUrl(addons.pageAction.ctaUrl);

  return (
    <section
      data-testid="facebook-page-addons"
      aria-label="Page sections"
      className="w-full space-y-2.5 pt-1 text-left"
      style={bodyColorStyle}
    >
      {showCategory && (
        <p className="text-xs font-semibold opacity-85">
          <span>Page</span>
          <span aria-hidden="true"> · </span>
          <span>{addons.pageCategory}</span>
        </p>
      )}

      {showFeatured && (
        <div
          className={`rounded-xl border p-3 ${panelBg}`}
          style={borderStyle}
          data-testid="fb-addon-featured"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold opacity-80">
                <Pin className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} aria-hidden />
                <span>Featured</span>
              </div>
              {addons.featured.title && (
                <p className="mt-1 text-sm font-bold leading-snug">{addons.featured.title}</p>
              )}
              {addons.featured.note && (
                <p className="mt-0.5 break-words text-xs opacity-85">{addons.featured.note}</p>
              )}
            </div>
          </div>
          {featuredUrl && (
            <a
              href={featuredUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
              style={{ borderColor: accentColor, color: textColor ?? "#ffffff" }}
            >
              <span>{addons.featured.linkLabel || "Open link"}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
      )}

      {showIntro && (
        <div
          className={`rounded-xl border p-3 ${panelBg}`}
          style={borderStyle}
          data-testid="fb-addon-intro"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wide opacity-90">Intro</h2>
            {isOwn && onEdit && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onEdit}
                className="h-7 px-2 text-xs"
              >
                <Pencil className="mr-1 h-3 w-3" />
                Edit details
              </Button>
            )}
          </div>
          <ul className="space-y-1.5 text-xs">
            {addons.intro.work && (
              <li className="flex items-start gap-2">
                <Briefcase className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.intro.work}</span>
              </li>
            )}
            {addons.intro.education && (
              <li className="flex items-start gap-2">
                <GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.intro.education}</span>
              </li>
            )}
            {addons.intro.livesIn && (
              <li className="flex items-start gap-2">
                <Home className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>
                  Lives in <span className="font-semibold">{addons.intro.livesIn}</span>
                </span>
              </li>
            )}
            {addons.intro.hometown && (
              <li className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>
                  From <span className="font-semibold">{addons.intro.hometown}</span>
                </span>
              </li>
            )}
            {addons.intro.relationshipStatus && (
              <li className="flex items-start gap-2">
                <Heart className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.intro.relationshipStatus}</span>
              </li>
            )}
            {addons.intro.nickname && (
              <li className="flex items-start gap-2">
                <AtSign className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.intro.nickname}</span>
              </li>
            )}
          </ul>
        </div>
      )}

      {showHobbies && (
        <div
          className={`rounded-xl border p-3 ${panelBg}`}
          style={borderStyle}
          data-testid="fb-addon-hobbies"
        >
          <h2 className="mb-1.5 text-xs font-bold tracking-wide opacity-90">Hobbies</h2>
          <p className="text-xs leading-relaxed opacity-90">
            {addons.hobbies.map((hobby, index) => (
              <span key={hobby}>
                {index > 0 && <span aria-hidden="true"> · </span>}
                <span>{hobby}</span>
              </span>
            ))}
          </p>
        </div>
      )}

      {showLifeEvents && (
        <div
          className={`rounded-xl border p-3 ${panelBg}`}
          style={borderStyle}
          data-testid="fb-addon-life-events"
        >
          <h2 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide opacity-90">
            <CalendarHeart className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
            <span>Life events</span>
          </h2>
          <ul className="space-y-2 text-xs">
            {addons.lifeEvents.map((ev) => {
              const Icon = eventIcon(ev.category);
              const categoryLabel =
                LIFE_EVENT_CATEGORIES.find((c) => c.value === ev.category)?.label ?? "Milestone";
              return (
                <li key={ev.id} className="flex items-start gap-2">
                  <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-semibold">{ev.title}</p>
                    <p className="text-[11px] opacity-75">
                      {categoryLabel}
                      {ev.year ? ` · ${ev.year}` : ""}
                    </p>
                    {ev.description && <p className="mt-0.5 opacity-85">{ev.description}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {showFavorites && (
        <div
          className={`rounded-xl border p-3 ${panelBg}`}
          style={borderStyle}
          data-testid="fb-addon-favorites"
        >
          <h2 className="mb-2 text-xs font-bold tracking-wide opacity-90">Favorites</h2>
          <ul className="space-y-1.5 text-xs">
            {addons.favorites.music && (
              <li className="flex items-start gap-2">
                <Music className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.favorites.music}</span>
              </li>
            )}
            {addons.favorites.movies && (
              <li className="flex items-start gap-2">
                <Film className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.favorites.movies}</span>
              </li>
            )}
            {addons.favorites.games && (
              <li className="flex items-start gap-2">
                <Gamepad2 className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.favorites.games}</span>
              </li>
            )}
            {addons.favorites.sports && (
              <li className="flex items-start gap-2">
                <Trophy className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.favorites.sports}</span>
              </li>
            )}
          </ul>
        </div>
      )}

      {showPageAction && (
        <div
          className={`rounded-xl border p-3 ${panelBg}`}
          style={borderStyle}
          data-testid="fb-addon-page-action"
        >
          <h2 className="mb-2 text-xs font-bold tracking-wide opacity-90">Page info</h2>
          <ul className="space-y-1.5 text-xs">
            {addons.pageAction.location && (
              <li className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.pageAction.location}</span>
              </li>
            )}
            {addons.pageAction.hours && (
              <li className="flex items-start gap-2">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <span>{addons.pageAction.hours}</span>
              </li>
            )}
            {addons.pageAction.contactEmail && (
              <li className="flex items-start gap-2">
                <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
                <a
                  href={`mailto:${addons.pageAction.contactEmail}`}
                  className="underline underline-offset-2"
                >
                  {addons.pageAction.contactEmail}
                </a>
              </li>
            )}
          </ul>
          {actionUrl && (
            <a
              href={actionUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="mt-2.5 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              <span>{addons.pageAction.ctaLabel || "Visit link"}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
      )}
    </section>
  );
}
