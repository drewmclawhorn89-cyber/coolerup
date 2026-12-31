import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { loadCoolerupMaps, type CoolerupMap, type CoolerupMarker, type MapsApi, type MapPosition } from '@/lib/googleMaps';

export function LiveMap({ position }: { position: MapPosition | null }) {
  const surface = useRef<HTMLDivElement>(null);
  const map = useRef<CoolerupMap | null>(null);
  const api = useRef<MapsApi | null>(null);
  const marker = useRef<CoolerupMarker | null>(null);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('Loading map…');
  useEffect(() => {
    let active = true;
    const hostname = window.location.hostname;
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      setMessage('Google Maps is available in your Coolerup preview and published app. This testing window cannot display it.');
      return;
    }
    if (hostname.endsWith('.lovableproject.com') && hostname.includes('-devserver-')) {
      setMessage('Open the regular Coolerup preview to display Google Maps.');
      return;
    }
    void loadCoolerupMaps().then((maps) => {
      if (!active || !surface.current) return;
      api.current = maps;
      map.current = new maps.Map(surface.current, {
        center: { lat: 20, lng: 0 }, zoom: 2,
        clickableIcons: false, gestureHandling: 'greedy',
        disableDefaultUI: true, keyboardShortcuts: true,
        styles: [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }],
      });
      setReady(true);
    }).catch((error: unknown) => {
      if (active) setMessage(error instanceof Error ? error.message : 'Map unavailable.');
    });
    return () => {
      active = false;
      marker.current?.setMap(null);
      if (map.current) api.current?.event.clearInstanceListeners(map.current);
      map.current = null;
    };
  }, []);
  const lat = position?.lat;
  const lng = position?.lng;
  useEffect(() => {
    if (!ready || !map.current || !api.current) return;
    if (lat === undefined || lng === undefined) { marker.current?.setMap(null); marker.current = null; return; }
    const point = { lat, lng };
    if (!marker.current) {
      marker.current = new api.current.Marker({
        map: map.current, position: point, title: 'Your location',
        icon: { path: api.current.SymbolPath.CIRCLE, scale: 10, fillColor: '#2563eb', fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 3 },
      });
      map.current.panTo(point);
      map.current.setZoom(15);
    } else marker.current.setPosition(point);
  }, [lat, lng, ready]);
  return <section className="relative min-h-0 flex-1 overflow-hidden bg-muted" aria-label="Live map">
    <div ref={surface} data-map-surface className="absolute inset-0 h-full w-full touch-none" />
    {!ready && <div className="absolute inset-0 flex items-center justify-center p-8">
      <div className="max-w-sm rounded-3xl border border-border bg-background p-6 text-center shadow-xl">
        <MapPin className="mx-auto mb-3 size-9" />
        <p role="status" className="text-sm text-muted-foreground">{message}</p>
      </div>
    </div>}
    <div className="absolute right-4 top-4 flex flex-col gap-2">
      <Button variant="secondary" size="icon" className="rounded-full shadow-lg" aria-label="Zoom in" disabled={!ready} onClick={() => map.current?.setZoom(Math.min(21, (map.current.getZoom() ?? 2) + 1))}><Plus /></Button>
      <Button variant="secondary" size="icon" className="rounded-full shadow-lg" aria-label="Zoom out" disabled={!ready} onClick={() => map.current?.setZoom(Math.max(2, (map.current.getZoom() ?? 2) - 1))}><Minus /></Button>
      <Button variant="secondary" size="icon" className="rounded-full shadow-lg" aria-label="Center on me" disabled={!ready || !position} onClick={() => { if (position) { map.current?.panTo(position); map.current?.setZoom(15); } }}><LocateFixed /></Button>
    </div>
  </section>;
}
