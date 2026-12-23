import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  Check,
  Copy,
  ExternalLink,
  Film,
  LogOut,
  MessageCircle,
  PhoneOff,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Users,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import { safeCopyText } from "@/lib/browserSafe";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  createMeetSpace,
  endActiveConference,
  extractMeetSpaceId,
  formatAccessTypeLabel,
  formatEntryPointLabel,
  formatMeetDuration,
  formatMeetTimestamp,
  formatParticipantName,
  getGoogleMeetAuthSnapshot,
  getMeetSpace,
  isSafeGoogleMeetUrl,
  listConferenceParticipants,
  listConferenceRecordings,
  listConferenceRecords,
  MeetApiError,
  MeetAuthExpiredError,
  signInWithGoogleMeet,
  signOutGoogleMeet,
  subscribeGoogleMeetAuth,
  updateMeetSpaceSettings,
  type GoogleMeetAuthState,
  type MeetAccessType,
  type MeetConferenceRecord,
  type MeetEntryPointAccess,
  type MeetParticipant,
  type MeetRecording,
  type MeetSpace,
  type MeetSpaceConfig,
} from "@/lib/googleMeet";

type ConfirmationAction =
  | {
      type: "update_settings";
      spaceName: string;
      spaceLabel: string;
      config: MeetSpaceConfig;
    }
  | {
      type: "end_conference";
      spaceName: string;
      spaceLabel: string;
    };

type ConferenceDetailsState = {
  loading: boolean;
  error: string | null;
  participants: MeetParticipant[];
  recordings: MeetRecording[];
};

function GoogleGIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.23 1.18-3.25 0-6-2.19-6.98-5.15H1.01v3.14C3.05 21.2 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.02 14.02A7.18 7.18 0 0 1 4.64 12c0-.7.13-1.38.38-2.02V6.84H1.01A11.98 11.98 0 0 0 0 12c0 1.93.46 3.76 1.01 5.16l4.01-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.8 1.01 6.84l4.01 3.14c.98-2.96 3.73-5.23 6.98-5.23Z"
      />
    </svg>
  );
}

export function GoogleMeetWorkspace() {
  const [authState, setAuthState] = useState<GoogleMeetAuthState>(() =>
    getGoogleMeetAuthSnapshot(),
  );
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Create & manage space state
  const [createAccessType, setCreateAccessType] = useState<MeetAccessType>("TRUSTED");
  const [createEntryPoint, setCreateEntryPoint] = useState<MeetEntryPointAccess>("ALL");
  const [creatingSpace, setCreatingSpace] = useState(false);

  const [lookupInput, setLookupInput] = useState("");
  const [loadingSpace, setLoadingSpace] = useState(false);
  const [activeSpace, setActiveSpace] = useState<MeetSpace | null>(null);
  const [spaceError, setSpaceError] = useState<string | null>(null);
  const [copiedSpaceUri, setCopiedSpaceUri] = useState(false);

  // Draft space settings for explicit confirmation modal
  const [editAccessType, setEditAccessType] = useState<MeetAccessType>("TRUSTED");
  const [editEntryPoint, setEditEntryPoint] = useState<MeetEntryPointAccess>("ALL");
  const [pendingConfirmation, setPendingConfirmation] = useState<ConfirmationAction | null>(null);
  const [mutatingSpace, setMutatingSpace] = useState(false);

  // Conference records state
  const [conferences, setConferences] = useState<MeetConferenceRecord[]>([]);
  const [loadingConferences, setLoadingConferences] = useState(false);
  const [conferencesError, setConferencesError] = useState<string | null>(null);
  const [expandedConference, setExpandedConference] = useState<string | null>(null);
  const [conferenceDetails, setConferenceDetails] = useState<
    Record<string, ConferenceDetailsState>
  >({});

  useEffect(() => {
    return subscribeGoogleMeetAuth((next) => {
      setAuthState(next);
      if (next.needsAuth) {
        setConferences([]);
        setConferenceDetails({});
        setExpandedConference(null);
      }
    });
  }, []);

  const syncActiveSpace = useCallback((space: MeetSpace) => {
    setActiveSpace(space);
    setEditAccessType(space.config?.accessType ?? "TRUSTED");
    setEditEntryPoint(space.config?.entryPointAccess ?? "ALL");
    setSpaceError(null);
  }, []);

  const handleApiError = useCallback((err: unknown, setBanner: (msg: string) => void) => {
    if (err instanceof MeetAuthExpiredError) {
      setAuthError(err.message);
      return;
    }
    if (err instanceof MeetApiError) {
      setBanner(err.message);
      return;
    }
    setBanner(err instanceof Error ? err.message : "Something went wrong with Google Meet.");
  }, []);

  const loadConferences = useCallback(async () => {
    setLoadingConferences(true);
    setConferencesError(null);
    try {
      const items = await listConferenceRecords(10);
      setConferences(items);
    } catch (err) {
      handleApiError(err, setConferencesError);
    } finally {
      setLoadingConferences(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    if (!authState.isCheckingAuth && !authState.needsAuth && authState.hasToken) {
      void loadConferences();
    }
  }, [authState.isCheckingAuth, authState.needsAuth, authState.hasToken, loadConferences]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    const result = await signInWithGoogleMeet();
    setSigningIn(false);
    if (result.error) {
      setAuthError(result.error);
    } else {
      toast.success("Connected to Google Meet");
    }
  };

  const handleSignOut = async () => {
    await signOutGoogleMeet();
    setActiveSpace(null);
    setConferences([]);
    setConferenceDetails({});
    setExpandedConference(null);
    setAuthError(null);
    toast.success("Signed out of Google Meet");
  };

  const handleCreateSpace = async () => {
    setCreatingSpace(true);
    setSpaceError(null);
    try {
      const space = await createMeetSpace({
        accessType: createAccessType,
        entryPointAccess: createEntryPoint,
      });
      syncActiveSpace(space);
      if (space.meetingCode) {
        setLookupInput(space.meetingCode);
      }
      toast.success("Google Meet room ready");
    } catch (err) {
      handleApiError(err, setSpaceError);
    } finally {
      setCreatingSpace(false);
    }
  };

  const handleLookupSpace = async (event: FormEvent) => {
    event.preventDefault();
    const id = extractMeetSpaceId(lookupInput);
    if (!id) {
      setSpaceError(
        "Enter a valid Google Meet link (https://meet.google.com/...) or meeting code.",
      );
      return;
    }

    setLoadingSpace(true);
    setSpaceError(null);
    try {
      const space = await getMeetSpace(id);
      syncActiveSpace(space);
    } catch (err) {
      handleApiError(err, setSpaceError);
    } finally {
      setLoadingSpace(false);
    }
  };

  const handleCopyLink = async (uri: string) => {
    const ok = await safeCopyText(uri);
    if (ok) {
      setCopiedSpaceUri(true);
      toast.success("Google Meet link copied");
      window.setTimeout(() => setCopiedSpaceUri(false), 2000);
    } else {
      toast.error("Could not copy meeting link");
    }
  };

  const handleConfirmMutation = async () => {
    if (!pendingConfirmation) return;
    setMutatingSpace(true);
    setSpaceError(null);
    try {
      if (pendingConfirmation.type === "update_settings") {
        const updated = await updateMeetSpaceSettings(
          pendingConfirmation.spaceName,
          pendingConfirmation.config,
        );
        syncActiveSpace(updated);
        toast.success("Meeting access settings updated");
      } else {
        await endActiveConference(pendingConfirmation.spaceName);
        toast.success("Active conference ended");
        const refreshed = await getMeetSpace(pendingConfirmation.spaceName).catch(() => null);
        if (refreshed) {
          syncActiveSpace(refreshed);
        } else if (activeSpace) {
          const nextSpace: MeetSpace = { ...activeSpace };
          delete nextSpace.activeConference;
          syncActiveSpace(nextSpace);
        }
        void loadConferences();
      }
      setPendingConfirmation(null);
    } catch (err) {
      handleApiError(err, setSpaceError);
      setPendingConfirmation(null);
    } finally {
      setMutatingSpace(false);
    }
  };

  const toggleConferenceDetails = async (recordName: string) => {
    if (expandedConference === recordName) {
      setExpandedConference(null);
      return;
    }
    setExpandedConference(recordName);

    const existing = conferenceDetails[recordName];
    if (existing && !existing.error) {
      return;
    }

    setConferenceDetails((prev) => ({
      ...prev,
      [recordName]: { loading: true, error: null, participants: [], recordings: [] },
    }));

    try {
      const [participants, recordings] = await Promise.all([
        listConferenceParticipants(recordName, 25),
        listConferenceRecordings(recordName, 10),
      ]);
      setConferenceDetails((prev) => ({
        ...prev,
        [recordName]: { loading: false, error: null, participants, recordings },
      }));
    } catch (err) {
      let message = "Unable to load conference details.";
      if (err instanceof MeetAuthExpiredError) {
        setAuthError(err.message);
        message = err.message;
      } else if (err instanceof MeetApiError || err instanceof Error) {
        message = err.message;
      }
      setConferenceDetails((prev) => ({
        ...prev,
        [recordName]: { loading: false, error: message, participants: [], recordings: [] },
      }));
    }
  };

  if (authState.isCheckingAuth) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 py-8">
        <div className="h-32 animate-pulse rounded-2xl border border-white/10 bg-white/[0.03]" />
        <div className="h-44 animate-pulse rounded-2xl border border-white/10 bg-white/[0.03]" />
      </div>
    );
  }

  if (authState.needsAuth) {
    return (
      <div className="mx-auto w-full max-w-xl py-8">
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Video className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-foreground">
                Connect Google Meet
              </h2>
              <p className="text-xs text-muted-foreground">
                Start instant video meetings and share links inside Coolerup
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-white/75">
            Sign in with your Google account to create Google Meet rooms, inspect recent meetings,
            view participant rosters and recordings, and manage room access controls.
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{authError}</span>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSignIn()}
              disabled={signingIn}
              className="gsi-material-button inline-flex h-11 items-center gap-3 rounded-md border border-[#747775]/40 bg-white px-4 text-sm font-medium text-[#1F1F1F] shadow-sm transition hover:bg-[#F7F8F8] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <GoogleGIcon />
              <span className="whitespace-nowrap">
                {signingIn ? "Connecting..." : "Sign in with Google"}
              </span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  const safeJoinUrl = isSafeGoogleMeetUrl(activeSpace?.meetingUri)
    ? activeSpace?.meetingUri
    : undefined;
  const activeSpaceLabel = activeSpace?.meetingCode || activeSpace?.name || "this meeting space";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 pb-20">
      {/* Connected Account Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Connected Google account</p>
          <p className="truncate text-sm font-semibold text-foreground">
            {authState.user?.email || authState.user?.displayName || "Google Meet account"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadConferences()}
            disabled={loadingConferences}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-white/85 transition hover:bg-white/[0.09] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingConferences ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-white/85 transition hover:border-rose-500/40 hover:text-rose-300"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </section>

      {authError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
        >
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => void handleSignIn()}
            className="whitespace-nowrap rounded-lg bg-amber-500/20 px-3 py-1.5 font-semibold text-amber-100 hover:bg-amber-500/30"
          >
            Reconnect
          </button>
        </div>
      )}

      {/* Create & Look Up Meeting Space */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h2 className="font-display text-base font-bold text-foreground">Start a new meeting</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Create a fresh Google Meet link ready to join or share in Messages.
          </p>

          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="meet-create-access"
                className="block text-xs font-semibold text-white/80"
              >
                Who can join
              </label>
              <select
                id="meet-create-access"
                value={createAccessType}
                onChange={(e) => setCreateAccessType(e.target.value as MeetAccessType)}
                className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white focus:border-primary focus:outline-none"
              >
                <option value="TRUSTED">Trusted — org &amp; invited guests</option>
                <option value="OPEN">Open — anyone with the link</option>
                <option value="RESTRICTED">Restricted — invited guests only</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="meet-create-entry"
                className="block text-xs font-semibold text-white/80"
              >
                Entry points
              </label>
              <select
                id="meet-create-entry"
                value={createEntryPoint}
                onChange={(e) => setCreateEntryPoint(e.target.value as MeetEntryPointAccess)}
                className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white focus:border-primary focus:outline-none"
              >
                <option value="ALL">All Google Meet entry points</option>
                <option value="CREATOR_APP_ONLY">Creator app links only</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => void handleCreateSpace()}
              disabled={creatingSpace}
              className="mt-1 inline-flex h-10 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 text-xs font-bold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-60"
            >
              <Plus className="h-4 w-4" />
              {creatingSpace ? "Creating room..." : "Create Google Meet"}
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h2 className="font-display text-base font-bold text-foreground">Open existing room</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Paste a Meet link (`meet.google.com/abc-defg-hij`) or meeting code to inspect or manage
            it.
          </p>

          <form onSubmit={(e) => void handleLookupSpace(e)} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="meet-lookup-input"
                className="block text-xs font-semibold text-white/80"
              >
                Meeting link or code
              </label>
              <input
                id="meet-lookup-input"
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="abc-defg-hij or https://meet.google.com/..."
                className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white placeholder:text-white/35 focus:border-primary focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loadingSpace || !lookupInput.trim()}
              className="inline-flex h-10 w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-bold text-white transition hover:bg-white/[0.12] disabled:opacity-50"
            >
              <Search className="h-4 w-4" />
              {loadingSpace ? "Loading space..." : "Load meeting space"}
            </button>
          </form>
        </section>
      </div>

      {spaceError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{spaceError}</span>
        </div>
      )}

      {/* Active Space Details & Confirmed Mutations */}
      {activeSpace && (
        <section
          aria-label="Active Google Meet space"
          className="rounded-2xl border border-white/15 bg-white/[0.04] p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                {activeSpace.activeConference?.conferenceRecord
                  ? "Conference active now"
                  : "Meeting room ready"}
              </p>
              <h3 className="mt-0.5 font-display text-lg font-bold tabular-nums text-foreground">
                {activeSpace.meetingCode || activeSpace.name}
              </h3>
              {safeJoinUrl && <p className="mt-1 truncate text-xs text-white/65">{safeJoinUrl}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {safeJoinUrl && (
                <>
                  <a
                    href={safeJoinUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground transition hover:bg-primary/90"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Join meeting
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyLink(safeJoinUrl)}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-white/[0.05] px-3 text-xs font-semibold text-white transition hover:bg-white/[0.1]"
                  >
                    {copiedSpaceUri ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy link
                      </>
                    )}
                  </button>
                </>
              )}
              <Link
                to="/messages"
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-white/[0.05] px-3 text-xs font-semibold text-white transition hover:bg-white/[0.1]"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Share in Messages
              </Link>
            </div>
          </div>

          <div className="mt-5 border-t border-white/10 pt-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-white/85">
              <Settings2 className="h-3.5 w-3.5 text-primary" />
              <span>Room access settings</span>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="meet-edit-access"
                  className="block text-[11px] font-medium text-white/65"
                >
                  Access level
                </label>
                <select
                  id="meet-edit-access"
                  value={editAccessType}
                  onChange={(e) => setEditAccessType(e.target.value as MeetAccessType)}
                  className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white focus:border-primary focus:outline-none"
                >
                  <option value="OPEN">Open — anyone with the link</option>
                  <option value="TRUSTED">Trusted — org &amp; invited guests</option>
                  <option value="RESTRICTED">Restricted — invited guests only</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="meet-edit-entry"
                  className="block text-[11px] font-medium text-white/65"
                >
                  Entry point policy
                </label>
                <select
                  id="meet-edit-entry"
                  value={editEntryPoint}
                  onChange={(e) => setEditEntryPoint(e.target.value as MeetEntryPointAccess)}
                  className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-black/60 px-3 text-xs text-white focus:border-primary focus:outline-none"
                >
                  <option value="ALL">All entry points</option>
                  <option value="CREATOR_APP_ONLY">Creator app only</option>
                </select>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  setPendingConfirmation({
                    type: "update_settings",
                    spaceName: activeSpace.name,
                    spaceLabel: activeSpaceLabel,
                    config: {
                      accessType: editAccessType,
                      entryPointAccess: editEntryPoint,
                    },
                  })
                }
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/20 bg-white/[0.08] px-3.5 text-xs font-bold text-white transition hover:bg-white/[0.15]"
              >
                Save access settings
              </button>

              {activeSpace.activeConference?.conferenceRecord && (
                <button
                  type="button"
                  onClick={() =>
                    setPendingConfirmation({
                      type: "end_conference",
                      spaceName: activeSpace.name,
                      spaceLabel: activeSpaceLabel,
                    })
                  }
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  End active conference
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Recent Conference Records */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-foreground">Recent conferences</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Inspect attendance and recordings from your Google Meet history
            </p>
          </div>
        </div>

        {loadingConferences ? (
          <div className="mt-4 space-y-2.5">
            <div className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
            <div className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
          </div>
        ) : conferencesError ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
            <span>{conferencesError}</span>
            <button
              type="button"
              onClick={() => void loadConferences()}
              className="whitespace-nowrap rounded-lg bg-rose-500/20 px-3 py-1.5 font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        ) : conferences.length === 0 ? (
          <p className="mt-4 rounded-xl border border-white/10 bg-black/30 px-4 py-6 text-center text-xs text-muted-foreground">
            No recent Google Meet conferences found for this account yet.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-white/10 rounded-xl border border-white/10 bg-black/30">
            {conferences.map((record) => {
              const isExpanded = expandedConference === record.name;
              const details = conferenceDetails[record.name];
              const spaceId = record.space ? extractMeetSpaceId(record.space) : null;

              return (
                <div key={record.name} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {spaceId ? `Space ${spaceId}` : record.name}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                        {formatMeetTimestamp(record.startTime)} ·{" "}
                        {formatMeetDuration(record.startTime, record.endTime)}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void toggleConferenceDetails(record.name)}
                      className="whitespace-nowrap rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-white/85 transition hover:bg-white/[0.1]"
                    >
                      {isExpanded ? "Hide details" : "Details"}
                    </button>
                  </div>

                  {isExpanded && details && (
                    <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
                      {details.loading ? (
                        <p className="text-xs text-muted-foreground">
                          Loading participants and recordings...
                        </p>
                      ) : details.error ? (
                        <p className="text-xs text-rose-300">{details.error}</p>
                      ) : (
                        <>
                          <div>
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-white/80">
                              <Users className="h-3.5 w-3.5 text-primary" />
                              <span className="tabular-nums">
                                Participants ({details.participants.length})
                              </span>
                            </div>
                            {details.participants.length === 0 ? (
                              <p className="mt-1 text-xs text-muted-foreground">
                                No participant records available.
                              </p>
                            ) : (
                              <ul className="mt-1.5 space-y-1 text-xs text-white/80">
                                {details.participants.map((p) => (
                                  <li
                                    key={p.name}
                                    className="flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <span>{formatParticipantName(p)}</span>
                                    <span className="tabular-nums text-muted-foreground">
                                      {formatMeetTimestamp(p.earliestStartTime)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div>
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-white/80">
                              <Film className="h-3.5 w-3.5 text-primary" />
                              <span className="tabular-nums">
                                Recordings ({details.recordings.length})
                              </span>
                            </div>
                            {details.recordings.length === 0 ? (
                              <p className="mt-1 text-xs text-muted-foreground">
                                No recordings saved for this conference.
                              </p>
                            ) : (
                              <ul className="mt-1.5 space-y-1.5 text-xs">
                                {details.recordings.map((rec) => {
                                  const exportUrl = rec.driveDestination?.exportUri;
                                  return (
                                    <li
                                      key={rec.name}
                                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2"
                                    >
                                      <span className="tabular-nums text-white/80">
                                        {rec.state === "FILE_GENERATED"
                                          ? "Recording ready"
                                          : rec.state || "Recording"}{" "}
                                        · {formatMeetTimestamp(rec.startTime)}
                                      </span>
                                      {isSafeGoogleMeetUrl(exportUrl) ? (
                                        <a
                                          href={exportUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                                        >
                                          <ExternalLink className="h-3 w-3" />
                                          Open recording
                                        </a>
                                      ) : null}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Explicit Confirmation Modal Before Any Meet Space Mutation */}
      <Dialog
        open={Boolean(pendingConfirmation)}
        onOpenChange={(open) => {
          if (!open && !mutatingSpace) {
            setPendingConfirmation(null);
          }
        }}
      >
        <DialogContent className="border-white/15 bg-zinc-950 text-white">
          <DialogHeader>
            <DialogTitle>
              {pendingConfirmation?.type === "end_conference"
                ? "End active conference?"
                : "Confirm room settings update"}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {pendingConfirmation?.type === "end_conference"
                ? `This will immediately disconnect all participants currently in ${pendingConfirmation.spaceLabel}.`
                : pendingConfirmation
                  ? `Update ${pendingConfirmation.spaceLabel} to "${formatAccessTypeLabel(pendingConfirmation.config.accessType)}" and "${formatEntryPointLabel(pendingConfirmation.config.entryPointAccess)}".`
                  : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <button
              type="button"
              disabled={mutatingSpace}
              onClick={() => setPendingConfirmation(null)}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-white/15 bg-white/[0.05] px-4 text-xs font-semibold text-white transition hover:bg-white/[0.1] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={mutatingSpace}
              onClick={() => void handleConfirmMutation()}
              className={`inline-flex h-9 items-center justify-center rounded-lg px-4 text-xs font-bold transition disabled:opacity-60 ${
                pendingConfirmation?.type === "end_conference"
                  ? "bg-rose-600 text-white hover:bg-rose-500"
                  : "bg-primary text-primary-foreground hover:bg-primary/90"
              }`}
            >
              {mutatingSpace
                ? "Applying..."
                : pendingConfirmation?.type === "end_conference"
                  ? "Confirm end call"
                  : "Confirm changes"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
