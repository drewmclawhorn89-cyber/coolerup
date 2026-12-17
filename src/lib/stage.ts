/**
 * Data layer for the Christmas Live stage.
 *
 * One event (`christmas-live`), one ordered singer queue, one "who is on stage
 * right now" row. Reads are public; every write goes through an admin-checked
 * RPC in `supabase/migrations/20261331000000_christmas_live_event.sql`.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { CHRISTMAS_LIVE_SLUG } from "@/lib/christmasLive";
import { encodeSoundNameParam, getCachedSound, getSound, type Sound } from "@/lib/sounds";

export type ChristmasLiveEvent = {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  event_month: number;
  event_day: number;
  /** Day of month the stage closes; lets the window span several days. */
  event_end_day: number;
  starts_at_time: string;
  ends_at_time: string;
  recurs_yearly: boolean;
};

export type StagePerformer = {
  id: string;
  event_id: string;
  user_id: string | null;
  username: string;
  song_title: string;
  song_kind: "original" | "cover" | "public_domain" | string;
  rights_note: string | null;
  position: number;
  status: "queued" | "on_stage" | "done";
};

export type StageState = {
  event_id: string;
  current_performer_id: string | null;
  is_live: boolean;
  started_at: string | null;
};

export type StageData = {
  event: ChristmasLiveEvent | null;
  performers: StagePerformer[];
  state: StageState | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

/** Loads the event, the queue and the live stage state, and keeps them fresh. */
export function useChristmasLiveStage(): StageData {
  const [event, setEvent] = useState<ChristmasLiveEvent | null>(null);
  const [performers, setPerformers] = useState<StagePerformer[]>([]);
  const [state, setState] = useState<StageState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const eventId = useRef<string | null>(null);

  const reload = useCallback(async () => {
    const { data: eventRow, error: eventError } = await supabase
      .from("christmas_live_event")
      .select("*")
      .eq("slug", CHRISTMAS_LIVE_SLUG)
      .maybeSingle();

    if (eventError) {
      setError(eventError.message);
      setLoading(false);
      return;
    }
    if (!eventRow) {
      setError("The Christmas Live event is missing");
      setLoading(false);
      return;
    }

    const row = eventRow as ChristmasLiveEvent;
    eventId.current = row.id;
    setEvent(row);

    const [{ data: queue }, { data: stage }] = await Promise.all([
      supabase
        .from("stage_performers")
        .select("*")
        .eq("event_id", row.id)
        .order("position", { ascending: true }),
      supabase.from("stage_state").select("*").eq("event_id", row.id).maybeSingle(),
    ]);

    setPerformers((queue ?? []) as StagePerformer[]);
    setState((stage ?? null) as StageState | null);
    setError(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Realtime: the queue and the stage state both change while the show runs.
  useEffect(() => {
    if (!eventId.current) return;
    const id = eventId.current;
    const channel = supabase
      .channel(`coolerup-christmas-stage-data-${id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stage_performers", filter: `event_id=eq.${id}` },
        () => void reload(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stage_state", filter: `event_id=eq.${id}` },
        () => void reload(),
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [event?.id, reload]);

  return { event, performers, state, loading, error, reload };
}

/** The singer currently on stage, if any. */
export function currentPerformer(
  performers: StagePerformer[],
  state: StageState | null,
): StagePerformer | null {
  if (!state?.current_performer_id) return null;
  return performers.find((p) => p.id === state.current_performer_id) ?? null;
}

/** Everyone still waiting their turn, in order. */
export function queuedPerformers(performers: StagePerformer[]): StagePerformer[] {
  return performers.filter((p) => p.status === "queued").sort((a, b) => a.position - b.position);
}

/* -------------------------------------------------------------------------- */
/*  Stage Sounds (backed by Coolerup `sounds`)                                */
/* -------------------------------------------------------------------------- */

const STAGE_SOUND_TAG_RE = /\[\[sound:([0-9a-f-]{36}|[^\]\s]+)\]\]/i;
const STAGE_SOUND_TAGS_GLOBAL_RE = /\s*\[\[sound:[^\]]+\]\]\s*/gi;

/** Pull the Coolerup `sounds.id` out of a performer's `rights_note`, if tagged. */
export function extractStageSoundId(rightsNote: string | null | undefined): string | null {
  if (!rightsNote) return null;
  const match = STAGE_SOUND_TAG_RE.exec(rightsNote);
  return match?.[1]?.trim() || null;
}

/** Human-visible rights note with any internal `[[sound:...]]` tag stripped. */
export function displayStageRightsNote(rightsNote: string | null | undefined): string | null {
  if (!rightsNote) return null;
  const clean = rightsNote.replace(STAGE_SOUND_TAGS_GLOBAL_RE, " ").replace(/\s+/g, " ").trim();
  return clean || null;
}

/** Attach a `[[sound:<id>]]` marker to a performer's rights note without altering schema. */
export function encodeStageRightsWithSound(
  rightsNote: string | null | undefined,
  soundId: string | null | undefined,
): string | null {
  const cleanNote = displayStageRightsNote(rightsNote);
  const cleanId = soundId?.trim() || "";
  if (!cleanId) return cleanNote;
  const tag = `[[sound:${cleanId}]]`;
  return cleanNote ? `${cleanNote} ${tag}` : tag;
}

/**
 * Resolve the Coolerup `Sound` row attached to a Christmas Live performer.
 * Checks an explicit `[[sound:<id>]]` tag first, then matches `song_title` (or
 * `"Christmas - <song_title>"`) against `public.sounds`.
 */
export async function resolveStagePerformerSound(
  performer: Pick<StagePerformer, "song_title" | "rights_note"> | null | undefined,
): Promise<Sound | null> {
  if (!performer) return null;

  const taggedId = extractStageSoundId(performer.rights_note);
  if (taggedId) {
    const cached = getCachedSound(taggedId);
    if (cached) return cached;
  }

  const title = performer.song_title?.trim() ?? "";
  if (title) {
    const cachedByName = getCachedSound(encodeSoundNameParam(title));
    if (cachedByName) return cachedByName;
  }

  if (typeof supabase?.from !== "function") return null;

  try {
    if (taggedId) {
      const byId = await getSound(taggedId);
      if (byId) return byId;
    }
    if (!title) return null;
    const byExactTitle = await getSound(encodeSoundNameParam(title));
    if (byExactTitle) return byExactTitle;
    if (!/^christmas\s*-\s*/i.test(title)) {
      const byChristmasTitle = await getSound(encodeSoundNameParam(`Christmas - ${title}`));
      if (byChristmasTitle) return byChristmasTitle;
    }
  } catch {
    return null;
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Admin actions                                                             */
/* -------------------------------------------------------------------------- */

export type StageActionResult = { ok: boolean; error?: string };

async function runStageRpc(fn: string, args: Record<string, unknown>): Promise<StageActionResult> {
  const { error } = await supabase.rpc(fn as never, args as never);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export function addStagePerformer(input: {
  username: string;
  songTitle: string;
  songKind: string;
  rightsNote?: string;
  soundId?: string | null;
}): Promise<StageActionResult> {
  return runStageRpc("stage_add_performer", {
    _username: input.username,
    _song_title: input.songTitle,
    _song_kind: input.songKind,
    _rights_note: encodeStageRightsWithSound(input.rightsNote, input.soundId),
    _event_slug: CHRISTMAS_LIVE_SLUG,
  });
}

export function removeStagePerformer(id: string): Promise<StageActionResult> {
  return runStageRpc("stage_remove_performer", { _id: id });
}

export function bringOnStage(id: string): Promise<StageActionResult> {
  return runStageRpc("stage_bring_on", { _id: id });
}

export function nextSinger(): Promise<StageActionResult> {
  return runStageRpc("stage_next_singer", { _event_slug: CHRISTMAS_LIVE_SLUG });
}

export function endStage(): Promise<StageActionResult> {
  return runStageRpc("stage_end", { _event_slug: CHRISTMAS_LIVE_SLUG });
}

/* -------------------------------------------------------------------------- */
/*  Reminders                                                                 */
/* -------------------------------------------------------------------------- */

export type EventReminder = {
  id: string;
  event_id: string;
  user_id: string;
  remind: boolean;
  going: boolean;
};

export async function loadEventReminder(
  userId: string,
  eventId: string,
): Promise<EventReminder | null> {
  const { data, error } = await supabase
    .from("event_reminders")
    .select("*")
    .eq("user_id", userId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) return null;
  return (data ?? null) as EventReminder | null;
}

export async function saveEventReminder(
  remind: boolean,
  going: boolean,
): Promise<StageActionResult> {
  const { error } = await supabase.rpc("set_event_reminder", {
    _remind: remind,
    _going: going,
    _event_slug: CHRISTMAS_LIVE_SLUG,
  });
  return error ? { ok: false, error: error.message } : { ok: true };
}
