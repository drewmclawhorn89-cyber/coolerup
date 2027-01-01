/** Browser-only loader; the managed key cannot render Maps on sandbox localhost. */
export type MapPosition = { lat: number; lng: number };
export type CoolerupMap = {
  panTo: (position: MapPosition) => void;
  setZoom: (zoom: number) => void;
  getZoom: () => number | undefined;
};
export type CoolerupMarker = {
  setPosition: (position: MapPosition) => void;
  setMap: (map: CoolerupMap | null) => void;
};
export type MapsApi = {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => CoolerupMap;
  Marker: new (options: Record<string, unknown>) => CoolerupMarker;
  SymbolPath: { CIRCLE: number };
  event: { clearInstanceListeners: (instance: unknown) => void };
};
declare global {
  interface Window {
    coolerupMapsReady?: () => void;
    google?: { maps: MapsApi };
  }
}
let pending: Promise<MapsApi> | undefined;
export function loadCoolerupMaps(): Promise<MapsApi> {
  if (window.google?.maps.Map) return Promise.resolve(window.google.maps);
  if (pending) return pending;
  const key = import.meta.env['VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_BROWSER_KEY'];
  const channel = import.meta.env['VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_TRACKING_ID'];
  if (!key) return Promise.reject(new Error('Maps connection is unavailable.'));
  pending = new Promise((resolve, reject) => {
    window.coolerupMapsReady = () => {
      if (window.google?.maps.Map) resolve(window.google.maps);
      else reject(new Error('Google Maps could not initialize.'));
      delete window.coolerupMapsReady;
    };
    const script = document.createElement('script');
    script.id = 'coolerup-google-maps';
    script.async = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=coolerupMapsReady&channel=${encodeURIComponent(channel ?? '')}`;
    script.onerror = () => reject(new Error('Google Maps could not load. Check your connection.'));
    document.head.appendChild(script);
  });
  return pending;
}
