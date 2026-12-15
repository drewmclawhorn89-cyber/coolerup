/**
 * Whether the viewer has picked sound on/off themselves this session.
 *
 * The feed opens with sound on, but phones and browsers may force the first
 * video to start silent. The feed turns sound back on with the viewer's first
 * tap unless they chose "Mute" in the share menu, which this remembers.
 */
let chosen = false;

export function markUserSoundChoice(): void {
  chosen = true;
}

export function userChoseSound(): boolean {
  return chosen;
}

/** Test hook. */
export function resetUserSoundChoice(): void {
  chosen = false;
}

/**
 * Should the feed turn sound on for this tap? Only when it is currently silent
 * because the browser forced it, never when the viewer muted it on purpose.
 */
export function shouldUnmuteOnFirstTap(muted: boolean, userChose: boolean): boolean {
  return muted && !userChose;
}
