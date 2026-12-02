import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, RefreshCw, Search, ShieldCheck, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseCaption } from "@/lib/loop";
import {
  adminListVideosForKids,
  adminSetVideoKidSafe,
  isKidsTextSafe,
  type KidsAdminVideoRow,
  type VideoKidAgeGroup,
} from "@/lib/kidsMode";

type FilterKind = "all" | "pending" | "kid_safe";

const FILTERS: { id: FilterKind; label: string }[] = [
  { id: "all", label: "All videos" },
  { id: "pending", label: "Not approved" },
  { id: "kid_safe", label: "Kid Safe" },
];

const AGE_TIER_OPTIONS: { value: VideoKidAgeGroup; label: string }[] = [
  { value: "all", label: "All Kids (3–12)" },
  { value: "younger", label: "Younger (3–5)" },
  { value: "older", label: "Older (6–9)" },
  { value: "tween", label: "Tween (10–12)" },
];

export function KidsSafeAdminPanel() {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<KidsAdminVideoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ageDrafts, setAgeDrafts] = useState<Record<string, VideoKidAgeGroup>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await adminListVideosForKids(filter, search);
    if (!res.ok) {
      const msg = res.error ?? "Could not load videos for Kids review";
      setLoadError(msg);
      toast.error(msg);
      setRows([]);
    } else {
      setRows(res.rows);
    }
    setLoading(false);
  }, [filter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleKidSafe = async (row: KidsAdminVideoRow) => {
    const nextSafe = !row.kid_safe;
    const ageGroup = ageDrafts[row.id] ?? row.kid_age_group ?? "all";
    setBusyId(row.id);
    const res = await adminSetVideoKidSafe(row.id, nextSafe, ageGroup);
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error ?? "Could not update Kid Safe status");
      return;
    }
    toast.success(
      nextSafe ? "Marked as Kid Safe — now allowed in Coolerup Kids" : "Removed from Coolerup Kids",
    );
    setRows((prev) =>
      prev
        .map((item) =>
          item.id === row.id ? { ...item, kid_safe: nextSafe, kid_age_group: ageGroup } : item,
        )
        .filter((item) => {
          if (filter === "kid_safe") return item.kid_safe;
          if (filter === "pending") return !item.kid_safe;
          return true;
        }),
    );
  };

  return (
    <section className="space-y-3">
      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        Nothing is kid-safe by default. Only videos you explicitly mark <strong>Kid Safe</strong>{" "}
        here can ever appear inside Coolerup Kids.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 gap-1 rounded-lg bg-muted p-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`flex-1 rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                filter === f.id ? "bg-background shadow-sm" : "text-muted-foreground"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search caption or @user"
              className="h-9 w-48 pl-8 text-xs"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading videos...
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-6 text-center text-sm text-destructive"
        >
          {loadError}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          No matching videos found.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => {
            const cleanCaption = parseCaption(row.caption).text || "(no caption)";
            const textSafe = isKidsTextSafe(row.caption, row.username);
            const ineligibleReason = row.is_mature
              ? "Blocked by Kids Mode (18+ mature)"
              : row.is_paid
                ? "Blocked by Kids Mode (paid)"
                : row.is_tiktok
                  ? "Blocked by Kids Mode (external TikTok)"
                  : !textSafe
                    ? "Blocked by Kids Filter (borderline words/links)"
                    : null;
            const currentAge = ageDrafts[row.id] ?? row.kid_age_group ?? "all";

            return (
              <article
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold">@{row.username}</span>
                    {row.kid_safe ? (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Kid Safe
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                        <ShieldOff className="h-3.5 w-3.5" />
                        Not approved
                      </span>
                    )}
                    {ineligibleReason && (
                      <span className="text-xs font-semibold text-amber-400">
                        · {ineligibleReason}
                      </span>
                    )}
                  </div>
                  <p className="line-clamp-2 text-sm text-foreground">{cleanCaption}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Age group for ${row.id}`}
                    value={currentAge}
                    onChange={(e) => {
                      const nextAge = e.target.value as VideoKidAgeGroup;
                      setAgeDrafts((prev) => ({ ...prev, [row.id]: nextAge }));
                    }}
                    className="h-9 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                  >
                    {AGE_TIER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === row.id}
                    variant={row.kid_safe ? "outline" : "default"}
                    onClick={() => void toggleKidSafe(row)}
                    className={
                      row.kid_safe
                        ? "border-emerald-500/40 text-emerald-300"
                        : "bg-sky-500 font-bold text-slate-950 hover:bg-sky-400"
                    }
                  >
                    {busyId === row.id ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : row.kid_safe ? (
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {row.kid_safe ? "Remove Kid Safe" : "Mark as Kid Safe"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
