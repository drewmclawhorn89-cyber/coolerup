# Coolerup: A Little More You

Build a TikTok clone called Coolerup - A little more you

Design exactly like this:
- Left sidebar dark with logo coolerup. (pink dot) and "A LITTLE MORE YOU", search bar "Search videos", menu: For You (active pink), Explore, Following, Liked, Your videos, big pink + Upload video button, signed in as Drew
- Center: "For You - A fresh perspective with every scroll" header, vertical video feed with scroll snap, each video is 9:16 with caption @username below
- Right side of video: vertical buttons: avatar D, heart like count, up/down arrows, comments, share, spinning music disc
- Right sidebar: "Find your vibe", tags All Lifestyle etc, hashtags slowmoments, wanderlust, creative, card "LESS PERFECT. MORE REAL. The world wants your point of view"
- Dark mode, black background #000, pink #ff2d55

Features:
- Upload video with caption and username
- For You feed that autoplays on scroll
- Like button, comments, share
- Search videos
- Store videos in Supabase storage (not Lovable storage) for unlimited free storage
- Make it fully functional with video player controls

Use Supabase for storage so I get unlimited storage, not Lovable credits.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://coolerup.lovable.app

## Vercel authentication

For the production deployment at `https://coolerup.vercel.app`:

- Set `VITE_SUPABASE_PUBLISHABLE_KEY` in Vercel for every environment you deploy. The Supabase URL defaults to this app's configured project; a missing publishable key now fails the Vercel build instead of shipping a nonfunctional sign-in client.
- In Supabase **Authentication → URL Configuration**, set the production Site URL and allow `https://coolerup.vercel.app/**` as a Redirect URL. Add any Vercel preview hostnames separately if you test sign-in on previews.
- In Firebase **Authentication → Settings → Authorized domains**, add `coolerup.vercel.app` for phone sign-in.
- Enable each desired managed OAuth provider (Google, Apple, Microsoft) in the app's auth provider configuration. Provider credentials and provider callback settings are managed outside this repository.

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/69428eca-38c7-4d5f-be3c-52d4d33fcc81).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
add DMS
