export const PLUS_OFFLINE_VIDEOS = 20;
export const STANDARD_OFFLINE_VIDEOS = 50;

export function offlineVideoLimit(planId?: string | null): number {
  if (planId === "vip" || planId === "all") return Infinity;
  return planId === "plus" ? PLUS_OFFLINE_VIDEOS : STANDARD_OFFLINE_VIDEOS;
}

export function canKeepOfflineVideo(shortCount: number, fullCount: number, alreadySaved: boolean, limit: number): boolean {
  return alreadySaved || shortCount + fullCount < limit;
}