import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { ArrowLeft, Ghost, LocateFixed, MapPin, Settings2, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LiveMap } from '@/components/LiveMap';
import { useDeviceLocation } from '@/lib/deviceLocation';
import { publicUrl } from '@/lib/siteIdentity';

export const Route = createFileRoute('/maps')({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: 'Maps — Coolerup' },
      { name: 'description', content: 'Explore the Coolerup map with private live device location and location-sharing controls.' },
      { name: 'robots', content: 'noindex, nofollow' },
      { property: 'og:title', content: 'Maps — Coolerup' },
      { property: 'og:description', content: 'Explore your world on Coolerup Maps.' },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
    links: [{ rel: 'canonical', href: publicUrl('/maps') }],
  }),
  component: MapsPage,
});

function MapsPage() {
  const [locating, setLocating] = useState(false);
  const [settings, setSettings] = useState(false);
  const { position, accuracy, error } = useDeviceLocation(locating);
  return <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground pt-[env(safe-area-inset-top)]">
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Link to="/" aria-label="Back to Coolerup" className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border"><ArrowLeft className="size-5" /></Link>
        <div><h1 className="text-xl font-bold">Maps<span className="ml-2 text-xs font-normal text-muted-foreground">coolerup.</span></h1><p className="text-xs text-muted-foreground">Your world, in real time</p></div>
      </div>
      <Button variant="outline" size="icon" className="shrink-0 rounded-full" aria-label="Location settings" aria-expanded={settings} onClick={() => setSettings(!settings)}><Settings2 /></Button>
    </header>
    <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-2">
      <span className="flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-xs"><Ghost className="size-4" />Ghost mode on</span>
      <Button variant="ghost" className="rounded-full text-xs" aria-pressed={locating} onClick={() => setLocating(!locating)}><LocateFixed className="size-4" />{locating ? 'Stop my location' : 'Find me'}</Button>
    </div>
    {(locating || error) && <p role="status" className="shrink-0 px-4 pb-2 text-xs text-muted-foreground">{error ?? (position ? `Your live location is visible only to you${accuracy !== null ? ` · accuracy about ${Math.round(accuracy)} m` : ''}.` : 'Waiting for your device location…')}</p>}
    <LiveMap position={position} accuracy={accuracy} />
    <section className="shrink-0 border-t border-border bg-background px-4 pb-3 pt-4" aria-label="Friends on the map">
      <div className="mb-2 flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold"><Users className="size-5" />Friends on the map</h2><span className="rounded-full border border-border px-2 py-1 text-[10px]">Not connected</span></div>
      <p className="text-xs leading-relaxed text-muted-foreground">Friend locations need Lovable Cloud to be available. No locations are shared while this is unavailable.</p>
      {settings && <div className="mt-3 rounded-2xl border border-border p-4">
        <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">Who can see my location?</h3><Button variant="ghost" size="icon" aria-label="Close location settings" onClick={() => setSettings(false)}><X /></Button></div>
        <p className="mb-3 text-xs text-muted-foreground">Ghost mode keeps you hidden. Sharing options will be available once friend sharing is connected.</p>
        <div className="grid grid-cols-2 gap-2"><Button variant="outline" disabled className="h-auto min-h-10 whitespace-normal rounded-xl text-xs">All mutual friends</Button><Button variant="outline" disabled className="h-auto min-h-10 whitespace-normal rounded-xl text-xs">Selected friends</Button></div>
        <p className="mt-3 text-xs text-muted-foreground">Find me requests your device location for this screen only. Stop it at any time; closing this page stops tracking.</p>
      </div>}
      <p className="mt-3 text-[10px] text-muted-foreground">Map provided by Google · <a href="https://maps.google.com/help/terms_maps/?utm_campaign=gmp_mcp_codeassist_v1_aistudio" target="_blank" rel="noreferrer" className="underline">Google Maps terms</a> · <a href="https://policies.google.com/privacy?utm_campaign=gmp_mcp_codeassist_v1_aistudio" target="_blank" rel="noreferrer" className="underline">Google privacy</a></p>
    </section>
    <nav aria-label="Maps navigation" className="mobile-bottom-nav grid shrink-0 grid-cols-2 border-t border-border">
      <Link to="/" className="flex h-14 items-center justify-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="size-5" />Back to feed</Link>
      <span aria-current="page" className="flex h-14 items-center justify-center gap-2 text-sm font-semibold"><MapPin className="size-5" />Maps</span>
    </nav>
  </main>;
}
