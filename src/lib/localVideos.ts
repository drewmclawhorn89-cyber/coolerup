/** Independent device library: never reads account downloads or sends files to Cloud. */
export type LocalVideo = { id: string; name: string; blob: Blob; addedAt: number };

export function validateLocalVideo(file: Pick<File, "name" | "type" | "size">): void {
  if (!file.size) throw new Error("This file is empty. Choose another video.");
  if (!file.type.startsWith("video/") && !(file.type === "" && /\.(mp4|mov|webm|m4v|ogv)$/i.test(file.name))) {
    throw new Error("Choose a video file, such as MP4, MOV or WebM.");
  }
}

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("coolerup-local-videos", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("videos", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Device storage is unavailable. Check your browser storage settings."));
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("videos", mode);
      const request = action(transaction.objectStore("videos"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(new Error("Couldn't save the change. Your device storage may be full or disabled."));
      transaction.onerror = () => reject(new Error("Couldn't access device storage."));
    });
  } finally {
    db.close();
  }
}

export async function listLocalVideos(): Promise<LocalVideo[]> {
  const videos = await run<LocalVideo[]>("readonly", (store) => store.getAll());
  return videos.sort((a, b) => b.addedAt - a.addedAt);
}

export async function addLocalVideo(file: File): Promise<void> {
  validateLocalVideo(file);
  await run("readwrite", (store) => store.put({
    id: crypto.randomUUID(), name: file.name, blob: file, addedAt: Date.now(),
  } satisfies LocalVideo));
}

export async function removeLocalVideo(id: string): Promise<void> {
  await run("readwrite", (store) => store.delete(id));
}