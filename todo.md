# Fix all logins + fix all errors

## Auth / login paths
- [x] Phone (Firebase SMS) sign-in dialog no longer slams shut on re-render
- [x] Email + password tab verified against the same dialog state machine
- [x] Google / Apple / Microsoft OAuth buttons verified (popup + redirect broker)
- [x] Coolerup Kids PIN entry reachable while already signed in
- [x] Kids PIN hash accepts server-side marker mode
- [x] Kids video upload call signature matches the new `soundTitle` arg
- [x] OAuth callback / session-mapping path covered by the suite

## Build, typecheck, lint, tests
- [x] `tsc --noEmit` clean (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
- [x] `vite build` succeeds and emits nitro/Cloudflare output
- [x] 226/226 test files passing
- [x] `inputValidator` -> `validator` (TanStack Start deprecation) in 6 server-fn modules + 2 test mocks
- [x] `__dirname` warning removed from `vitest.config.ts` (uses `import.meta.url`)
- [x] `./live-vite-plugin` import made explicit in `vite.config.ts`
- [x] Touched files are eslint/prettier clean

## UI regressions found while fixing tests
- [x] Share sheet: 16px circles, 4x2 grid positions, `Close` label, no leaked share URL
- [x] Share sheet + quality picker register as bottom-sheet overlays (hides bottom nav)
- [x] Feed starts muted for iOS autoplay, with `onAutoMute` wired through
- [x] VIP "Background play" perk discoverable by the plan-includes check

## Ship
- [x] Branch `fix/logins-and-errors`
- [x] Commit + push
- [x] Open PR
