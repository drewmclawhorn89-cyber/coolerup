import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isMockSupabaseClient } from "@/integrations/supabase/mock";
import { untypedDb } from "./untypedDb";
import { parseCaption, type Video } from "./loop";
import { isBannedAuthor, normaliseHandle } from "./safety";

export type KidAgeGroup = "younger" | "older" | "tween";
export type VideoKidAgeGroup = "all" | KidAgeGroup;

export const KID_AGE_GROUPS: {
  id: KidAgeGroup;
  label: string;
  ages: string;
  description: string;
}[] = [
  {
    id: "younger",
    label: "Younger",
    ages: "Ages 3–5",
    description: "Gentle stories, songs, animals, and early learning clips.",
  },
  {
    id: "older",
    label: "Older",
    ages: "Ages 6–9",
    description: "Crafts, science experiments, sports, cartoons, and music.",
  },
  {
    id: "tween",
    label: "Tween",
    ages: "Ages 10–12",
    description: "Gaming highlights, skate tricks, DIY projects, and comedy.",
  },
];

export const KID_TIME_LIMIT_OPTIONS: { minutes: number | null; label: string }[] = [
  { minutes: null, label: "No limit" },
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 45, label: "45 min" },
  { minutes: 60, label: "60 min" },
];

export type ParentControlsState = {
  pinHash: string | null;
  ageGroup: KidAgeGroup;
  timeLimitMinutes: number | null;
  blockedVideoIds: string[];
  blockedCreators: string[];
  updatedAt: number;
};

export type KidWatchHistoryEntry = {
  id: string;
  videoId: string;
  creatorUsername: string;
  caption: string;
  watchedAt: number;
};

export type KidsAdminVideoRow = {
  id: string;
  username: string;
  caption: string;
  video_url: string;
  created_at: string;
  kid_safe: boolean;
  kid_age_group: VideoKidAgeGroup;
  is_mature: boolean;
  is_paid: boolean;
  is_tiktok: boolean;
  hidden: boolean;
};

const KIDS_ACTIVE_KEY = "coolerup:kids:active:v1";
const PARENT_CONTROLS_KEY = "coolerup:kids:controls:v1";
const KIDS_HISTORY_KEY = "coolerup:kids:watch-history:v1";
const KIDS_ELAPSED_KEY = "coolerup:kids:elapsed-seconds:v1";
export const KIDS_STATE_EVENT = "coolerup:kids-state-changed";

const DEFAULT_CONTROLS: ParentControlsState = {
  pinHash: null,
  ageGroup: "older",
  timeLimitMinutes: null,
  blockedVideoIds: [],
  blockedCreators: [],
  updatedAt: 0,
};

function emitKidsStateChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(KIDS_STATE_EVENT));
  }
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin.trim());
}

/**
 * Pure JS SHA-256 fallback used only when Web Crypto `crypto.subtle` is absent
 * (for example in non-HTTPS test runners). Returns lowercase hex.
 */
function sha256HexFallback(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + k[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0]! + a) >>> 0;
    hash[1] = (hash[1]! + b) >>> 0;
    hash[2] = (hash[2]! + c) >>> 0;
    hash[3] = (hash[3]! + d) >>> 0;
    hash[4] = (hash[4]! + e) >>> 0;
    hash[5] = (hash[5]! + f) >>> 0;
    hash[6] = (hash[6]! + g) >>> 0;
    hash[7] = (hash[7]! + h) >>> 0;
  }

  return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    try {
      const data = new TextEncoder().encode(input);
      const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fallback below when subtle crypto throws in restricted contexts.
    }
  }
  return sha256HexFallback(input);
}

function randomSaltHex(): string {
  const buf = new Uint8Array(12);
  if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashParentPin(pin: string, existingSalt?: string): Promise<string> {
  const clean = pin.trim();
  const salt = existingSalt || randomSaltHex();
  const digest = await sha256Hex(`coolerup-kids-pin:${salt}:${clean}`);
  return `v1:${salt}:${digest}`;
}

export async function verifyParentPin(
  pin: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  if (!storedHash || !isValidPinFormat(pin)) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) return false;
  const candidate = await hashParentPin(pin, parts[1]);
  if (candidate.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}

export function readParentControls(): ParentControlsState {
  if (typeof window === "undefined") return { ...DEFAULT_CONTROLS };
  try {
    const raw = window.localStorage.getItem(PARENT_CONTROLS_KEY);
    if (!raw) return { ...DEFAULT_CONTROLS };
    const parsed = JSON.parse(raw) as Partial<ParentControlsState> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_CONTROLS };
    const ageGroup: KidAgeGroup =
      parsed.ageGroup === "younger" || parsed.ageGroup === "older" || parsed.ageGroup === "tween"
        ? parsed.ageGroup
        : "older";
    const timeLimit =
      typeof parsed.timeLimitMinutes === "number" &&
      Number.isFinite(parsed.timeLimitMinutes) &&
      parsed.timeLimitMinutes >= 5
        ? Math.min(240, Math.round(parsed.timeLimitMinutes))
        : null;
    return {
      pinHash: typeof parsed.pinHash === "string" && parsed.pinHash ? parsed.pinHash : null,
      ageGroup,
      timeLimitMinutes: timeLimit,
      blockedVideoIds: Array.isArray(parsed.blockedVideoIds)
        ? parsed.blockedVideoIds.filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          )
        : [],
      blockedCreators: Array.isArray(parsed.blockedCreators)
        ? parsed.blockedCreators
            .map((h) => normaliseHandle(typeof h === "string" ? h : ""))
            .filter(Boolean)
        : [],
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    return { ...DEFAULT_CONTROLS };
  }
}

function writeParentControlsLocal(next: ParentControlsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PARENT_CONTROLS_KEY, JSON.stringify(next));
  } catch {
    // Ignore private mode storage errors.
  }
  emitKidsStateChanged();
}

/** Marker kept locally when the real PIN hash lives only on the server. */
const SERVER_PIN_MARKER = "server";
/** Last Kids Mode state the server reported for the signed-in account. */
let serverKidsActive: boolean | null = null;

type KidsRpc = (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
const kidsRpc: KidsRpc = (fn, args) =>
  (supabase.rpc as unknown as KidsRpc)(fn, args);

/** Signed-in account whose Parent PIN and Kids Mode state the server enforces. */
async function serverUserId(): Promise<string | null> {
  if (isMockSupabaseClient(supabase)) return null;
  try {
    return (await supabase.auth.getSession()).data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

function setLocalKidsActive(active: boolean): void {
  try {
    if (active) window.localStorage.setItem(KIDS_ACTIVE_KEY, "1");
    else window.localStorage.removeItem(KIDS_ACTIVE_KEY);
  } catch {
    // ignore
  }
}

async function syncParentControlsToSupabase(
  controls: ParentControlsState,
  userId?: string | null,
): Promise<void> {
  try {
    const uid = userId || (await supabase.auth.getSession()).data.session?.user?.id || null;
    if (!uid) return;
    if (isMockSupabaseClient(supabase)) {
      await untypedDb.from("parent_controls").upsert(
        {
          user_id: uid,
          pin_hash: controls.pinHash,
          age_group: controls.ageGroup,
          time_limit_minutes: controls.timeLimitMinutes,
          blocked_video_ids: controls.blockedVideoIds,
          blocked_creators: controls.blockedCreators,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
      return;
    }
    // The PIN is never sent here; the server refuses changes while Kids Mode is on.
    await kidsRpc("parent_controls_update", {
      p_age_group: controls.ageGroup,
      p_time_limit_minutes: controls.timeLimitMinutes,
      p_blocked_video_ids: controls.blockedVideoIds,
      p_blocked_creators: controls.blockedCreators,
    });
  } catch {
    // Offline or migration not yet run: local controls remain intact.
  }
}

export async function hydrateParentControls(userId?: string | null): Promise<ParentControlsState> {
  const local = readParentControls();
  if (!userId) return local;
  if (!isMockSupabaseClient(supabase)) {
    try {
      const { data, error } = await kidsRpc("parent_controls_get");
      if (error) return local;
      const row = (Array.isArray(data) ? data[0] : data) as
        | {
            has_pin?: boolean;
            age_group?: string | null;
            time_limit_minutes?: number | null;
            blocked_video_ids?: string[] | null;
            blocked_creators?: string[] | null;
            kids_mode_active?: boolean;
            updated_at?: string | null;
          }
        | undefined;
      const merged: ParentControlsState = {
        pinHash: row?.has_pin ? SERVER_PIN_MARKER : null,
        ageGroup:
          row?.age_group === "younger" || row?.age_group === "older" || row?.age_group === "tween"
            ? row.age_group
            : local.ageGroup,
        timeLimitMinutes: row ? (row.time_limit_minutes ?? null) : local.timeLimitMinutes,
        blockedVideoIds: Array.isArray(row?.blocked_video_ids) ? row.blocked_video_ids : [],
        blockedCreators: Array.isArray(row?.blocked_creators)
          ? row.blocked_creators.map((c) => normaliseHandle(c)).filter(Boolean)
          : [],
        updatedAt: row?.updated_at ? Date.parse(row.updated_at) : 0,
      };
      serverKidsActive = Boolean(row?.kids_mode_active);
      setLocalKidsActive(serverKidsActive);
      writeParentControlsLocal(merged);
      return merged;
    } catch {
      return local;
    }
  }
  try {
    const { data, error } = await untypedDb
      .from("parent_controls")
      .select(
        "pin_hash, age_group, time_limit_minutes, blocked_video_ids, blocked_creators, updated_at",
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return local;
    const remote = data as {
      pin_hash?: string | null;
      age_group?: string | null;
      time_limit_minutes?: number | null;
      blocked_video_ids?: string[] | null;
      blocked_creators?: string[] | null;
      updated_at?: string | null;
    };
    const remoteUpdated = remote.updated_at ? Date.parse(remote.updated_at) : 0;
    if (local.updatedAt > remoteUpdated && local.pinHash) {
      await syncParentControlsToSupabase(local, userId);
      return local;
    }
    const merged: ParentControlsState = {
      pinHash: remote.pin_hash ?? local.pinHash,
      ageGroup:
        remote.age_group === "younger" ||
        remote.age_group === "older" ||
        remote.age_group === "tween"
          ? remote.age_group
          : local.ageGroup,
      timeLimitMinutes:
        remote.time_limit_minutes !== undefined
          ? remote.time_limit_minutes
          : local.timeLimitMinutes,
      blockedVideoIds: Array.isArray(remote.blocked_video_ids)
        ? remote.blocked_video_ids
        : local.blockedVideoIds,
      blockedCreators: Array.isArray(remote.blocked_creators)
        ? remote.blocked_creators.map((c) => normaliseHandle(c)).filter(Boolean)
        : local.blockedCreators,
      updatedAt: Math.max(remoteUpdated || 0, local.updatedAt),
    };
    writeParentControlsLocal(merged);
    return merged;
  } catch {
    return local;
  }
}

export async function updateParentControls(
  patch: Partial<Omit<ParentControlsState, "updatedAt">>,
  userId?: string | null,
): Promise<ParentControlsState> {
  const current = readParentControls();
  const next: ParentControlsState = {
    ...current,
    ...patch,
    blockedCreators: (patch.blockedCreators ?? current.blockedCreators)
      .map((c) => normaliseHandle(c))
      .filter(Boolean),
    blockedVideoIds: Array.from(
      new Set((patch.blockedVideoIds ?? current.blockedVideoIds).filter(Boolean)),
    ),
    updatedAt: Date.now(),
  };
  writeParentControlsLocal(next);
  await syncParentControlsToSupabase(next, userId);
  return next;
}

export function hasParentPin(): boolean {
  return Boolean(readParentControls().pinHash);
}

export async function setupParentPin(
  pin: string,
  userId?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const clean = pin.trim();
  if (!isValidPinFormat(clean)) {
    return { ok: false, error: "Enter a 4-digit Parent PIN (numbers 0–9 only)." };
  }
  if (!isMockSupabaseClient(supabase)) {
    const uid = await serverUserId();
    if (!uid) return { ok: false, error: "Sign in to set a Parent PIN." };
    const { error } = await kidsRpc("parent_pin_set", { p_current_pin: null, p_new_pin: clean });
    if (error) return { ok: false, error: error.message || "Couldn't save the Parent PIN." };
    writeParentControlsLocal({ ...readParentControls(), pinHash: SERVER_PIN_MARKER, updatedAt: Date.now() });
    return { ok: true };
  }
  const hash = await hashParentPin(clean);
  await updateParentControls({ pinHash: hash }, userId);
  return { ok: true };
}

export async function checkParentPin(pin: string): Promise<boolean> {
  if (await serverUserId()) {
    const { data, error } = await kidsRpc("parent_pin_check", { p_pin: pin.trim() });
    return !error && data === true;
  }
  const controls = readParentControls();
  return verifyParentPin(pin, controls.pinHash);
}

export async function changeParentPin(
  currentPin: string,
  nextPin: string,
  userId?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (await serverUserId()) {
    if (!isValidPinFormat(nextPin.trim())) {
      return { ok: false, error: "Enter a 4-digit Parent PIN (numbers 0–9 only)." };
    }
    const { error } = await kidsRpc("parent_pin_set", {
      p_current_pin: currentPin.trim(),
      p_new_pin: nextPin.trim(),
    });
    if (error) return { ok: false, error: error.message || "Current Parent PIN is incorrect." };
    return { ok: true };
  }
  const validCurrent = await checkParentPin(currentPin);
  if (!validCurrent) {
    return { ok: false, error: "Current Parent PIN is incorrect." };
  }
  return setupParentPin(nextPin, userId);
}

export function isKidsModeActive(): boolean {
  if (typeof window === "undefined") return false;
  try {
    // The server's state wins for signed-in accounts, so clearing browser
    // storage can't drop Kids Mode.
    return serverKidsActive === true || window.localStorage.getItem(KIDS_ACTIVE_KEY) === "1";
  } catch {
    return false;
  }
}

export function readKidsElapsedSeconds(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = Number(window.localStorage.getItem(KIDS_ELAPSED_KEY) || "0");
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  } catch {
    return 0;
  }
}

function writeKidsElapsedSeconds(seconds: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KIDS_ELAPSED_KEY, String(Math.max(0, Math.floor(seconds))));
  } catch {
    // ignore
  }
}

export function resetKidsSessionTimer(): void {
  writeKidsElapsedSeconds(0);
  emitKidsStateChanged();
}

export function tickKidsWatchTime(deltaSeconds: number): number {
  if (!isKidsModeActive() || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
    return readKidsElapsedSeconds();
  }
  const next = readKidsElapsedSeconds() + Math.floor(deltaSeconds);
  writeKidsElapsedSeconds(next);
  emitKidsStateChanged();
  return next;
}

export function isKidsTimeLimitExpired(
  controls: ParentControlsState = readParentControls(),
  elapsedSeconds: number = readKidsElapsedSeconds(),
): boolean {
  if (!controls.timeLimitMinutes) return false;
  return elapsedSeconds >= controls.timeLimitMinutes * 60;
}

export async function enterKidsModeWithPin(pin: string): Promise<{ ok: boolean; error?: string }> {
  if (await serverUserId()) {
    const { error } = await kidsRpc("kids_mode_set", { p_pin: pin.trim(), p_active: true });
    if (error) return { ok: false, error: "Wrong Parent PIN. Cannot enter Kids Mode." };
    serverKidsActive = true;
    setLocalKidsActive(true);
    emitKidsStateChanged();
    return { ok: true };
  }
  if (!isMockSupabaseClient(supabase)) {
    return { ok: false, error: "Sign in to use Kids Mode." };
  }
  const controls = readParentControls();
  if (!controls.pinHash) {
    return { ok: false, error: "Set a 4-digit Parent PIN first." };
  }
  const valid = await verifyParentPin(pin, controls.pinHash);
  if (!valid) {
    return { ok: false, error: "Wrong Parent PIN. Cannot enter Kids Mode." };
  }
  try {
    window.localStorage.setItem(KIDS_ACTIVE_KEY, "1");
  } catch {
    return { ok: false, error: "Could not save Kids Mode state." };
  }
  emitKidsStateChanged();
  return { ok: true };
}

export async function exitKidsModeWithPin(pin: string): Promise<{ ok: boolean; error?: string }> {
  if (await serverUserId()) {
    const { error } = await kidsRpc("kids_mode_set", { p_pin: pin.trim(), p_active: false });
    if (error) return { ok: false, error: "Wrong Parent PIN. Coolerup Kids stays locked." };
    serverKidsActive = false;
    setLocalKidsActive(false);
    emitKidsStateChanged();
    return { ok: true };
  }
  const controls = readParentControls();
  if (!controls.pinHash) {
    return { ok: false, error: "Parent PIN is required to exit Kids Mode." };
  }
  const valid = await verifyParentPin(pin, controls.pinHash);
  if (!valid) {
    return { ok: false, error: "Wrong Parent PIN. Coolerup Kids stays locked." };
  }
  try {
    window.localStorage.removeItem(KIDS_ACTIVE_KEY);
  } catch {
    // ignore
  }
  emitKidsStateChanged();
  return { ok: true };
}

export async function extendKidsTimeWithPin(pin: string): Promise<{ ok: boolean; error?: string }> {
  const valid = await checkParentPin(pin);
  if (!valid) {
    return { ok: false, error: "Wrong Parent PIN." };
  }
  resetKidsSessionTimer();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Kids Watch History (strictly isolated from adult watch history)
// ---------------------------------------------------------------------------

export function readKidWatchHistory(): KidWatchHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KIDS_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row): row is KidWatchHistoryEntry => {
        return Boolean(
          row &&
          typeof row === "object" &&
          typeof (row as KidWatchHistoryEntry).videoId === "string",
        );
      })
      .sort((a, b) => b.watchedAt - a.watchedAt);
  } catch {
    return [];
  }
}

function writeKidWatchHistoryLocal(items: KidWatchHistoryEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KIDS_HISTORY_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // ignore
  }
  emitKidsStateChanged();
}

export async function recordKidWatchHistory(
  video: Pick<Video, "id" | "username" | "caption">,
  parentUserId?: string | null,
): Promise<KidWatchHistoryEntry> {
  const cleanCaption = stripLinksForKids(parseCaption(video.caption).text) || "Kid-safe video";
  const entry: KidWatchHistoryEntry = {
    id: `kid_${video.id}`,
    videoId: video.id,
    creatorUsername: normaliseHandle(video.username) || "creator",
    caption: cleanCaption,
    watchedAt: Date.now(),
  };

  const existing = readKidWatchHistory().filter((item) => item.videoId !== video.id);
  writeKidWatchHistoryLocal([entry, ...existing]);

  if (parentUserId) {
    try {
      await untypedDb.from("kid_watch_history").upsert(
        {
          parent_user_id: parentUserId,
          video_id: video.id,
          creator_username: entry.creatorUsername,
          caption: entry.caption,
          watched_at: new Date(entry.watchedAt).toISOString(),
        },
        { onConflict: "parent_user_id,video_id" },
      );
    } catch {
      // Offline / migration pending: local history still works.
    }
  }

  return entry;
}

export async function clearKidWatchHistory(parentUserId?: string | null): Promise<void> {
  writeKidWatchHistoryLocal([]);
  if (parentUserId) {
    try {
      await untypedDb.from("kid_watch_history").delete().eq("parent_user_id", parentUserId);
    } catch {
      // ignore
    }
  }
}

export async function hydrateKidWatchHistory(
  parentUserId?: string | null,
): Promise<KidWatchHistoryEntry[]> {
  const local = readKidWatchHistory();
  if (!parentUserId) return local;
  try {
    const { data, error } = await untypedDb
      .from("kid_watch_history")
      .select("id, video_id, creator_username, caption, watched_at")
      .eq("parent_user_id", parentUserId)
      .order("watched_at", { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data)) return local;
    const merged = new Map<string, KidWatchHistoryEntry>();
    for (const item of local) merged.set(item.videoId, item);
    for (const row of data as Array<{
      id: string;
      video_id: string;
      creator_username?: string | null;
      caption?: string | null;
      watched_at?: string | null;
    }>) {
      const watchedAt = row.watched_at ? Date.parse(row.watched_at) : 0;
      const prev = merged.get(row.video_id);
      if (!prev || watchedAt > prev.watchedAt) {
        merged.set(row.video_id, {
          id: row.id || `kid_${row.video_id}`,
          videoId: row.video_id,
          creatorUsername: row.creator_username || "creator",
          caption: row.caption || "Kid-safe video",
          watchedAt: Number.isFinite(watchedAt) ? watchedAt : Date.now(),
        });
      }
    }
    const sorted = Array.from(merged.values()).sort((a, b) => b.watchedAt - a.watchedAt);
    writeKidWatchHistoryLocal(sorted);
    return sorted;
  } catch {
    return local;
  }
}

// ---------------------------------------------------------------------------
// Strict Kids Safety Filter (defense-in-depth on top of `kid_safe = true`)
// ---------------------------------------------------------------------------

const KIDS_BLOCKED_PATTERNS: RegExp[] = [
  // Profanity / cursing
  /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|dick\w*|cock(?!atoo)\w*|pussy|whore\w*|slut\w*|motherfucker\w*|stfu|wtf|bullshit|jackass|dumbass)\b/i,
  // Sexual talk / nudes / NSFW / 18+
  /\b(nude|nudes|naked|nsfw|18\+|onlyfans|porn\w*|sex\w*|lingerie|stripper|stripping|thirst\s?trap|horny|erotic\w*|fetish\w*|kink\w*|boobs|tits|booty|hooker|escort)\b/i,
  // Violence / weapons / gore
  /\b(murder\w*|shoot(?:ing|er)?|gunshot|stab(?:bing|bed)?|gore|gory|decapitat\w*|behead\w*|tortur\w*|bloodbath|homicide|massacre|knife\s*fight|kill\s+(?:him|her|them|you|everyone))\b/i,
  // Scary / horror
  /\b(jumpscare\w*|horror|nightmare\w*|demon(?:ic)?|satan(?:ic)?|creepypasta|slenderman|possessed|haunted\s+doll|bloody\s+mary)\b/i,
  // Dating / adult romance
  /\b(dating|tinder|hinge|bumble|hook\s*up|hookup|one\s+night\s+stand|make\s+out|sugar\s+(?:daddy|mama|baby)|hot\s+singles)\b/i,
  // Alcohol / drugs / smoking / vaping
  /\b(alcohol|beer|wine|vodka|tequila|whiskey|bourbon|drunk|wasted|hangover|weed|marijuana|cannabis|420|cocaine|meth|heroin|fentanyl|vape|vaping|nicotine|cigarette|blunt|bong)\b/i,
  // Self-harm
  /\b(suicid\w*|self[\s-]?harm|kill\s+myself|cut\s+myself|end\s+my\s+life|overdose|anorexi\w*|bulimi\w*)\b/i,
  // Spam / scams / external links / financial asks
  /(https?:\/\/|www\.|link\s+in\s+bio|cash\s?app|venmo|paypal|only\s*fans|telegram|t\.me\/|discord\.gg|crypto\s*giveaway|free\s+money|dm\s+me\s+for)/i,
];

export function stripLinksForKids(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bwww\.\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isKidsTextSafe(
  caption: string | null | undefined,
  username?: string | null,
): boolean {
  const parsed = parseCaption(caption ?? "").text;
  const combined = `${parsed} ${caption ?? ""} ${username ?? ""}`;
  return !KIDS_BLOCKED_PATTERNS.some((pattern) => pattern.test(combined));
}

export function isVideoAllowedForAgeGroup(
  videoAgeGroup: string | null | undefined,
  selectedAgeGroup: KidAgeGroup,
): boolean {
  const tier = (videoAgeGroup ?? "all").toLowerCase();
  if (tier === "all" || tier === "") return true;
  if (selectedAgeGroup === "younger") return tier === "younger";
  if (selectedAgeGroup === "older") return tier === "younger" || tier === "older";
  return tier === "younger" || tier === "older" || tier === "tween";
}

const CLEAN_SOURCE_PROVIDERS = new Set(["coolerup", "internal", "local", "camera"]);

export function isExternalVideoRow(video: Partial<Video>): boolean {
  if (video.is_tiktok || video.tiktok_id || video.source_url) return true;
  const provider = (video.source_provider ?? "").trim().toLowerCase();
  if (provider && !CLEAN_SOURCE_PROVIDERS.has(provider)) return true;
  const url = (video.video_url ?? "").trim();
  if (!url) return true;
  if (/tiktok\.com|youtube\.com|youtu\.be|instagram\.com|vimeo\.com/i.test(url)) return true;
  return false;
}

export function isKidSafeVideo(
  video: Video,
  controls: ParentControlsState = readParentControls(),
  bannedHandles?: Set<string>,
): boolean {
  // 1. Strict whitelist: ONLY videos explicitly marked kid_safe === true.
  if (video.kid_safe !== true) return false;
  // 2. Hidden / banned authors stay hidden identically to main app.
  if (video.hidden) return false;
  if (bannedHandles && isBannedAuthor(bannedHandles, video.username)) return false;
  // 3. Mature, paid, and external links/embeds are forbidden in Kids Mode.
  if (video.is_mature || video.is_paid) return false;
  if (isExternalVideoRow(video)) return false;
  // 4. Parent-blocked videos & creators.
  if (controls.blockedVideoIds.includes(video.id)) return false;
  const creator = normaliseHandle(video.username);
  if (creator && controls.blockedCreators.includes(creator)) return false;
  // 5. Age group tier filter.
  if (!isVideoAllowedForAgeGroup(video.kid_age_group, controls.ageGroup)) return false;
  // 6. Stricter borderline text filter.
  if (!isKidsTextSafe(video.caption, video.username)) return false;
  return true;
}

export function filterAndShuffleKidSafeVideos(
  videos: Video[],
  controls: ParentControlsState = readParentControls(),
  bannedHandles?: Set<string>,
): Video[] {
  const filtered = videos.filter((v) => isKidSafeVideo(v, controls, bannedHandles));
  for (let i = filtered.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = filtered[i]!;
    filtered[i] = filtered[j]!;
    filtered[j] = tmp;
  }
  return filtered;
}

// Ordered from richest schema to oldest schema, while ALWAYS keeping `kid_safe`
// and `kid_age_group` so queries fail closed if the Kids migration has not run.
const KID_VIDEO_SELECT_TIERS = [
  "id, user_id, username, caption, video_url, created_at, kid_safe, kid_age_group, is_mature, is_paid, is_tiktok, tiktok_id, source_url, source_provider, hidden",
  "id, user_id, username, caption, video_url, created_at, kid_safe, kid_age_group, is_mature, is_paid, is_tiktok, tiktok_id, hidden",
  "id, user_id, username, caption, video_url, created_at, kid_safe, kid_age_group, is_mature, is_paid, hidden",
  "id, username, caption, video_url, created_at, kid_safe, kid_age_group, is_mature, hidden",
  "id, username, caption, video_url, created_at, kid_safe, kid_age_group",
] as const;

function isMissingColumnError(
  err: { message?: string; details?: string; code?: string } | null,
): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  return /column .* does not exist|could not find .* column|schema cache/i.test(
    `${err.message ?? ""} ${err.details ?? ""}`,
  );
}

function isKidSafeColumnError(err: { message?: string; details?: string } | null): boolean {
  if (!err) return false;
  return /\bkid_safe\b|\bkid_age_group\b/i.test(`${err.message ?? ""} ${err.details ?? ""}`);
}

async function queryKidSafeRows(searchClean?: string): Promise<{
  rows: Video[];
  schemaMissing: boolean;
  error: string | null;
}> {
  if (isMockSupabaseClient(supabase)) {
    return {
      rows: [],
      schemaMissing: false,
      error:
        "This preview isn't connected to Supabase yet. Open your published Coolerup app or set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.",
    };
  }

  let lastError: { message?: string; details?: string; code?: string } | null = null;

  for (const columns of KID_VIDEO_SELECT_TIERS) {
    let q = untypedDb.from("videos").select(columns).eq("kid_safe", true);

    if (searchClean) {
      q = q.ilike("caption", `%${searchClean}%`);
    }

    const { data, error } = await q
      .order("created_at", { ascending: false })
      .limit(searchClean ? 60 : 120);
    if (!error && Array.isArray(data)) {
      return {
        rows: data as unknown as Video[],
        schemaMissing: false,
        error: null,
      };
    }

    lastError = error as { message?: string; details?: string; code?: string } | null;
    if (isKidSafeColumnError(lastError)) {
      return {
        rows: [],
        schemaMissing: true,
        error: lastError?.message ?? "Kids columns not found",
      };
    }
    if (!isMissingColumnError(lastError)) {
      break;
    }
  }

  return {
    rows: [],
    schemaMissing: isKidSafeColumnError(lastError),
    error: lastError?.message ?? null,
  };
}

export type KidSafeFeedDetails = {
  videos: Video[];
  totalApprovedCount: number;
  schemaMissing: boolean;
  error: string | null;
};

export async function fetchKidSafeFeedDetails(
  controls: ParentControlsState = readParentControls(),
  bannedHandles?: Set<string>,
): Promise<KidSafeFeedDetails> {
  try {
    const res = await queryKidSafeRows();
    if (res.rows.length === 0) {
      return {
        videos: [],
        totalApprovedCount: 0,
        schemaMissing: res.schemaMissing,
        error: res.error,
      };
    }
    const eligibleBeforeParentPrefs = res.rows.filter((v) => {
      if (v.kid_safe !== true) return false;
      if (v.hidden) return false;
      if (bannedHandles && isBannedAuthor(bannedHandles, v.username)) return false;
      if (v.is_mature || v.is_paid) return false;
      if (isExternalVideoRow(v)) return false;
      return isKidsTextSafe(v.caption, v.username);
    });
    return {
      videos: filterAndShuffleKidSafeVideos(res.rows, controls, bannedHandles),
      totalApprovedCount: eligibleBeforeParentPrefs.length,
      schemaMissing: false,
      error: null,
    };
  } catch (err) {
    return {
      videos: [],
      totalApprovedCount: 0,
      schemaMissing: false,
      error: err instanceof Error ? err.message : "Could not load kid-safe videos",
    };
  }
}

export async function fetchKidSafeVideos(
  controls: ParentControlsState = readParentControls(),
  bannedHandles?: Set<string>,
): Promise<Video[]> {
  const details = await fetchKidSafeFeedDetails(controls, bannedHandles);
  return details.videos;
}

export async function searchKidSafeVideos(
  query: string,
  controls: ParentControlsState = readParentControls(),
  bannedHandles?: Set<string>,
): Promise<Video[]> {
  const clean = query.trim().replace(/[%_(),]/g, "");
  if (!clean) return [];
  // Block searching directly for unsafe words inside Kids Mode.
  if (!isKidsTextSafe(clean)) return [];

  try {
    // Searches ONLY kid_safe = true videos by caption — NEVER searches users or hashtags.
    const res = await queryKidSafeRows(clean);
    if (res.rows.length === 0) return [];
    return res.rows.filter((v) => isKidSafeVideo(v, controls, bannedHandles));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Admin Approval Helpers
// ---------------------------------------------------------------------------

const ADMIN_KID_SELECT_TIERS = [
  "id, username, caption, video_url, created_at, kid_safe, kid_age_group, is_mature, is_paid, is_tiktok, hidden",
  "id, username, caption, video_url, created_at, kid_safe, kid_age_group, is_mature, hidden",
  "id, username, caption, video_url, created_at, kid_safe, kid_age_group",
] as const;

export async function adminListVideosForKids(
  filter: "all" | "kid_safe" | "pending" = "all",
  search = "",
): Promise<{ ok: boolean; rows: KidsAdminVideoRow[]; error?: string }> {
  if (isMockSupabaseClient(supabase)) {
    return {
      ok: false,
      rows: [],
      error:
        "This preview isn't connected to Supabase yet. Open your published Coolerup app or set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.",
    };
  }
  try {
    const { data, error } = await supabase.rpc("admin_list_videos_for_kids", {
      _limit: 120,
      _filter: filter,
      _search: search.trim(),
    });
    if (!error && Array.isArray(data)) {
      return {
        ok: true,
        rows: data.map((r) => ({
          id: r.id,
          username: r.username,
          caption: r.caption,
          video_url: r.video_url,
          created_at: r.created_at,
          kid_safe: Boolean(r.kid_safe),
          kid_age_group:
            r.kid_age_group === "younger" ||
            r.kid_age_group === "older" ||
            r.kid_age_group === "tween"
              ? r.kid_age_group
              : "all",
          is_mature: Boolean(r.is_mature),
          is_paid: Boolean(r.is_paid),
          is_tiktok: Boolean(r.is_tiktok),
          hidden: Boolean(r.hidden),
        })),
      };
    }

    if (error && /admin access required/i.test(error.message ?? "")) {
      return { ok: false, rows: [], error: error.message };
    }

    // Fallback query if RPC is not deployed yet or failed on optional schema columns
    let lastFallbackErr: { message?: string; details?: string; code?: string } | null = null;
    for (const columns of ADMIN_KID_SELECT_TIERS) {
      let q = untypedDb
        .from("videos")
        .select(columns)
        .order("created_at", { ascending: false })
        .limit(120);
      if (filter === "kid_safe") q = q.eq("kid_safe", true);
      if (filter === "pending") q = q.or("kid_safe.eq.false,kid_safe.is.null");
      if (search.trim()) {
        const s = search.trim().replace(/[%_(),]/g, "");
        q = q.or(`caption.ilike.%${s}%,username.ilike.%${s}%`);
      }
      const fallback = await q;
      if (!fallback.error && Array.isArray(fallback.data)) {
        const rows = (fallback.data as Array<Partial<KidsAdminVideoRow>>)
          .filter((r) => !r.hidden)
          .map((r) => ({
            id: String(r.id ?? ""),
            username: String(r.username ?? ""),
            caption: String(r.caption ?? ""),
            video_url: String(r.video_url ?? ""),
            created_at: String(r.created_at ?? ""),
            kid_safe: r.kid_safe === true,
            kid_age_group:
              r.kid_age_group === "younger" ||
              r.kid_age_group === "older" ||
              r.kid_age_group === "tween"
                ? r.kid_age_group
                : ("all" as const),
            is_mature: Boolean(r.is_mature),
            is_paid: Boolean(r.is_paid),
            is_tiktok: Boolean(r.is_tiktok),
            hidden: Boolean(r.hidden),
          }));
        return { ok: true, rows };
      }
      lastFallbackErr = fallback.error as {
        message?: string;
        details?: string;
        code?: string;
      } | null;
      if (!isMissingColumnError(lastFallbackErr)) break;
    }

    return {
      ok: false,
      rows: [],
      error: lastFallbackErr?.message ?? error?.message ?? "Could not load videos",
    };
  } catch (err) {
    return {
      ok: false,
      rows: [],
      error: err instanceof Error ? err.message : "Could not load videos",
    };
  }
}

export async function adminSetVideoKidSafe(
  videoId: string,
  kidSafe: boolean,
  ageGroup: VideoKidAgeGroup = "all",
): Promise<{ ok: boolean; error?: string }> {
  if (isMockSupabaseClient(supabase)) {
    return {
      ok: false,
      error: "This preview isn't connected to Supabase yet.",
    };
  }
  try {
    const { data, error } = await supabase.rpc("admin_set_video_kid_safe", {
      _video_id: videoId,
      _kid_safe: kidSafe,
      _age_group: ageGroup,
    });
    if (!error) {
      const res = (data ?? {}) as { ok?: boolean; error?: string };
      return res.ok === false
        ? { ok: false, error: res.error || "Could not update video" }
        : { ok: true };
    }

    if (/admin access required/i.test(error.message ?? "")) {
      return { ok: false, error: error.message };
    }

    const fallback = await untypedDb
      .from("videos")
      .update({ kid_safe: kidSafe, kid_age_group: ageGroup })
      .eq("id", videoId)
      .select("id, kid_safe")
      .maybeSingle();
    if (fallback.error) {
      return { ok: false, error: fallback.error.message || error.message };
    }
    const savedRow = fallback.data as { id?: string; kid_safe?: boolean } | null;
    if (!savedRow) {
      return {
        ok: false,
        error:
          error.message || "Permission denied updating video. Run the Kids SQL update in Supabase.",
      };
    }
    if (kidSafe && savedRow.kid_safe !== true) {
      return {
        ok: false,
        error:
          "Blocked by Kids Mode safety rules (18+, paid, TikTok, link, or adult words in caption/handle).",
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not update video" };
  }
}

// ---------------------------------------------------------------------------
// React hook subscribing to Kids Mode & Parent Controls changes
// ---------------------------------------------------------------------------

export function useKidsModeState() {
  const [active, setActive] = useState<boolean>(() => isKidsModeActive());
  const [controls, setControls] = useState<ParentControlsState>(() => readParentControls());
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() => readKidsElapsedSeconds());
  const [watchHistory, setWatchHistory] = useState<KidWatchHistoryEntry[]>(() =>
    readKidWatchHistory(),
  );

  const reload = useCallback(() => {
    setActive(isKidsModeActive());
    const nextControls = readParentControls();
    setControls((prev) =>
      JSON.stringify(prev) === JSON.stringify(nextControls) ? prev : nextControls,
    );
    setElapsedSeconds(readKidsElapsedSeconds());
    const nextHistory = readKidWatchHistory();
    setWatchHistory((prev) =>
      JSON.stringify(prev) === JSON.stringify(nextHistory) ? prev : nextHistory,
    );
  }, []);

  useEffect(() => {
    reload();
    const onStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === KIDS_ACTIVE_KEY ||
        e.key === PARENT_CONTROLS_KEY ||
        e.key === KIDS_HISTORY_KEY ||
        e.key === KIDS_ELAPSED_KEY
      ) {
        reload();
      }
    };
    window.addEventListener(KIDS_STATE_EVENT, reload);
    window.addEventListener("storage", onStorage);
    const refresh = () => {
      void serverUserId().then((uid) => {
        if (uid) void hydrateParentControls(uid);
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(KIDS_STATE_EVENT, reload);
      window.removeEventListener("storage", onStorage);
    };
  }, [reload]);

  const timeLimitExpired = isKidsTimeLimitExpired(controls, elapsedSeconds);
  const timeLimitRemainingSeconds =
    controls.timeLimitMinutes === null
      ? null
      : Math.max(0, controls.timeLimitMinutes * 60 - elapsedSeconds);

  return {
    active,
    controls,
    hasPin: Boolean(controls.pinHash),
    elapsedSeconds,
    timeLimitRemainingSeconds,
    timeLimitExpired,
    watchHistory,
    reload,
  };
}
