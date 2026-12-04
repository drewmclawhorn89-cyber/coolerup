import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  GraduationCap,
  Heart,
  IdCard,
  Lock,
  MapPin,
  MessageCircle,
  PauseCircle,
  RotateCcw,
  Ruler,
  Search,
  Send,
  ShieldBan,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { ProfileBannerBackdrop } from "@/components/ProfileCover";
import { useDatingAgeGate } from "@/lib/matureVideos";
import { submitReportEmail } from "@/lib/reports.functions";
import { searchUsers, suggestedUsers, type SearchUser } from "@/lib/search";
import { supabase } from "@/integrations/supabase/client";

const AgeVerificationDialog = lazy(() =>
  import("@/components/AgeVerificationDialog").then((m) => ({
    default: m.AgeVerificationDialog,
  })),
);
import {
  blockInDating,
  DATING_GENDERS,
  DATING_INTEREST_SUGGESTIONS,
  DATING_LOOKING_FOR_OPTIONS,
  DATING_PROMPT_QUESTIONS,
  deleteDatingMessage,
  fetchDatingDiscovery,
  fetchDatingMatches,
  fetchDatingMessages,
  fetchFindPeopleDirectory,
  fetchLikesYou,
  fetchMyDatingProfile,
  fetchMySecretCrushes,
  isDatingSchemaMissing,
  MAX_DATING_PHOTOS,
  MAX_SECRET_CRUSHES,
  recordDatingSwipe,
  removeSecretCrush,
  resetDatingPasses,
  sendDatingMessage,
  undoLastPass,
  unmatchDatingMatch,
  uploadDatingPhoto,
  upsertMyDatingProfile,
  validateDatingProfileInput,
  type DatingDirectoryPerson,
  type DatingInterestedIn,
  type DatingLikeYouItem,
  type DatingMatchItem,
  type DatingMessage,
  type DatingProfile,
  type DatingPromptAnswer,
} from "@/lib/dating";

export type DatingSubTab = "foryou" | "people" | "liked_you" | "matches" | "crush" | "profile";

export function DatingPanel() {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const datingGate = useDatingAgeGate();
  const [ageDialogOpen, setAgeDialogOpen] = useState(false);

  const [subTab, setSubTab] = useState<DatingSubTab>("foryou");
  const [loading, setLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [myProfile, setMyProfile] = useState<DatingProfile | null>(null);

  // Preference filters (broad 18-99 default so everyone can see each other)
  const [minAgePref, setMinAgePref] = useState(18);
  const [maxAgePref, setMaxAgePref] = useState(99);

  // Discovery stack
  const [candidates, setCandidates] = useState<DatingProfile[]>([]);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [lastPassed, setLastPassed] = useState<DatingProfile | null>(null);
  const [noteTarget, setNoteTarget] = useState<string | null>(null);
  const [likeNote, setLikeNote] = useState("");
  const [swipeBusy, setSwipeBusy] = useState(false);

  // Find People directory (all active Dating members + all Coolerup profiles)
  const [peopleList, setPeopleList] = useState<DatingDirectoryPerson[]>([]);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [peopleDatingOnly, setPeopleDatingOnly] = useState(false);

  // Match celebration modal
  const [matchedModal, setMatchedModal] = useState<{
    peer: DatingProfile;
    matchId: string | null;
  } | null>(null);

  // Liked You
  const [likesYou, setLikesYou] = useState<DatingLikeYouItem[]>([]);

  // Matches & Chat
  const [matches, setMatches] = useState<DatingMatchItem[]>([]);
  const [activeMatch, setActiveMatch] = useState<DatingMatchItem | null>(null);
  const [chatMsgs, setChatMsgs] = useState<DatingMessage[]>([]);
  const [chatText, setChatText] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Secret Crush
  const [crushes, setCrushes] = useState<
    Array<{ id: string; handle: string; display_name: string | null; avatar_url: string | null }>
  >([]);
  const [crushQuery, setCrushQuery] = useState("");
  const [crushResults, setCrushResults] = useState<SearchUser[]>([]);

  // Profile editor state
  const [draftName, setDraftName] = useState(auth.name || auth.handle || "");
  const [draftAge, setDraftAge] = useState("24");
  const [draftGender, setDraftGender] = useState<string>("Prefer not to say");
  const [draftInterestedIn, setDraftInterestedIn] = useState<DatingInterestedIn>("Everyone");
  const [draftCity, setDraftCity] = useState("");
  const [draftLookingFor, setDraftLookingFor] = useState<string>("Long-term partner");
  const [draftBio, setDraftBio] = useState("");
  const [draftJob, setDraftJob] = useState("");
  const [draftSchool, setDraftSchool] = useState("");
  const [draftHeight, setDraftHeight] = useState("");
  const [draftInterests, setDraftInterests] = useState<string[]>([]);
  const [draftPrompts, setDraftPrompts] = useState<DatingPromptAnswer[]>([]);
  const [draftPhotos, setDraftPhotos] = useState<string[]>([]);
  const [draftPaused, setDraftPaused] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const hydrateDraft = useCallback(
    (p: DatingProfile | null) => {
      if (!p) {
        setDraftName(auth.name || auth.handle || "");
        setDraftAge("24");
        setDraftGender("Prefer not to say");
        setDraftInterestedIn("Everyone");
        setDraftCity("");
        setDraftLookingFor("Long-term partner");
        setDraftBio("");
        setDraftJob("");
        setDraftSchool("");
        setDraftHeight("");
        setDraftInterests([]);
        setDraftPrompts([]);
        setDraftPhotos(auth.avatar ? [auth.avatar] : []);
        setDraftPaused(false);
        return;
      }
      setDraftName(p.display_name);
      setDraftAge(String(p.age));
      setDraftGender(p.gender);
      setDraftInterestedIn(p.interested_in);
      setDraftCity(p.city);
      setDraftLookingFor(p.looking_for || "Long-term partner");
      setDraftBio(p.bio);
      setDraftJob(p.job_title);
      setDraftSchool(p.school);
      setDraftHeight(p.height);
      setDraftInterests(p.interests);
      setDraftPrompts(p.prompts);
      setDraftPhotos(p.photos);
      setDraftPaused(p.paused);
    },
    [auth.avatar, auth.handle, auth.name],
  );

  const refreshAll = useCallback(async () => {
    if (!userId) {
      setMyProfile(null);
      setCandidates([]);
      setPeopleList([]);
      setLikesYou([]);
      setMatches([]);
      setCrushes([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [profile, directory] = await Promise.all([
        fetchMyDatingProfile(userId),
        fetchFindPeopleDirectory(userId, peopleQuery),
      ]);
      setSchemaMissing(isDatingSchemaMissing());
      setMyProfile(profile);
      setPeopleList(directory);
      hydrateDraft(profile);

      const [disc, incoming, matchList, crushList] = await Promise.all([
        fetchDatingDiscovery(userId, {
          interestedIn: profile?.interested_in ?? "Everyone",
          minAge: minAgePref,
          maxAge: maxAgePref,
          includeAllFallback: true,
        }),
        fetchLikesYou(userId),
        fetchDatingMatches(userId),
        fetchMySecretCrushes(userId),
      ]);
      setCandidates(disc);
      setPhotoIdx(0);
      setLikesYou(incoming);
      setMatches(matchList);
      setCrushes(crushList);
    } finally {
      setLoading(false);
    }
  }, [hydrateDraft, maxAgePref, minAgePref, peopleQuery, userId]);

  useEffect(() => {
    if (!datingGate.allowed) {
      setLoading(false);
      return;
    }
    void refreshAll();
  }, [datingGate.allowed, refreshAll]);

  // Live filter Find People directory when typing in search box
  useEffect(() => {
    if (!datingGate.allowed || !userId || subTab !== "people") return;
    let alive = true;
    void fetchFindPeopleDirectory(userId, peopleQuery).then((rows) => {
      if (alive) setPeopleList(rows);
    });
    return () => {
      alive = false;
    };
  }, [datingGate.allowed, peopleQuery, subTab, userId]);

  // Search or preload Coolerup people for Secret Crush picker
  useEffect(() => {
    if (!datingGate.allowed || subTab !== "crush") return;
    const q = crushQuery.trim();
    let alive = true;
    const job = q ? searchUsers(q, 15, 0) : suggestedUsers(15);
    void job.then((rows) => {
      if (!alive) return;
      const existing = new Set(crushes.map((c) => c.id));
      setCrushResults(rows.filter((u) => u.id !== userId && !existing.has(u.id)));
    });
    return () => {
      alive = false;
    };
  }, [crushQuery, crushes, datingGate.allowed, subTab, userId]);

  // Load & subscribe to real-time messages inside the open Dating match chat
  useEffect(() => {
    if (!activeMatch) {
      setChatMsgs([]);
      return;
    }
    let alive = true;
    const load = async () => {
      const msgs = await fetchDatingMessages(activeMatch.match_id);
      if (alive) setChatMsgs(msgs);
    };
    void load();
    const ch =
      typeof supabase.channel === "function"
        ? supabase
            .channel(`dating-chat:${activeMatch.match_id}`)
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "dating_messages",
                filter: `match_id=eq.${activeMatch.match_id}`,
              },
              () => {
                void load();
              },
            )
            .subscribe()
        : null;
    return () => {
      alive = false;
      if (ch) void supabase.removeChannel(ch);
    };
  }, [activeMatch]);

  useEffect(() => {
    if (activeMatch) chatEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [activeMatch, chatMsgs.length]);

  const currentCandidate = candidates[0] ?? null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || !auth.handle) return;
    const ageNum = Number(draftAge);
    const check = validateDatingProfileInput({ display_name: draftName, age: ageNum });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    setSavingProfile(true);
    try {
      const res = await upsertMyDatingProfile({
        user_id: userId,
        handle: auth.handle,
        display_name: draftName,
        age: ageNum,
        gender: draftGender,
        interested_in: draftInterestedIn,
        city: draftCity,
        bio: draftBio,
        looking_for: draftLookingFor,
        height: draftHeight,
        job_title: draftJob,
        school: draftSchool,
        interests: draftInterests,
        prompts: draftPrompts,
        photos: draftPhotos,
        paused: draftPaused,
      });
      if (!res.ok || !res.profile) {
        if (res.schemaMissing) setSchemaMissing(true);
        toast.error(res.error || "Could not save dating profile.");
        return;
      }
      setSchemaMissing(false);
      setMyProfile(res.profile);
      toast.success("Dating profile saved");
      await refreshAll();
      setSubTab("foryou");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !userId) return;
    if (draftPhotos.length >= MAX_DATING_PHOTOS) {
      toast.error(`You can add up to ${MAX_DATING_PHOTOS} photos.`);
      return;
    }
    setUploadingPhoto(true);
    try {
      const url = await uploadDatingPhoto(userId, file);
      setDraftPhotos((prev) => [...prev, url]);
      toast.success("Photo added");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not upload photo");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSwipe = async (
    target: DatingProfile,
    action: "like" | "pass",
    note?: string | null,
  ) => {
    if (swipeBusy) return;
    setSwipeBusy(true);
    try {
      const res = await recordDatingSwipe(target.user_id, action, note);
      if (!res.ok) {
        toast.error(res.error || "Action failed");
        return;
      }
      if (action === "pass") setLastPassed(target);
      else setLastPassed(null);

      setCandidates((prev) => prev.filter((c) => c.user_id !== target.user_id));
      setPhotoIdx(0);
      setNoteTarget(null);
      setLikeNote("");

      if (res.matched) {
        setMatchedModal({ peer: target, matchId: res.matchId });
        if (userId) {
          const updatedMatches = await fetchDatingMatches(userId);
          setMatches(updatedMatches);
        }
      } else if (action === "like") {
        toast.success(
          note?.trim()
            ? `Sent like with note to ${target.display_name}`
            : `Liked ${target.display_name}`,
        );
      }
    } finally {
      setSwipeBusy(false);
    }
  };

  const handleUndoPass = async () => {
    if (!userId || !lastPassed || swipeBusy) return;
    setSwipeBusy(true);
    try {
      await undoLastPass(userId, lastPassed.user_id);
      setCandidates((prev) => [lastPassed, ...prev]);
      setPhotoIdx(0);
      setLastPassed(null);
      toast.success("Brought back previous profile");
    } finally {
      setSwipeBusy(false);
    }
  };

  const handleRespondLikeYou = async (item: DatingLikeYouItem, accept: boolean) => {
    if (swipeBusy) return;
    setSwipeBusy(true);
    try {
      const res = await recordDatingSwipe(item.profile.user_id, accept ? "like" : "pass", null);
      if (!res.ok) {
        toast.error(res.error || "Could not respond");
        return;
      }
      setLikesYou((prev) => prev.filter((x) => x.profile.user_id !== item.profile.user_id));
      if (accept && res.matched) {
        setMatchedModal({ peer: item.profile, matchId: res.matchId });
        if (userId) setMatches(await fetchDatingMatches(userId));
      }
    } finally {
      setSwipeBusy(false);
    }
  };

  const handleAddSecretCrush = async (u: SearchUser) => {
    if (!userId) return;
    if (crushes.length >= MAX_SECRET_CRUSHES) {
      toast.error(`You can add up to ${MAX_SECRET_CRUSHES} Secret Crushes.`);
      return;
    }
    const res = await recordDatingSwipe(u.id, "secret_crush");
    if (!res.ok) {
      toast.error(res.error || "Could not add crush");
      return;
    }
    setCrushes((prev) => [
      ...prev,
      {
        id: u.id,
        handle: u.handle,
        display_name: u.display_name,
        avatar_url: u.avatar_url,
      },
    ]);
    setCrushQuery("");
    if (res.matched) {
      const refreshed = await fetchDatingMatches(userId);
      setMatches(refreshed);
      const found = refreshed.find((m) => m.peer.user_id === u.id);
      if (found) setMatchedModal({ peer: found.peer, matchId: found.match_id });
      else toast.success(`It's a mutual Secret Crush with @${u.handle}!`);
    } else {
      toast.success(`Added @${u.handle} to Secret Crush`);
    }
  };

  const handleRemoveCrush = async (targetId: string) => {
    if (!userId) return;
    await removeSecretCrush(userId, targetId);
    setCrushes((prev) => prev.filter((c) => c.id !== targetId));
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMatch || !userId || !chatText.trim() || chatSending) return;
    setChatSending(true);
    try {
      const res = await sendDatingMessage(activeMatch.match_id, userId, chatText);
      if (res.ok && res.message) {
        setChatMsgs((prev) => [...prev, res.message!]);
        setChatText("");
      } else if (res.error) {
        toast.error(res.error);
      }
    } finally {
      setChatSending(false);
    }
  };

  const handleDeleteChatMessage = async (msg: DatingMessage) => {
    if (!userId || msg.sender_id !== userId) return;
    setChatMsgs((prev) => prev.filter((row) => row.id !== msg.id));
    const res = await deleteDatingMessage(msg.id, userId);
    if (!res.ok) {
      setChatMsgs((prev) => (prev.some((row) => row.id === msg.id) ? prev : [...prev, msg]));
      toast.error(res.error || "Couldn't delete message.");
      return;
    }
    toast.success("Message deleted");
  };

  const handleBlockAndSkip = async (target: DatingProfile) => {
    if (!userId) return;
    await blockInDating(userId, target.user_id);
    setCandidates((prev) => prev.filter((c) => c.user_id !== target.user_id));
    setMatches((prev) => prev.filter((m) => m.peer.user_id !== target.user_id));
    setLikesYou((prev) => prev.filter((l) => l.profile.user_id !== target.user_id));
    if (activeMatch?.peer.user_id === target.user_id) setActiveMatch(null);
    toast.success(`Blocked ${target.display_name} from Dating`);
  };

  const handleReportProfile = async (target: DatingProfile) => {
    await submitReportEmail({
      data: {
        reportedUsername: target.handle,
        targetType: "profile",
        reason: "Dating profile safety report",
        targetUrl: `/u/${target.handle}`,
        targetText: target.bio || null,
        thumbnailUrl: target.photos[0] ?? null,
        skipInsertIfMissing: false,
      },
    }).catch(() => {});
    toast.success("Reported for review");
  };

  const candidatePhotos = useMemo(() => {
    if (!currentCandidate) return [];
    return currentCandidate.photos;
  }, [currentCandidate]);

  const navigateToProfile = (handle: string) => {
    const clean = handle.replace(/^@+/, "");
    const target = `/u/${encodeURIComponent(clean)}`;
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };

  const handleLikeDirectoryPerson = async (person: DatingDirectoryPerson) => {
    if (swipeBusy) return;
    setSwipeBusy(true);
    try {
      const res = await recordDatingSwipe(person.user_id, "like");
      if (!res.ok) {
        toast.error(res.error || "Could not send like");
        return;
      }
      const fallbackPeer: DatingProfile = person.datingProfile ?? {
        user_id: person.user_id,
        handle: person.handle,
        display_name: person.display_name,
        age: 18,
        gender: "Prefer not to say",
        interested_in: "Everyone",
        city: "",
        bio: "",
        looking_for: "Chatting",
        height: "",
        job_title: "",
        school: "",
        interests: [],
        prompts: [],
        photos: person.avatar_url ? [person.avatar_url] : [],
        paused: false,
      };
      if (res.matched) {
        setMatchedModal({ peer: fallbackPeer, matchId: res.matchId });
        if (userId) setMatches(await fetchDatingMatches(userId));
      } else {
        toast.success(`Liked ${person.display_name}`);
      }
    } finally {
      setSwipeBusy(false);
    }
  };

  const subTabs: Array<{ id: DatingSubTab; label: string; badge?: number | undefined }> = [
    { id: "foryou", label: "For You" },
    { id: "people", label: "Find People", badge: peopleList.length || undefined },
    { id: "liked_you", label: "Liked You", badge: likesYou.length },
    { id: "matches", label: "Matches", badge: matches.length },
    { id: "crush", label: "Secret Crush" },
    { id: "profile", label: "Profile" },
  ];

  // Signed-out onboarding screen
  if (!auth.user) {
    return (
      <div
        data-testid="dating-panel"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 text-white"
      >
        <div className="mx-auto flex w-full max-w-md flex-col items-center rounded-3xl border border-white/10 bg-zinc-900/90 p-7 text-center shadow-2xl">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FE2C55] text-white shadow-lg">
            <Heart className="h-8 w-8 fill-current" />
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-white">Coolerup Dating</h2>
          <p className="mt-2 text-sm text-white/75">
            Find real connections inside Coolerup. Create a separate Dating profile, send Likes on
            photos or prompts, and explore Secret Crush — 18+ ID verified only.
          </p>
          <button
            type="button"
            onClick={auth.signIn}
            className="mt-6 w-full rounded-full bg-white py-3 text-sm font-bold text-black"
          >
            Sign in to Start Dating
          </button>
        </div>
      </div>
    );
  }

  // Fail closed while checking real ID verification status
  if (datingGate.loading) {
    return (
      <div
        data-testid="dating-panel"
        className="flex min-h-0 flex-1 flex-col items-center justify-center bg-background px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] text-white/70"
      >
        <Heart className="h-8 w-8 animate-pulse text-[#FE2C55]" />
        <p className="mt-3 text-sm">Checking ID verification…</p>
      </div>
    );
  }

  // Same ID verification gate as 18+ videos: requires BOTH an 18+ birthday AND
  // a moderator-approved government ID (`age_verifications.status = 'approved'`).
  if (!datingGate.allowed) {
    return (
      <div
        data-testid="dating-panel"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 text-white"
      >
        <div
          data-testid="dating-id-gate"
          className="mx-auto flex w-full max-w-md flex-col items-center rounded-3xl border border-white/10 bg-zinc-900/90 p-7 text-center shadow-2xl"
        >
          <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-[#FE2C55] text-white shadow-lg">
            <IdCard className="h-8 w-8" />
            <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-zinc-900 bg-black text-white">
              <Lock className="h-3 w-3" />
            </span>
          </div>
          <h2 className="mt-4 font-display text-2xl font-bold text-white">18+ ID Verification</h2>
          <p className="mt-2 text-sm font-semibold text-white">{datingGate.blockedMessage}</p>
          <p className="mt-2 text-xs text-white/65">
            Just like 18+ videos, Coolerup Dating requires an 18+ date of birth and a
            moderator-approved government ID with a selfie.
          </p>

          {datingGate.needsVerification && (
            <button
              type="button"
              onClick={() => setAgeDialogOpen(true)}
              className="mt-6 w-full rounded-full bg-[#FE2C55] py-3 text-sm font-bold text-white shadow-lg"
            >
              Verify my ID
            </button>
          )}

          {datingGate.pending && (
            <div className="mt-6 flex w-full flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setAgeDialogOpen(true)}
                className="w-full rounded-full bg-[#FE2C55] py-3 text-sm font-bold text-white"
              >
                View review status
              </button>
              <button
                type="button"
                onClick={() => void datingGate.refreshVerification()}
                className="w-full rounded-full bg-white/10 py-2.5 text-sm font-bold text-white"
              >
                Refresh status
              </button>
            </div>
          )}

          {datingGate.needsBirthday && (
            <a
              href="/settings"
              onClick={(e) => {
                e.preventDefault();
                window.history.pushState({}, "", "/settings");
                window.dispatchEvent(new PopStateEvent("popstate"));
              }}
              className="mt-6 inline-flex w-full items-center justify-center rounded-full bg-white py-3 text-sm font-bold text-black"
            >
              Open Settings
            </a>
          )}
        </div>

        {ageDialogOpen && (
          <Suspense fallback={null}>
            <AgeVerificationDialog
              context="dating"
              open={ageDialogOpen}
              onOpenChange={(next) => {
                setAgeDialogOpen(next);
                if (!next) void datingGate.refreshVerification();
              }}
              onSubmitted={() => {
                setAgeDialogOpen(false);
                void datingGate.refreshVerification();
              }}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="dating-panel"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-white"
    >
      {/* Facebook Dating style sub-header & horizontal pill-free tabs */}
      <div className="shrink-0 border-b border-white/10 bg-background px-4 pt-3 pb-2">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FE2C55] text-white">
              <Heart className="h-4 w-4 fill-current" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold leading-none text-white">Dating</h2>
              {myProfile?.paused && (
                <span className="text-[11px] font-semibold text-amber-300">Paused</span>
              )}
            </div>
          </div>
          {myProfile && (
            <button
              type="button"
              onClick={() => setSubTab("profile")}
              className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <span>{myProfile.interested_in}</span>
              <span className="text-white/50">·</span>
              <span>
                {minAgePref}-{maxAgePref}
              </span>
            </button>
          )}
        </div>

        <div className="no-scrollbar mx-auto mt-3 flex max-w-2xl items-center gap-4 overflow-x-auto">
          {subTabs.map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id);
                  if (t.id !== "matches") setActiveMatch(null);
                }}
                className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pb-2 text-sm font-bold ${
                  active ? "border-[#FE2C55] text-white" : "border-transparent text-white/60"
                }`}
              >
                <span>{t.label}</span>
                {typeof t.badge === "number" && t.badge > 0 && (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FE2C55] px-1.5 text-[11px] font-bold text-white">
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Scrollable Surface */}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-4">
        <div className="mx-auto w-full max-w-xl">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 text-white/60">
              <Heart className="h-8 w-8 animate-pulse text-[#FE2C55]" />
              <p className="mt-3 text-sm">Loading Coolerup Dating…</p>
            </div>
          ) : schemaMissing ? (
            <div
              data-testid="dating-schema-missing"
              className="rounded-3xl border border-white/15 bg-zinc-900/90 p-6 text-center"
            >
              <Heart className="mx-auto h-10 w-10 text-[#FE2C55]" />
              <h3 className="mt-3 font-display text-xl font-bold text-white">
                Finish Dating Database Setup
              </h3>
              <p className="mt-2 text-sm text-white/75">
                The{" "}
                <code className="rounded bg-white/10 px-1.5 py-0.5">public.dating_profiles</code>{" "}
                table hasn&apos;t been added to your Supabase database yet. Run{" "}
                <code className="rounded bg-white/10 px-1.5 py-0.5">
                  supabase/migrations/20261303000000_dating.sql
                </code>{" "}
                in your Supabase SQL Editor, then tap Retry.
              </p>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="mt-5 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black"
              >
                Retry Connection
              </button>
            </div>
          ) : subTab === "people" ? (
            /* FIND PEOPLE DIRECTORY (shows everyone's profiles on Dating + Coolerup) */
            <div className="space-y-4" data-testid="dating-find-people">
              <div className="space-y-3 rounded-3xl border border-white/10 bg-zinc-900/90 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-bold text-white">Find People</h3>
                    <p className="text-xs text-white/65">
                      Browse everyone&apos;s Dating and Coolerup profiles.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPeopleDatingOnly((v) => !v)}
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      peopleDatingOnly ? "bg-[#FE2C55] text-white" : "bg-white/10 text-white"
                    }`}
                  >
                    {peopleDatingOnly ? "Dating Only" : "Everyone"}
                  </button>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
                  <input
                    value={peopleQuery}
                    onChange={(e) => setPeopleQuery(e.target.value)}
                    placeholder="Search by name, @username, or city…"
                    className="h-10 w-full rounded-full border border-white/15 bg-black/50 pl-9 pr-4 text-sm text-white outline-none"
                  />
                </div>
              </div>

              {(() => {
                const visiblePeople = peopleDatingOnly
                  ? peopleList.filter((p) => Boolean(p.datingProfile))
                  : peopleList;
                if (visiblePeople.length === 0) {
                  return (
                    <div className="rounded-3xl border border-white/10 bg-zinc-900/80 p-8 text-center">
                      <Users className="mx-auto h-9 w-9 text-[#FE2C55]" />
                      <h3 className="mt-3 font-display text-lg font-bold text-white">
                        No profiles matched
                      </h3>
                      <p className="mt-1 text-xs text-white/65">
                        Try clearing your search or switching back to Everyone.
                      </p>
                    </div>
                  );
                }
                return (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {visiblePeople.map((person) => {
                      const dp = person.datingProfile;
                      return (
                        <div
                          key={person.user_id}
                          data-testid={`find-person-card-${person.handle}`}
                          className="overflow-hidden rounded-3xl border border-white/10 bg-zinc-900 shadow-lg"
                        >
                          <div className="h-24 w-full overflow-hidden">
                            <ProfileBannerBackdrop
                              coverUrl={person.cover_url || dp?.photos[0] || null}
                              coverHidden={person.cover_hidden}
                              displayName={person.display_name}
                              compact
                            />
                          </div>
                          <div className="px-4 pb-4">
                            <div className="flex items-end gap-3">
                              <a
                                href={`/u/${encodeURIComponent(person.handle)}`}
                                onClick={(e) => {
                                  e.preventDefault();
                                  navigateToProfile(person.handle);
                                }}
                                className="-mt-8 flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-zinc-800 font-display text-xl uppercase text-white shadow-md"
                              >
                                {person.avatar_url ? (
                                  <img
                                    src={person.avatar_url}
                                    alt={person.display_name}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  person.display_name[0] || person.handle[0] || "?"
                                )}
                              </a>
                              <div className="min-w-0 flex-1 pt-1">
                                <p className="truncate font-display text-base font-bold text-white">
                                  {dp ? `${dp.display_name}, ${dp.age}` : person.display_name}
                                </p>
                                <p className="truncate text-xs text-white/60">@{person.handle}</p>
                              </div>
                            </div>

                            {dp ? (
                              <div className="mt-2.5 space-y-1">
                                <p className="text-xs font-semibold text-rose-300">
                                  {dp.looking_for}
                                  {dp.city ? ` · ${dp.city}` : ""}
                                </p>
                                {dp.bio && (
                                  <p className="line-clamp-2 text-xs text-white/80">{dp.bio}</p>
                                )}
                              </div>
                            ) : (
                              <p className="mt-2.5 text-xs text-white/55">Coolerup Member</p>
                            )}

                            <div className="mt-3 flex items-center gap-2">
                              {dp && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCandidates((prev) => [
                                      dp,
                                      ...prev.filter((c) => c.user_id !== dp.user_id),
                                    ]);
                                    setPhotoIdx(0);
                                    setSubTab("foryou");
                                  }}
                                  className="flex-1 rounded-full bg-white py-2 text-xs font-bold text-black"
                                >
                                  Open Card
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={swipeBusy}
                                onClick={() => void handleLikeDirectoryPerson(person)}
                                className="flex flex-1 items-center justify-center gap-1 rounded-full bg-[#FE2C55] py-2 text-xs font-bold text-white"
                              >
                                <Heart className="h-3.5 w-3.5 fill-current" /> Like
                              </button>
                              <a
                                href={`/u/${encodeURIComponent(person.handle)}`}
                                onClick={(e) => {
                                  e.preventDefault();
                                  navigateToProfile(person.handle);
                                }}
                                className="rounded-full bg-white/10 px-3 py-2 text-xs font-bold text-white"
                              >
                                Profile
                              </a>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          ) : subTab === "crush" ? (
            /* SECRET CRUSH (accessible anytime without forcing Dating card setup first) */
            <div className="space-y-4" data-testid="dating-secret-crush">
              <div className="rounded-3xl border border-white/10 bg-zinc-900/90 p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-purple-600 text-white">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="font-display text-lg font-bold text-white">Secret Crush</h3>
                    <p className="text-xs text-white/65">
                      Add up to {MAX_SECRET_CRUSHES} Coolerup friends privately. They only find out
                      if they add you too!
                    </p>
                  </div>
                </div>

                <div className="relative mt-4">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
                  <input
                    value={crushQuery}
                    onChange={(e) => setCrushQuery(e.target.value)}
                    placeholder="Search Coolerup @username to add…"
                    className="h-10 w-full rounded-full border border-white/15 bg-black/50 pl-9 pr-4 text-sm text-white outline-none"
                  />
                </div>

                {crushResults.length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {crushResults.map((u) => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-black/50 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-white">@{u.handle}</p>
                          {u.display_name && (
                            <p className="truncate text-xs text-white/60">{u.display_name}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleAddSecretCrush(u)}
                          className="flex items-center gap-1 rounded-full bg-[#FE2C55] px-3 py-1.5 text-xs font-bold text-white"
                        >
                          <UserPlus className="h-3.5 w-3.5" /> Add
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-5">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-white/60">
                    Your Secret Crushes ({crushes.length}/{MAX_SECRET_CRUSHES})
                  </p>
                  {crushes.length === 0 ? (
                    <p className="rounded-xl bg-black/40 p-4 text-center text-xs text-white/55">
                      No Secret Crushes added yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {crushes.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-3 rounded-xl bg-black/50 px-3 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-800 text-xs font-bold uppercase text-white">
                              {c.avatar_url ? (
                                <img
                                  src={c.avatar_url}
                                  alt=""
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                c.handle[0]
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-white">@{c.handle}</p>
                              {c.display_name && (
                                <p className="truncate text-xs text-white/60">{c.display_name}</p>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveCrush(c.id)}
                            aria-label={`Remove @${c.handle} from Secret Crush`}
                            className="rounded-full bg-white/10 p-2 text-white/75"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : !myProfile || subTab === "profile" ? (
            /* PROFILE SETUP / EDIT (Facebook Dating Separate Profile) */
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              data-testid="dating-profile-form"
              className="space-y-5 rounded-3xl border border-white/10 bg-zinc-900/80 p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    {myProfile ? "Edit Dating Profile" : "Set Up Your Dating Profile"}
                  </h3>
                  <p className="mt-1 text-xs text-white/65">
                    Separate from your main Coolerup videos profile. Must be 18+.
                  </p>
                </div>
                {myProfile && (
                  <button
                    type="button"
                    onClick={() => setDraftPaused((v) => !v)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${
                      draftPaused ? "bg-amber-400 text-black" : "bg-white/10 text-white"
                    }`}
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    {draftPaused ? "Paused" : "Active"}
                  </button>
                )}
              </div>

              {/* Photos Grid (up to 6) */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-white/70">
                    Dating Photos ({draftPhotos.length}/{MAX_DATING_PHOTOS})
                  </span>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleUploadPhoto(e)}
                    className="hidden"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {draftPhotos.map((url, i) => (
                    <div
                      key={`${url}-${i}`}
                      className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-white/15 bg-zinc-800"
                    >
                      <img src={url} alt="" className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setDraftPhotos((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label="Remove photo"
                        className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {draftPhotos.length < MAX_DATING_PHOTOS && (
                    <button
                      type="button"
                      disabled={uploadingPhoto}
                      onClick={() => photoInputRef.current?.click()}
                      className="flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-white/25 bg-white/5 text-xs font-semibold text-white/75"
                    >
                      <Camera className="h-5 w-5" />
                      <span>{uploadingPhoto ? "Uploading…" : "Add photo"}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Basic Info */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">
                    First Name
                  </label>
                  <input
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="First name"
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/50 px-3 text-sm text-white outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">
                    Age (18+)
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={120}
                    value={draftAge}
                    onChange={(e) => setDraftAge(e.target.value)}
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/50 px-3 text-sm text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">I am</label>
                  <select
                    value={draftGender}
                    onChange={(e) => setDraftGender(e.target.value)}
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/70 px-3 text-sm text-white outline-none"
                  >
                    {DATING_GENDERS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">
                    Interested in
                  </label>
                  <select
                    value={draftInterestedIn}
                    onChange={(e) => setDraftInterestedIn(e.target.value as DatingInterestedIn)}
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/70 px-3 text-sm text-white outline-none"
                  >
                    <option value="Everyone">Everyone</option>
                    <option value="Women">Women</option>
                    <option value="Men">Men</option>
                  </select>
                </div>
              </div>

              {/* Discovery Age Range */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">
                    Min Age Filter
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={99}
                    value={minAgePref}
                    onChange={(e) => setMinAgePref(Math.max(18, Number(e.target.value) || 18))}
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/50 px-3 text-sm text-white outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">
                    Max Age Filter
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={99}
                    value={maxAgePref}
                    onChange={(e) =>
                      setMaxAgePref(Math.max(minAgePref, Number(e.target.value) || 99))
                    }
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/50 px-3 text-sm text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">City</label>
                  <input
                    value={draftCity}
                    onChange={(e) => setDraftCity(e.target.value)}
                    placeholder="City or town"
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/50 px-3 text-sm text-white outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-white/70">
                    Looking For
                  </label>
                  <select
                    value={draftLookingFor}
                    onChange={(e) => setDraftLookingFor(e.target.value)}
                    className="h-10 w-full rounded-xl border border-white/15 bg-black/70 px-3 text-sm text-white outline-none"
                  >
                    {DATING_LOOKING_FOR_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-white/70">About Me</label>
                <textarea
                  rows={3}
                  value={draftBio}
                  onChange={(e) => setDraftBio(e.target.value)}
                  placeholder="Share what makes you smile, hobbies, or what you're looking for..."
                  className="w-full rounded-xl border border-white/15 bg-black/50 p-3 text-sm text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <input
                  value={draftJob}
                  onChange={(e) => setDraftJob(e.target.value)}
                  placeholder="Job title"
                  className="h-10 rounded-xl border border-white/15 bg-black/50 px-3 text-xs text-white outline-none"
                />
                <input
                  value={draftSchool}
                  onChange={(e) => setDraftSchool(e.target.value)}
                  placeholder="School"
                  className="h-10 rounded-xl border border-white/15 bg-black/50 px-3 text-xs text-white outline-none"
                />
                <input
                  value={draftHeight}
                  onChange={(e) => setDraftHeight(e.target.value)}
                  placeholder="Height (e.g. 5'10)"
                  className="h-10 rounded-xl border border-white/15 bg-black/50 px-3 text-xs text-white outline-none"
                />
              </div>

              {/* Interests */}
              <div>
                <span className="mb-2 block text-xs font-bold uppercase tracking-wider text-white/70">
                  Interests
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {DATING_INTEREST_SUGGESTIONS.map((tag) => {
                    const selected = draftInterests.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() =>
                          setDraftInterests((prev) =>
                            selected ? prev.filter((x) => x !== tag) : [...prev, tag].slice(0, 12),
                          )
                        }
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          selected ? "bg-[#FE2C55] text-white" : "bg-white/10 text-white/80"
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Prompt Q&As (up to 3) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-white/70">
                    Prompts ({draftPrompts.length}/3)
                  </span>
                  {draftPrompts.length < 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftPrompts((prev) => [
                          ...prev,
                          {
                            question:
                              DATING_PROMPT_QUESTIONS[
                                prev.length % DATING_PROMPT_QUESTIONS.length
                              ]!,
                            answer: "",
                          },
                        ])
                      }
                      className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white"
                    >
                      + Add Prompt
                    </button>
                  )}
                </div>
                {draftPrompts.map((p, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-2xl border border-white/10 bg-black/40 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={p.question}
                        onChange={(e) =>
                          setDraftPrompts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, question: e.target.value } : row,
                            ),
                          )
                        }
                        className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-2 py-1.5 text-xs font-semibold text-white outline-none"
                      >
                        {DATING_PROMPT_QUESTIONS.map((q) => (
                          <option key={q} value={q}>
                            {q}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setDraftPrompts((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-white/60"
                        aria-label="Remove prompt"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <input
                      value={p.answer}
                      onChange={(e) =>
                        setDraftPrompts((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, answer: e.target.value } : row,
                          ),
                        )
                      }
                      placeholder="Write your answer…"
                      className="h-9 w-full rounded-lg border border-white/15 bg-black/60 px-3 text-sm text-white outline-none"
                    />
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full rounded-full bg-white py-3 text-sm font-bold text-black disabled:opacity-60"
              >
                {savingProfile
                  ? "Saving…"
                  : myProfile
                    ? "Save Dating Profile"
                    : "Create Dating Profile"}
              </button>
            </form>
          ) : subTab === "foryou" ? (
            /* FOR YOU DISCOVERY STACK */
            myProfile.paused ? (
              <div className="rounded-3xl border border-white/10 bg-zinc-900/80 p-8 text-center">
                <PauseCircle className="mx-auto h-10 w-10 text-amber-300" />
                <h3 className="mt-3 font-display text-xl font-bold text-white">
                  Your Dating Profile is Paused
                </h3>
                <p className="mt-1 text-sm text-white/65">
                  Unpause in your Dating Profile settings when you're ready to meet new people
                  again.
                </p>
                <button
                  type="button"
                  onClick={() => setSubTab("profile")}
                  className="mt-5 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black"
                >
                  Open Dating Profile
                </button>
              </div>
            ) : !currentCandidate ? (
              <div className="rounded-3xl border border-white/10 bg-zinc-900/80 p-8 text-center">
                <Heart className="mx-auto h-10 w-10 text-[#FE2C55]" />
                <h3 className="mt-3 font-display text-xl font-bold text-white">
                  You're all caught up
                </h3>
                <p className="mt-1 text-sm text-white/65">
                  Check back soon for new Coolerup Dating profiles, or adjust your age and
                  preference filters.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {lastPassed && (
                    <button
                      type="button"
                      onClick={() => void handleUndoPass()}
                      className="flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-xs font-bold text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Undo Last Pass
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      if (!userId) return;
                      await resetDatingPasses(userId);
                      await refreshAll();
                      toast.success("Showing passed profiles again");
                    }}
                    className="rounded-full bg-white/15 px-4 py-2 text-xs font-bold text-white"
                  >
                    Review Passed Profiles
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab("people")}
                    className="rounded-full bg-[#FE2C55] px-4 py-2 text-xs font-bold text-white"
                  >
                    Find People ({peopleList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshAll()}
                    className="rounded-full bg-white px-5 py-2 text-xs font-bold text-black"
                  >
                    Refresh
                  </button>
                </div>
              </div>
            ) : (
              <div data-testid="dating-candidate-card" className="space-y-4">
                {/* Facebook-Dating-style vertical scrollable card */}
                <div className="overflow-hidden rounded-3xl border border-white/10 bg-zinc-900 shadow-2xl">
                  {/* Hero Photo Carousel */}
                  <div className="relative aspect-[3/4] w-full bg-zinc-800">
                    {candidatePhotos.length > 0 ? (
                      <img
                        src={candidatePhotos[Math.min(photoIdx, candidatePhotos.length - 1)]}
                        alt={currentCandidate.display_name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-rose-950 via-zinc-900 to-black font-display text-6xl uppercase text-white/80">
                        {currentCandidate.display_name[0] || currentCandidate.handle[0] || "?"}
                      </div>
                    )}

                    {/* Photo step dots */}
                    {candidatePhotos.length > 1 && (
                      <div className="absolute inset-x-3 top-3 flex gap-1">
                        {candidatePhotos.map((_, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setPhotoIdx(i)}
                            aria-label={`Photo ${i + 1}`}
                            className={`h-1 flex-1 rounded-full ${
                              i === photoIdx ? "bg-white" : "bg-white/35"
                            }`}
                          />
                        ))}
                      </div>
                    )}

                    {/* Left/Right tap targets for photo cycling */}
                    {candidatePhotos.length > 1 && (
                      <>
                        <button
                          type="button"
                          aria-label="Previous photo"
                          onClick={() =>
                            setPhotoIdx((i) => (i > 0 ? i - 1 : candidatePhotos.length - 1))
                          }
                          className="absolute inset-y-0 left-0 flex w-1/3 items-center justify-start pl-2 text-white/70"
                        >
                          <ChevronLeft className="h-6 w-6 drop-shadow" />
                        </button>
                        <button
                          type="button"
                          aria-label="Next photo"
                          onClick={() => setPhotoIdx((i) => (i + 1) % candidatePhotos.length)}
                          className="absolute inset-y-0 right-0 flex w-1/3 items-center justify-end pr-2 text-white/70"
                        >
                          <ChevronRight className="h-6 w-6 drop-shadow" />
                        </button>
                      </>
                    )}

                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/50 to-transparent p-5 pt-20">
                      <div className="flex items-end justify-between gap-2">
                        <div>
                          <h3 className="font-display text-3xl font-bold text-white">
                            {currentCandidate.display_name}, {currentCandidate.age}
                          </h3>
                          {currentCandidate.city && (
                            <p className="mt-0.5 flex items-center gap-1 text-sm text-white/85">
                              <MapPin className="h-3.5 w-3.5" /> {currentCandidate.city}
                            </p>
                          )}
                        </div>
                        <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                          {currentCandidate.looking_for}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Profile Details, Bio, Interests, and Prompts */}
                  <div className="space-y-4 p-5">
                    {currentCandidate.bio && (
                      <p className="text-sm leading-relaxed text-white/90">
                        {currentCandidate.bio}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-3 text-xs text-white/75">
                      {currentCandidate.job_title && (
                        <span className="flex items-center gap-1">
                          <Briefcase className="h-3.5 w-3.5" /> {currentCandidate.job_title}
                        </span>
                      )}
                      {currentCandidate.school && (
                        <span className="flex items-center gap-1">
                          <GraduationCap className="h-3.5 w-3.5" /> {currentCandidate.school}
                        </span>
                      )}
                      {currentCandidate.height && (
                        <span className="flex items-center gap-1">
                          <Ruler className="h-3.5 w-3.5" /> {currentCandidate.height}
                        </span>
                      )}
                      {currentCandidate.gender && (
                        <span className="flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" /> {currentCandidate.gender}
                        </span>
                      )}
                    </div>

                    {currentCandidate.interests.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {currentCandidate.interests.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Facebook-Dating-style Prompt Cards with individual Like button */}
                    {currentCandidate.prompts.map((p, i) => (
                      <div
                        key={i}
                        className="relative rounded-2xl border border-white/10 bg-black/50 p-4 pr-14"
                      >
                        <p className="text-xs font-bold uppercase tracking-wider text-white/55">
                          {p.question}
                        </p>
                        <p className="mt-1.5 text-base font-semibold text-white">{p.answer}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setNoteTarget(p.question);
                            setLikeNote("");
                          }}
                          aria-label={`Like prompt: ${p.question}`}
                          className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#FE2C55] text-white shadow-md"
                        >
                          <Heart className="h-5 w-5" />
                        </button>
                      </div>
                    ))}

                    {/* Inline Like-with-note composer */}
                    {noteTarget !== null && (
                      <div className="space-y-2 rounded-2xl border border-[#FE2C55]/50 bg-black/70 p-3">
                        <p className="text-xs font-bold text-white/80">
                          Send a message with your Like ({noteTarget})
                        </p>
                        <div className="flex items-center gap-2">
                          <input
                            value={likeNote}
                            onChange={(e) => setLikeNote(e.target.value)}
                            placeholder="Write a warm opener…"
                            className="h-10 min-w-0 flex-1 rounded-full border border-white/20 bg-zinc-900 px-3.5 text-sm text-white outline-none"
                          />
                          <button
                            type="button"
                            disabled={swipeBusy}
                            onClick={() => void handleSwipe(currentCandidate, "like", likeNote)}
                            className="rounded-full bg-[#FE2C55] px-4 py-2 text-xs font-bold text-white"
                          >
                            Send Like
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteTarget(null)}
                            className="text-xs text-white/60"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Safety footer */}
                    <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs text-white/55">
                      <button
                        type="button"
                        onClick={() => void handleBlockAndSkip(currentCandidate)}
                        className="flex items-center gap-1 hover:text-white"
                      >
                        <ShieldBan className="h-3.5 w-3.5" /> Block
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReportProfile(currentCandidate)}
                        className="flex items-center gap-1 hover:text-white"
                      >
                        <Flag className="h-3.5 w-3.5" /> Report
                      </button>
                    </div>
                  </div>
                </div>

                {/* Primary Bottom Action Row (Rewind / Pass / Note / Like) */}
                <div className="flex items-center justify-center gap-4 pt-1">
                  <button
                    type="button"
                    disabled={!lastPassed || swipeBusy}
                    onClick={() => void handleUndoPass()}
                    aria-label="Undo last pass"
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-30"
                  >
                    <RotateCcw className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    disabled={swipeBusy}
                    onClick={() => void handleSwipe(currentCandidate, "pass")}
                    aria-label="Pass"
                    className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black shadow-xl active:scale-95"
                  >
                    <X className="h-7 w-7" />
                  </button>
                  <button
                    type="button"
                    disabled={swipeBusy}
                    onClick={() => {
                      setNoteTarget(currentCandidate.display_name);
                      setLikeNote("");
                    }}
                    aria-label="Like with note"
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white"
                  >
                    <MessageCircle className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    disabled={swipeBusy}
                    onClick={() => void handleSwipe(currentCandidate, "like")}
                    aria-label="Like"
                    className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FE2C55] text-white shadow-xl active:scale-95"
                  >
                    <Heart className="h-7 w-7 fill-current" />
                  </button>
                </div>
              </div>
            )
          ) : subTab === "liked_you" ? (
            /* LIKED YOU */
            <div className="space-y-3" data-testid="dating-liked-you">
              {likesYou.length === 0 ? (
                <div className="rounded-3xl border border-white/10 bg-zinc-900/80 p-8 text-center">
                  <Heart className="mx-auto h-9 w-9 text-[#FE2C55]" />
                  <h3 className="mt-3 font-display text-lg font-bold text-white">
                    No new likes yet
                  </h3>
                  <p className="mt-1 text-xs text-white/65">
                    When someone likes your Dating profile, you'll see them here and can match right
                    away.
                  </p>
                </div>
              ) : (
                likesYou.map((item) => (
                  <div
                    key={item.swipe_id}
                    className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 p-4"
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-zinc-800">
                        {item.profile.photos[0] ? (
                          <img
                            src={item.profile.photos[0]}
                            alt={item.profile.display_name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center font-display text-xl uppercase text-white">
                            {item.profile.display_name[0]}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-display text-base font-bold text-white">
                          {item.profile.display_name}, {item.profile.age}
                        </p>
                        {item.profile.city && (
                          <p className="truncate text-xs text-white/60">{item.profile.city}</p>
                        )}
                        {item.note && (
                          <p className="mt-1 rounded-xl bg-white/10 px-2.5 py-1 text-xs text-white">
                            "{item.note}"
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={swipeBusy}
                        onClick={() => void handleRespondLikeYou(item, false)}
                        className="flex-1 rounded-full bg-white/10 py-2 text-xs font-bold text-white"
                      >
                        Pass
                      </button>
                      <button
                        type="button"
                        disabled={swipeBusy}
                        onClick={() => void handleRespondLikeYou(item, true)}
                        className="flex-1 rounded-full bg-[#FE2C55] py-2 text-xs font-bold text-white"
                      >
                        Like Back
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : subTab === "matches" ? (
            /* MATCHES + REAL-TIME DATING CHAT */
            activeMatch ? (
              <div
                data-testid="dating-chat-view"
                className="flex h-[calc(100dvh-15rem)] flex-col overflow-hidden rounded-3xl border border-white/10 bg-zinc-900"
              >
                <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveMatch(null)}
                      aria-label="Back to matches"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-zinc-800">
                      {activeMatch.peer.photos[0] ? (
                        <img
                          src={activeMatch.peer.photos[0]}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center font-bold uppercase text-white">
                          {activeMatch.peer.display_name[0]}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">
                        {activeMatch.peer.display_name}, {activeMatch.peer.age}
                      </p>
                      <p className="truncate text-[11px] text-white/60">
                        @{activeMatch.peer.handle}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await unmatchDatingMatch(activeMatch.match_id);
                        setMatches((prev) =>
                          prev.filter((m) => m.match_id !== activeMatch.match_id),
                        );
                        setActiveMatch(null);
                        toast.success("Unmatched");
                      }}
                      className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-white"
                    >
                      Unmatch
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBlockAndSkip(activeMatch.peer)}
                      aria-label="Block match"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/80"
                    >
                      <ShieldBan className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
                  {chatMsgs.length === 0 ? (
                    <p className="py-12 text-center text-xs text-white/55">
                      You matched with {activeMatch.peer.display_name}! Break the ice below.
                    </p>
                  ) : (
                    chatMsgs.map((m) => {
                      const mine = m.sender_id === userId;
                      return (
                        <div
                          key={m.id}
                          className={`group flex items-center gap-1.5 ${mine ? "justify-end" : "justify-start"}`}
                        >
                          {mine && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteChatMessage(m)}
                              aria-label="Delete dating message"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/45 opacity-75 transition hover:bg-white/10 hover:text-rose-400 focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <div
                            className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-sm ${
                              mine ? "bg-[#FE2C55] text-white" : "bg-zinc-800 text-white"
                            }`}
                          >
                            {m.body}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                <form
                  onSubmit={(e) => void handleSendChat(e)}
                  className="flex items-center gap-2 border-t border-white/10 p-3"
                >
                  <input
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder={`Message ${activeMatch.peer.display_name}…`}
                    className="h-10 min-w-0 flex-1 rounded-full border border-white/15 bg-black/60 px-4 text-sm text-white outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!chatText.trim() || chatSending}
                    aria-label="Send dating message"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FE2C55] text-white disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </div>
            ) : (
              <div className="space-y-3" data-testid="dating-matches-list">
                {matches.length === 0 ? (
                  <div className="rounded-3xl border border-white/10 bg-zinc-900/80 p-8 text-center">
                    <MessageCircle className="mx-auto h-9 w-9 text-[#FE2C55]" />
                    <h3 className="mt-3 font-display text-lg font-bold text-white">
                      No matches yet
                    </h3>
                    <p className="mt-1 text-xs text-white/65">
                      Like profiles in For You or add someone to Secret Crush to start matching.
                    </p>
                  </div>
                ) : (
                  matches.map((m) => (
                    <button
                      key={m.match_id}
                      type="button"
                      onClick={() => setActiveMatch(m)}
                      className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900 p-3 text-left"
                    >
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full bg-zinc-800">
                        {m.peer.photos[0] ? (
                          <img
                            src={m.peer.photos[0]}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center font-display text-lg uppercase text-white">
                            {m.peer.display_name[0]}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold text-white">
                          {m.peer.display_name}, {m.peer.age}
                        </p>
                        <p className="truncate text-xs text-white/60">
                          {m.peer.city ? `${m.peer.city} · ` : ""}Tap to open Dating Chat
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-white/50" />
                    </button>
                  ))
                )}
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* It's a Match! Celebration Modal */}
      {matchedModal && (
        <div
          data-testid="dating-match-modal"
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/85 p-5 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-3xl border border-white/15 bg-zinc-900 p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#FE2C55] text-white shadow-lg">
              <Check className="h-7 w-7" />
            </div>
            <h3 className="mt-4 font-display text-2xl font-bold text-white">It's a Match!</h3>
            <p className="mt-1.5 text-sm text-white/75">
              You and {matchedModal.peer.display_name} both liked each other.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const found =
                    matches.find((m) => m.peer.user_id === matchedModal.peer.user_id) ??
                    (matchedModal.matchId
                      ? {
                          match_id: matchedModal.matchId,
                          created_at: new Date().toISOString(),
                          peer: matchedModal.peer,
                        }
                      : null);
                  setMatchedModal(null);
                  setSubTab("matches");
                  if (found) setActiveMatch(found);
                }}
                className="w-full rounded-full bg-[#FE2C55] py-3 text-sm font-bold text-white"
              >
                Send a Message
              </button>
              <button
                type="button"
                onClick={() => setMatchedModal(null)}
                className="w-full rounded-full bg-white/10 py-3 text-sm font-bold text-white"
              >
                Keep Browsing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
