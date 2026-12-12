import { supabase } from "@/integrations/supabase/client";
import { safeRandomUUID } from "@/lib/browserSafe";
import { membershipEnvironment } from "@/lib/creatorMembership";
import type { Database } from "@/integrations/supabase/types";
export type MemberPost = Database["public"]["Tables"]["creator_member_posts"]["Row"];
export const MEMBER_MEDIA_BUCKET = "members-only";
export async function publishMemberPost(creatorId: string, caption: string, file: File) {
  const environment = membershipEnvironment();
  if (!environment) throw new Error("Payments are not configured for this version.");
  if (file.size > 50 * 1024 * 1024) throw new Error("Choose a file smaller than 50 MB.");
  const allowed = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/webm",
    "video/quicktime",
  ];
  if (!allowed.includes(file.type)) throw new Error("Choose a supported photo or video.");
  if (caption.trim().length > 1800) throw new Error("Keep your caption under 1,800 characters.");
  const path = `${creatorId}/${environment}/${safeRandomUUID()}`;
  const { error: uploadError } = await supabase.storage
    .from(MEMBER_MEDIA_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw uploadError;
  const { data, error } = await supabase
    .from("creator_member_posts")
    .insert({
      creator_id: creatorId,
      environment,
      caption: caption.trim(),
      media_path: path,
      media_type: file.type.startsWith("video/") ? "video" : "image",
    })
    .select("*")
    .single();
  if (error) {
    await supabase.storage.from(MEMBER_MEDIA_BUCKET).remove([path]);
    throw error;
  }
  return data;
}
export async function deleteMemberPost(post: MemberPost) {
  const { error } = await supabase.from("creator_member_posts").delete().eq("id", post.id);
  if (error) throw error;
  const { error: storageError } = await supabase.storage
    .from(MEMBER_MEDIA_BUCKET)
    .remove([post.media_path]);
  if (storageError) throw storageError;
}
