/** Coolerup AI's identity: a pink loop with a cyan spark, not a generic icon. */
export function AiAvatar({ size = 48 }: { size?: number }) {
  return (
    <div
      aria-hidden
      style={{ width: size, height: size }}
      className="relative flex shrink-0 items-center justify-center rounded-full bg-linear-to-br from-[#ff2d55] to-[#7c3aed]"
    >
      <span className="font-display font-black text-white" style={{ fontSize: size * 0.42 }}>AI</span>
      <span className="absolute right-0 top-0 h-[28%] w-[28%] rounded-full border-2 border-black bg-[#25F4EE]" />
    </div>
  );
}
