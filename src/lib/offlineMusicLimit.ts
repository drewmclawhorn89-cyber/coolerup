export const PLUS_OFFLINE_SONGS = 20;
export function canKeepOfflineSong(count: number, alreadySaved: boolean, limit: number): boolean {
  return alreadySaved || count < limit;
}

let queue: Promise<unknown> = Promise.resolve();
export function serializeMusicDownload<T>(action: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(
      "coolerup-offline-music-download",
      action,
    ) as unknown as Promise<T>;
  }
  const next = queue.then(action, action);
  queue = next.catch(() => {});
  return next;
}
