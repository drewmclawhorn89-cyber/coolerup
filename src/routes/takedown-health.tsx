import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

/**
 * /takedown-health
 *
 * A plain-English health check for the takedown system. It needs no SQL and
 * no admin rights — it uses the same public client the feed uses, so whatever
 * it can see is exactly what a normal visitor can see.
 *
 * It answers one question: when the bot hides something, does it actually
 * disappear for other people?
 *
 * The trick is simple. A hidden row should be INVISIBLE to this client. So if
 * this page can read rows where `hidden = true`, the database is not enforcing
 * the takedown, and that is the whole bug. If it cannot read any hidden rows,
 * the database is fine and the problem is that the bot never flagged the post
 * in the first place (old content, or the word list missed it).
 */

export const Route = createFileRoute("/takedown-health")({
  component: TakedownHealthPage,
});

/* -------------------------------------------------------------------------- */
/* Local word list                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Deliberately small and blunt. This is not the production filter — it exists
 * only so the page can spot obviously-violating text that is still visible.
 * Matching the real classifier exactly is not the point; finding leaks is.
 */
const BAD_PHRASES = [
  "nude",
  "nudes",
  "naked",
  "porn",
  "sex",
  "xxx",
  "onlyfans",
  "kys",
  "kill yourself",
  "kill you",
  "i will kill",
  "faggot",
  "retard",
  "nigger",
  "whore",
  "slut",
  "cum",
  "dick pic",
  "send pics",
  "free money",
  "cash app flip",
  "click this link",
];

function looksBad(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.toLowerCase();
  for (const phrase of BAD_PHRASES) {
    if (t.includes(phrase)) return phrase;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

type Leak = {
  table: string;
  id: string;
  username: string | null;
  matched: string;
  text: string;
};

type Report = {
  /** Rows this client could read that are flagged hidden. Must be 0. */
  hiddenRowsVisible: number;
  /** Total rows this client can read. */
  totalVisible: number;
  /** Visible rows whose text trips the local word list. */
  leaks: Leak[];
  /** True when the `hidden` column does not exist at all. */
  missingHiddenColumn: boolean;
  /** True when the `hidden_at` column does not exist. */
  missingHiddenAtColumn: boolean;
  errors: string[];
};

const EMPTY: Report = {
  hiddenRowsVisible: 0,
  totalVisible: 0,
  leaks: [],
  missingHiddenColumn: false,
  missingHiddenAtColumn: false,
  errors: [],
};

/* -------------------------------------------------------------------------- */
/* Checks                                                                     */
/* -------------------------------------------------------------------------- */

async function scanTable(
  table: string,
  textColumns: string[],
  report: Report,
  limit = 500,
): Promise<void> {
  const columns = ["id", "username", "hidden", "hidden_at", ...textColumns].join(", ");

  const { data, error } = await supabase
    .from(table as never)
    .select(columns)
    .limit(limit);

  if (error) {
    const msg = `${table}: ${error.message}`;
    // A missing column is itself a finding: it means the migration never ran.
    if (/hidden_at/i.test(error.message)) {
      report.missingHiddenAtColumn = true;
    } else if (/\bhidden\b/i.test(error.message)) {
      report.missingHiddenColumn = true;
    }
    report.errors.push(msg);
    return;
  }

  const rows = (data ?? []) as unknown as Record<string, unknown>[];

  for (const row of rows) {
    report.totalVisible += 1;

    if (row["hidden"] === true) {
      report.hiddenRowsVisible += 1;
    }

    const combined = textColumns
      .map((c) => (row[c] == null ? "" : String(row[c])))
      .join(" ");
    const matched = looksBad(combined);
    if (matched) {
      report.leaks.push({
        table,
        id: String(row["id"] ?? ""),
        username: (row["username"] as string | null) ?? null,
        matched,
        text: combined.slice(0, 120),
      });
    }
  }
}

async function runChecks(): Promise<Report> {
  const report: Report = { ...EMPTY, leaks: [], errors: [] };

  await scanTable("videos", ["caption"], report);
  await scanTable("comments", ["body"], report);
  await scanTable("full_videos", ["title", "description"], report);

  return report;
}

/* -------------------------------------------------------------------------- */
/* UI                                                                         */
/* -------------------------------------------------------------------------- */

function TakedownHealthPage() {
  const [report, setReport] = useState<Report>(EMPTY);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await runChecks());
    } catch (err) {
      setReport({
        ...EMPTY,
        leaks: [],
        errors: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rlsBroken = report.hiddenRowsVisible > 0;
  const hasLeaks = report.leaks.length > 0;
  const schemaMissing = report.missingHiddenColumn || report.missingHiddenAtColumn;

  let verdict: { tone: string; title: string; body: string };

  if (loading) {
    verdict = { tone: "muted", title: "Checking…", body: "Reading the database." };
  } else if (schemaMissing) {
    verdict = {
      tone: "bad",
      title: "The database was never updated",
      body:
        "The `hidden` / `hidden_at` columns do not exist on one of the tables, which means the SQL was never run against this database. That is why nothing hides. Run TINY-FIX-hide-takedowns.sql in the Supabase SQL editor for THIS project.",
    };
  } else if (rlsBroken) {
    verdict = {
      tone: "bad",
      title: "Takedowns are not enforced",
      body: `This page can read ${report.hiddenRowsVisible} row(s) that are flagged hidden. A normal visitor should never be able to. Row Level Security is off or the restrictive guard is missing — run TINY-FIX-hide-takedowns.sql in the Supabase SQL editor.`,
    };
  } else if (hasLeaks) {
    verdict = {
      tone: "warn",
      title: "Hiding works, but old content was never scanned",
      body: `${report.leaks.length} visible row(s) contain text the bot should have flagged. The triggers only check content when it is posted, so anything uploaded before the bot existed was never looked at. Run sql-editor-hide-everything-now.sql once to clear the backlog.`,
    };
  } else {
    verdict = {
      tone: "good",
      title: "Everything checks out",
      body:
        "No hidden rows are readable by this client, and no visible row contains text the bot should have caught. Takedowns are working.",
    };
  }

  const toneClass =
    verdict.tone === "bad"
      ? "border-red-500/40 bg-red-500/10 text-red-200"
      : verdict.tone === "warn"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
        : verdict.tone === "good"
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          : "border-white/10 bg-white/5 text-white/70";

  return (
    <div className="min-h-screen bg-black px-4 py-8 text-white">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold">Takedown health check</h1>
          <p className="text-sm text-white/60">
            Reads the database with the same public client the feed uses, so whatever
            this page can see is exactly what a normal visitor can see.
          </p>
        </header>

        <div className={`rounded-xl border p-4 ${toneClass}`}>
          <p className="text-base font-semibold">{verdict.title}</p>
          <p className="mt-1 text-sm leading-relaxed opacity-90">{verdict.body}</p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Rows readable" value={report.totalVisible} />
          <Stat
            label="Hidden rows readable"
            value={report.hiddenRowsVisible}
            bad={report.hiddenRowsVisible > 0}
          />
          <Stat
            label="Text leaks"
            value={report.leaks.length}
            bad={report.leaks.length > 0}
          />
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
          >
            {loading ? "Checking…" : "Re-check"}
          </button>
        </div>

        {report.leaks.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-white/50">
              Visible content the bot should have caught
            </h2>
            <div className="divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10">
              {report.leaks.slice(0, 50).map((leak) => (
                <div key={`${leak.table}-${leak.id}`} className="space-y-1 p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-white/40">{leak.table}</span>
                    <span className="rounded bg-red-500/20 px-2 py-0.5 text-xs text-red-300">
                      matched “{leak.matched}”
                    </span>
                  </div>
                  <p className="text-white/80">@{leak.username ?? "unknown"}</p>
                  <p className="text-white/50">{leak.text}</p>
                </div>
              ))}
            </div>
            {report.leaks.length > 50 && (
              <p className="text-xs text-white/40">
                Showing the first 50 of {report.leaks.length}.
              </p>
            )}
          </section>
        )}

        {report.errors.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-white/50">
              Errors
            </h2>
            <div className="space-y-1 rounded-xl border border-white/10 p-3">
              {report.errors.map((e) => (
                <p key={e} className="font-mono text-xs text-red-300">
                  {e}
                </p>
              ))}
            </div>
          </section>
        )}

        <footer className="border-t border-white/10 pt-4 text-xs leading-relaxed text-white/40">
          <p>
            How to read this: a hidden row must be invisible here. If
            “Hidden rows readable” is above zero, the database is not enforcing
            takedowns. If it is zero but there are text leaks, hiding works and the
            old content simply was never scanned.
          </p>
        </footer>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  bad = false,
}: {
  label: string;
  value: number;
  bad?: boolean;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <p className="text-xs uppercase tracking-wide text-white/40">{label}</p>
      <p className={`text-2xl font-bold ${bad ? "text-red-400" : "text-white"}`}>
        {value}
      </p>
    </div>
  );
}
