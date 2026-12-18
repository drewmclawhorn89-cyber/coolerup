import { useEffect, useRef, useState } from "react";
import {
  Briefcase,
  CalendarHeart,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Film,
  Gamepad2,
  GraduationCap,
  Heart,
  Home,
  LayoutGrid,
  Loader2,
  MapPin,
  Music,
  Pin,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createDefaultFacebookPageAddons,
  HOBBY_PRESETS,
  LIFE_EVENT_CATEGORIES,
  MAX_HOBBIES,
  MAX_LIFE_EVENTS,
  normalizeFacebookPageAddons,
  PAGE_CATEGORY_PRESETS,
  RELATIONSHIP_STATUS_OPTIONS,
  saveFacebookPageAddons,
  type FacebookLifeEvent,
  type FacebookPageAddons,
  type FacebookSectionKey,
  type LifeEventCategory,
  type RelationshipStatus,
} from "@/lib/facebookProfileAddons";

type SectionMeta = {
  key: FacebookSectionKey;
  title: string;
  subtitle: string;
};

const SECTION_LIST: readonly SectionMeta[] = [
  {
    key: "page_category",
    title: "Page Category",
    subtitle: "Show a creator or page label under your name",
  },
  {
    key: "intro",
    title: "Intro & Details",
    subtitle: "Work, school, current city, hometown, relationship, nickname",
  },
  {
    key: "featured",
    title: "Featured Highlight",
    subtitle: "Pin an announcement card with an optional link",
  },
  {
    key: "hobbies",
    title: "Hobbies & Interests",
    subtitle: "Pick hobbies and interests to display on your page",
  },
  {
    key: "life_events",
    title: "Life Events",
    subtitle: "Share career, school, move, or personal milestones",
  },
  {
    key: "favorites",
    title: "Likes & Favorites",
    subtitle: "Favorite music, movies, games, and sports teams",
  },
  {
    key: "page_action",
    title: "Page Info & Action Button",
    subtitle: "Hours, location, contact email, and custom CTA button",
  },
];

export function FacebookProfileAddonsDialog({
  open,
  onOpenChange,
  userId,
  initialAddons,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  initialAddons: FacebookPageAddons;
  onSaved?: (next: FacebookPageAddons) => void;
}) {
  const [draft, setDraft] = useState<FacebookPageAddons>(() =>
    normalizeFacebookPageAddons(initialAddons),
  );
  const [expanded, setExpanded] = useState<FacebookSectionKey | null>("intro");
  const [customHobby, setCustomHobby] = useState("");
  const [eventTitle, setEventTitle] = useState("");
  const [eventCategory, setEventCategory] = useState<LifeEventCategory>("milestone");
  const [eventYear, setEventYear] = useState("");
  const [eventNote, setEventNote] = useState("");
  const [saving, setSaving] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const normalized = normalizeFacebookPageAddons(initialAddons);
      setDraft(normalized);
      setCustomHobby("");
      setEventTitle("");
      setEventCategory("milestone");
      setEventYear("");
      setEventNote("");
      const firstActive =
        SECTION_LIST.find((s) => normalized.enabledSections[s.key])?.key ?? "intro";
      setExpanded(firstActive);
    }
    wasOpenRef.current = open;
  }, [open, initialAddons]);

  const toggleSection = (key: FacebookSectionKey, enabled: boolean) => {
    setDraft((prev) => ({
      ...prev,
      enabledSections: {
        ...prev.enabledSections,
        [key]: enabled,
      },
    }));
    if (enabled) setExpanded(key);
  };

  const toggleHobby = (label: string) => {
    setDraft((prev) => {
      const exists = prev.hobbies.some((h) => h.toLowerCase() === label.toLowerCase());
      if (exists) {
        return {
          ...prev,
          hobbies: prev.hobbies.filter((h) => h.toLowerCase() !== label.toLowerCase()),
        };
      }
      if (prev.hobbies.length >= MAX_HOBBIES) {
        toast.error(`You can add up to ${MAX_HOBBIES} hobbies`);
        return prev;
      }
      return {
        ...prev,
        enabledSections: { ...prev.enabledSections, hobbies: true },
        hobbies: [...prev.hobbies, label],
      };
    });
  };

  const addCustomHobby = () => {
    const clean = customHobby.trim().slice(0, 32);
    if (!clean) return;
    if (draft.hobbies.some((h) => h.toLowerCase() === clean.toLowerCase())) {
      setCustomHobby("");
      return;
    }
    if (draft.hobbies.length >= MAX_HOBBIES) {
      toast.error(`You can add up to ${MAX_HOBBIES} hobbies`);
      return;
    }
    setDraft((prev) => ({
      ...prev,
      enabledSections: { ...prev.enabledSections, hobbies: true },
      hobbies: [...prev.hobbies, clean],
    }));
    setCustomHobby("");
  };

  const addLifeEvent = () => {
    const title = eventTitle.trim().slice(0, 80);
    if (!title) {
      toast.error("Enter a life event title");
      return;
    }
    if (draft.lifeEvents.length >= MAX_LIFE_EVENTS) {
      toast.error(`You can add up to ${MAX_LIFE_EVENTS} life events`);
      return;
    }
    const nextItem: FacebookLifeEvent = {
      id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      category: eventCategory,
      year: eventYear.trim().slice(0, 24),
      description: eventNote.trim().slice(0, 160),
    };
    setDraft((prev) => ({
      ...prev,
      enabledSections: { ...prev.enabledSections, life_events: true },
      lifeEvents: [nextItem, ...prev.lifeEvents],
    }));
    setEventTitle("");
    setEventYear("");
    setEventNote("");
  };

  const removeLifeEvent = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      lifeEvents: prev.lifeEvents.filter((item) => item.id !== id),
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    const res = await saveFacebookPageAddons(userId, draft);
    setSaving(false);
    if (!res.ok || !res.data) {
      toast.error(res.error || "Couldn't save page sections");
      return;
    }
    onSaved?.(res.data);
    toast.success("Page sections saved");
    onOpenChange(false);
  };

  const clearAllSections = () => {
    setDraft(createDefaultFacebookPageAddons());
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden overscroll-none border-white/15 bg-zinc-950 p-0 text-white">
        <DialogHeader className="shrink-0 touch-none border-b border-white/10 px-5 py-4 pr-11">
          <DialogTitle className="flex items-center gap-2 text-lg">
            <LayoutGrid className="h-5 w-5 text-[#2563EB]" />
            Add to Your Page
          </DialogTitle>
          <p className="text-xs text-white/70">
            Choose which Facebook-style sections appear on your profile page. Turn sections on or
            off anytime.
          </p>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y px-5 py-4">
          {SECTION_LIST.map((section) => {
            const isEnabled = draft.enabledSections[section.key];
            const isOpen = expanded === section.key;

            return (
              <div
                key={section.key}
                className="overflow-hidden rounded-xl border border-white/15 bg-zinc-900"
              >
                <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded((cur) => (cur === section.key ? null : section.key))}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-white/70" aria-hidden />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-white/70" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-white">
                        {section.title}
                      </span>
                      <span className="block truncate text-xs text-white/65">
                        {section.subtitle}
                      </span>
                    </span>
                  </button>
                  <Switch
                    checked={isEnabled}
                    onCheckedChange={(checked) => toggleSection(section.key, checked)}
                    aria-label={`Show ${section.title} on page`}
                  />
                </div>

                {isOpen && (
                  <div className="space-y-3 border-t border-white/10 px-3.5 py-3">
                    {section.key === "page_category" && (
                      <div className="space-y-2.5">
                        <label className="block text-xs font-medium text-muted-foreground">
                          Choose a category or type your own
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {PAGE_CATEGORY_PRESETS.map((preset) => {
                            const selected =
                              draft.pageCategory.toLowerCase() === preset.toLowerCase();
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    enabledSections: {
                                      ...prev.enabledSections,
                                      page_category: true,
                                    },
                                    pageCategory: selected ? "" : preset,
                                  }))
                                }
                                className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                                  selected
                                    ? "border-[#2563EB] bg-[#2563EB] text-white"
                                    : "border-border bg-secondary/40 text-foreground hover:bg-secondary"
                                }`}
                              >
                                {preset}
                              </button>
                            );
                          })}
                        </div>
                        <Input
                          value={draft.pageCategory}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              enabledSections: {
                                ...prev.enabledSections,
                                page_category: e.target.value.trim()
                                  ? true
                                  : prev.enabledSections.page_category,
                              },
                              pageCategory: e.target.value.slice(0, 40),
                            }))
                          }
                          maxLength={40}
                          placeholder="Custom category (e.g. Podcast, Filmmaker)"
                        />
                      </div>
                    )}

                    {section.key === "intro" && (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <Briefcase className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.intro.work}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, intro: true },
                                intro: { ...prev.intro, work: e.target.value.slice(0, 100) },
                              }))
                            }
                            maxLength={100}
                            placeholder="Work (e.g. Video Producer at Studio)"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <GraduationCap className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.intro.education}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, intro: true },
                                intro: { ...prev.intro, education: e.target.value.slice(0, 100) },
                              }))
                            }
                            maxLength={100}
                            placeholder="Education (e.g. Studied Film at UCLA)"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Home className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.intro.livesIn}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, intro: true },
                                intro: { ...prev.intro, livesIn: e.target.value.slice(0, 80) },
                              }))
                            }
                            maxLength={80}
                            placeholder="Lives in (e.g. Los Angeles, CA)"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.intro.hometown}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, intro: true },
                                intro: { ...prev.intro, hometown: e.target.value.slice(0, 80) },
                              }))
                            }
                            maxLength={80}
                            placeholder="From (e.g. Atlanta, GA)"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Heart className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <select
                            aria-label="Relationship status"
                            value={draft.intro.relationshipStatus}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, intro: true },
                                intro: {
                                  ...prev.intro,
                                  relationshipStatus: e.target.value as RelationshipStatus,
                                },
                              }))
                            }
                            className="flex h-10 w-full rounded-md border border-white/20 bg-zinc-950 px-3 py-2 text-sm text-white"
                          >
                            {RELATIONSHIP_STATUS_OPTIONS.map((opt) => (
                              <option key={opt.value || "none"} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-center gap-2">
                          <Tag className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.intro.nickname}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, intro: true },
                                intro: { ...prev.intro, nickname: e.target.value.slice(0, 50) },
                              }))
                            }
                            maxLength={50}
                            placeholder="Nickname or pronouns (optional)"
                          />
                        </div>
                      </div>
                    )}

                    {section.key === "featured" && (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <Pin className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.featured.title}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, featured: true },
                                featured: { ...prev.featured, title: e.target.value.slice(0, 80) },
                              }))
                            }
                            maxLength={80}
                            placeholder="Featured title (e.g. New Album Out Friday)"
                          />
                        </div>
                        <Textarea
                          value={draft.featured.note}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              enabledSections: { ...prev.enabledSections, featured: true },
                              featured: { ...prev.featured, note: e.target.value.slice(0, 200) },
                            }))
                          }
                          rows={2}
                          maxLength={200}
                          placeholder="Short pinned note or update for visitors"
                        />
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <Input
                            value={draft.featured.linkLabel}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                featured: {
                                  ...prev.featured,
                                  linkLabel: e.target.value.slice(0, 40),
                                },
                              }))
                            }
                            maxLength={40}
                            placeholder="Button text (e.g. Listen now)"
                          />
                          <Input
                            value={draft.featured.linkUrl}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, featured: true },
                                featured: {
                                  ...prev.featured,
                                  linkUrl: e.target.value.slice(0, 300),
                                },
                              }))
                            }
                            maxLength={300}
                            inputMode="url"
                            placeholder="https://your-link.com"
                          />
                        </div>
                      </div>
                    )}

                    {section.key === "hobbies" && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {HOBBY_PRESETS.map((hobby) => {
                            const selected = draft.hobbies.some(
                              (h) => h.toLowerCase() === hobby.toLowerCase(),
                            );
                            return (
                              <button
                                key={hobby}
                                type="button"
                                onClick={() => toggleHobby(hobby)}
                                className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                                  selected
                                    ? "border-[#2563EB] bg-[#2563EB] text-white"
                                    : "border-border bg-secondary/40 text-foreground hover:bg-secondary"
                                }`}
                              >
                                {hobby}
                              </button>
                            );
                          })}
                        </div>
                        {draft.hobbies.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {draft.hobbies
                              .filter(
                                (h) =>
                                  !HOBBY_PRESETS.some((p) => p.toLowerCase() === h.toLowerCase()),
                              )
                              .map((custom) => (
                                <button
                                  key={custom}
                                  type="button"
                                  onClick={() => toggleHobby(custom)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2563EB] bg-[#2563EB] px-2.5 py-1 text-xs font-medium text-white"
                                >
                                  <span>{custom}</span>
                                  <span aria-hidden>×</span>
                                </button>
                              ))}
                          </div>
                        )}
                        <div className="flex gap-2">
                          <Input
                            value={customHobby}
                            onChange={(e) => setCustomHobby(e.target.value.slice(0, 32))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addCustomHobby();
                              }
                            }}
                            maxLength={32}
                            placeholder="Add custom hobby"
                          />
                          <Button type="button" variant="outline" onClick={addCustomHobby}>
                            <Plus className="mr-1 h-4 w-4" />
                            Add
                          </Button>
                        </div>
                      </div>
                    )}

                    {section.key === "life_events" && (
                      <div className="space-y-3">
                        <div className="space-y-2 rounded-lg border border-border/70 p-2.5">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              aria-label="Life event category"
                              value={eventCategory}
                              onChange={(e) =>
                                setEventCategory(e.target.value as LifeEventCategory)
                              }
                              className="flex h-10 w-full rounded-md border border-white/20 bg-zinc-950 px-3 py-2 text-sm text-white"
                            >
                              {LIFE_EVENT_CATEGORIES.map((c) => (
                                <option key={c.value} value={c.value}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                            <Input
                              value={eventYear}
                              onChange={(e) => setEventYear(e.target.value.slice(0, 24))}
                              maxLength={24}
                              placeholder="Date / Year (e.g. May 2026)"
                            />
                          </div>
                          <Input
                            value={eventTitle}
                            onChange={(e) => setEventTitle(e.target.value.slice(0, 80))}
                            maxLength={80}
                            placeholder="Title (e.g. Started a new job, Graduated)"
                          />
                          <Input
                            value={eventNote}
                            onChange={(e) => setEventNote(e.target.value.slice(0, 160))}
                            maxLength={160}
                            placeholder="Short description (optional)"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={addLifeEvent}
                            className="w-full"
                          >
                            <CalendarHeart className="mr-1.5 h-4 w-4" />
                            Add life event
                          </Button>
                        </div>

                        {draft.lifeEvents.length > 0 && (
                          <ul className="space-y-2">
                            {draft.lifeEvents.map((ev) => (
                              <li
                                key={ev.id}
                                className="flex items-start justify-between gap-2 rounded-lg border border-border/60 px-3 py-2"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold">{ev.title}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {LIFE_EVENT_CATEGORIES.find((c) => c.value === ev.category)
                                      ?.label ?? "Milestone"}
                                    {ev.year ? ` · ${ev.year}` : ""}
                                  </p>
                                  {ev.description && (
                                    <p className="mt-0.5 text-xs opacity-80">{ev.description}</p>
                                  )}
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => removeLifeEvent(ev.id)}
                                  aria-label={`Remove ${ev.title}`}
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {section.key === "favorites" && (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <Music className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.favorites.music}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, favorites: true },
                                favorites: {
                                  ...prev.favorites,
                                  music: e.target.value.slice(0, 80),
                                },
                              }))
                            }
                            maxLength={80}
                            placeholder="Favorite music / artists"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Film className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.favorites.movies}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, favorites: true },
                                favorites: {
                                  ...prev.favorites,
                                  movies: e.target.value.slice(0, 80),
                                },
                              }))
                            }
                            maxLength={80}
                            placeholder="Favorite movies & shows"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Gamepad2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.favorites.games}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, favorites: true },
                                favorites: {
                                  ...prev.favorites,
                                  games: e.target.value.slice(0, 80),
                                },
                              }))
                            }
                            maxLength={80}
                            placeholder="Favorite games"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Trophy className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <Input
                            value={draft.favorites.sports}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, favorites: true },
                                favorites: {
                                  ...prev.favorites,
                                  sports: e.target.value.slice(0, 80),
                                },
                              }))
                            }
                            maxLength={80}
                            placeholder="Favorite sports & teams"
                          />
                        </div>
                      </div>
                    )}

                    {section.key === "page_action" && (
                      <div className="space-y-2.5">
                        <Input
                          value={draft.pageAction.location}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              enabledSections: { ...prev.enabledSections, page_action: true },
                              pageAction: {
                                ...prev.pageAction,
                                location: e.target.value.slice(0, 80),
                              },
                            }))
                          }
                          maxLength={80}
                          placeholder="Address or region (optional)"
                        />
                        <Input
                          value={draft.pageAction.hours}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              enabledSections: { ...prev.enabledSections, page_action: true },
                              pageAction: {
                                ...prev.pageAction,
                                hours: e.target.value.slice(0, 60),
                              },
                            }))
                          }
                          maxLength={60}
                          placeholder="Hours / availability (e.g. Open daily 9 AM – 6 PM)"
                        />
                        <Input
                          value={draft.pageAction.contactEmail}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              enabledSections: { ...prev.enabledSections, page_action: true },
                              pageAction: {
                                ...prev.pageAction,
                                contactEmail: e.target.value.slice(0, 100),
                              },
                            }))
                          }
                          maxLength={100}
                          type="email"
                          placeholder="Contact email (optional)"
                        />
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <Input
                            value={draft.pageAction.ctaLabel}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                pageAction: {
                                  ...prev.pageAction,
                                  ctaLabel: e.target.value.slice(0, 40),
                                },
                              }))
                            }
                            maxLength={40}
                            placeholder="Action button (e.g. Book now, Shop)"
                          />
                          <Input
                            value={draft.pageAction.ctaUrl}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledSections: { ...prev.enabledSections, page_action: true },
                                pageAction: {
                                  ...prev.pageAction,
                                  ctaUrl: e.target.value.slice(0, 300),
                                },
                              }))
                            }
                            maxLength={300}
                            inputMode="url"
                            placeholder="https://booking-or-shop.com"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 touch-none flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-zinc-950 px-5 py-3">
          <Button type="button" variant="ghost" size="sm" onClick={clearAllSections}>
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            Clear all
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
            >
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="mr-1.5 h-4 w-4" />
              )}
              Save to page
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
