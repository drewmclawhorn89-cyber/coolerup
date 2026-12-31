import { useEffect, useState } from 'react';
import type { MapPosition } from './googleMaps';

/** Location is requested only by a user action, never stored or uploaded. */
export function useDeviceLocation(enabled: boolean) {
  const [position, setPosition] = useState<MapPosition | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) { setPosition(null); setAccuracy(null); setError(null); return; }
    if (!navigator.geolocation) { setError('Location is not supported on this device.'); return; }
    setError(null);
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setPosition({ lat: coords.latitude, lng: coords.longitude });
        setAccuracy(coords.accuracy);
        setError(null);
      },
      (failure) => {
        setError(failure.code === 1
          ? 'Location permission is off. Allow location in your browser settings to find yourself.'
          : 'Your location is unavailable. Try again outdoors or check your device settings.');
        setPosition(null);
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [enabled]);
  return { position, accuracy, error };
}
