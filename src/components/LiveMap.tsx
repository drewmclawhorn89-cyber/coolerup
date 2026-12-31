import { useCallback, useEffect, useRef, useState } from "react";
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiIsLoaded,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";
import { ExternalLink, Layers, LocateFixed, MapPin, Minus, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlaceAutocomplete } from "@/hooks/usePlaceAutocomplete";
import {
  GOOGLE_MAPS_ATTRIBUTION_ID,
  GOOGLE_MAPS_MAP_ID,
  type MapPosition,
  dispatchGoogleMapsQuotaExceeded,
  getGoogleMapsApiKey,
  isGoogleMapsQuotaError,
} from "@/lib/googleMaps";

type SelectedPlace = {
  id: string;
  name: string;
  address: string;
  location: MapPosition;
  mapsUri: string | null;
};

type LiveMapProps = {
  position: MapPosition | null;
  accuracy?: number | null;
};

const DEFAULT_CENTER: MapPosition = { lat: 20, lng: 0 };
const DEFAULT_ZOOM = 2;

function MapContent({ position, accuracy }: LiveMapProps) {
  const map = useMap();
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();

  const [mapTypeId, setMapTypeId] = useState<"roadmap" | "hybrid">("roadmap");
  const [userMarkerRef, userMarker] = useAdvancedMarkerRef();
  const [userInfoOpen, setUserInfoOpen] = useState(false);

  const [placeMarkerRef, placeMarker] = useAdvancedMarkerRef();
  const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(null);
  const [placeInfoOpen, setPlaceInfoOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchError, setPlaceError] = useState<string | null>(null);
  const lastPannedCoordRef = useRef<string | null>(null);

  const { suggestions, isLoading, error, retry, resetSession } = usePlaceAutocomplete(
    searchQuery,
    position,
  );

  const lat = position?.lat;
  const lng = position?.lng;

  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE) {
      dispatchGoogleMapsQuotaExceeded();
    }
  }, [status]);

  // Center the map once when device location first resolves, avoiding object literal dependencies.
  useEffect(() => {
    if (!map || lat === undefined || lng === undefined) {
      lastPannedCoordRef.current = null;
      return;
    }
    if (lastPannedCoordRef.current === null) {
      lastPannedCoordRef.current = `${lat},${lng}`;
      map.panTo({ lat, lng });
      map.setZoom(15);
    }
  }, [map, lat, lng]);

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!suggestion.placePrediction) return;
      setPlaceError(null);
      const place = suggestion.placePrediction.toPlace();
      try {
        await place.fetchFields({
          fields: ["displayName", "formattedAddress", "location", "viewport", "googleMapsURI"],
        });
        const loc = place.location;
        if (!loc) {
          setPlaceError("Location coordinates are unavailable for this place.");
          resetSession();
          return;
        }
        const nextPos: MapPosition = { lat: loc.lat(), lng: loc.lng() };
        if (map) {
          if (place.viewport) {
            map.fitBounds(place.viewport);
          } else {
            map.panTo(nextPos);
            map.setZoom(15);
          }
        }
        setSelectedPlace({
          id: place.id ?? suggestion.placePrediction.placeId ?? `${nextPos.lat},${nextPos.lng}`,
          name: place.displayName ?? suggestion.placePrediction.text.text,
          address: place.formattedAddress ?? "",
          location: nextPos,
          mapsUri: place.googleMapsURI ?? null,
        });
        setPlaceInfoOpen(true);
        setSearchQuery("");
        resetSession();
      } catch (err: unknown) {
        if (isGoogleMapsQuotaError(err)) {
          dispatchGoogleMapsQuotaExceeded();
        }
        setPlaceError("Unable to load details for this place.");
        console.error("Failed to fetch place fields:", err);
      }
    },
    [map, resetSession],
  );

  const hasError = status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE;

  return (
    <>
      <GoogleMap
        defaultCenter={DEFAULT_CENTER}
        defaultZoom={DEFAULT_ZOOM}
        mapId={GOOGLE_MAPS_MAP_ID}
        mapTypeId={mapTypeId}
        gestureHandling="greedy"
        disableDefaultUI={true}
        clickableIcons={false}
        internalUsageAttributionIds={[GOOGLE_MAPS_ATTRIBUTION_ID]}
        style={{ width: "100%", height: "100%" }}
      >
        {lat !== undefined && lng !== undefined && (
          <AdvancedMarker
            ref={userMarkerRef}
            position={{ lat, lng }}
            title="Your location"
            onClick={() => setUserInfoOpen(true)}
          >
            <div className="relative flex size-5 items-center justify-center">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-blue-500/45" />
              <span className="relative inline-flex size-4 rounded-full border-[2.5px] border-white bg-blue-600 shadow-md" />
            </div>
          </AdvancedMarker>
        )}

        {userInfoOpen && userMarker && lat !== undefined && lng !== undefined && (
          <InfoWindow anchor={userMarker} onCloseClick={() => setUserInfoOpen(false)}>
            <div className="min-w-36 p-0.5 text-xs text-slate-900">
              <p className="font-semibold">Your live location</p>
              <p className="mt-0.5 text-slate-600">
                Visible only to you
                {accuracy !== undefined && accuracy !== null
                  ? ` · ~${Math.round(accuracy)} m`
                  : ""}
              </p>
            </div>
          </InfoWindow>
        )}

        {selectedPlace && (
          <AdvancedMarker
            ref={placeMarkerRef}
            position={selectedPlace.location}
            title={selectedPlace.name}
            onClick={() => setPlaceInfoOpen(true)}
          >
            <Pin background="#fe2c55" borderColor="#991b1b" glyphColor="#ffffff" />
          </AdvancedMarker>
        )}

        {selectedPlace && placeInfoOpen && placeMarker && (
          <InfoWindow anchor={placeMarker} onCloseClick={() => setPlaceInfoOpen(false)}>
            <div className="max-w-56 p-0.5 text-xs text-slate-900">
              <p className="font-semibold">{selectedPlace.name}</p>
              {selectedPlace.address && (
                <p className="mt-0.5 text-slate-600">{selectedPlace.address}</p>
              )}
              {selectedPlace.mapsUri && (
                <a
                  href={selectedPlace.mapsUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 font-medium text-blue-600 hover:underline"
                >
                  Open in Google Maps
                  <ExternalLink className="size-3" />
                </a>
              )}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>

      {/* Place Search Overlay (Places API New) */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-start gap-1.5 sm:max-w-sm">
        <div className="pointer-events-auto flex w-full items-center gap-2 rounded-2xl border border-border/80 bg-background/95 px-3 py-2 shadow-lg backdrop-blur">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setPlaceError(null);
              setSearchQuery(e.target.value);
            }}
            placeholder="Search places on Google Maps"
            aria-label="Search places on Google Maps"
            disabled={!isLoaded || hasError}
            className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear place search"
              onClick={() => {
                setSearchQuery("");
                setPlaceError(null);
                resetSession();
              }}
              className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        {(error || searchError) && (
          <div
            role="alert"
            className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-background/95 px-3 py-2 text-xs text-foreground shadow-md backdrop-blur"
          >
            <span>{searchError ?? error}</span>
            {error && (
              <button
                type="button"
                onClick={retry}
                className="shrink-0 font-semibold text-primary underline"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {isLoading && searchQuery.trim() !== "" && (
          <div className="pointer-events-auto w-full rounded-xl border border-border bg-background/95 px-3 py-2 text-xs text-muted-foreground shadow-md backdrop-blur">
            Searching places…
          </div>
        )}

        {!isLoading && suggestions.length > 0 && (
          <ul
            aria-label="Place suggestions"
            className="pointer-events-auto max-h-56 w-full overflow-y-auto rounded-2xl border border-border bg-background/95 p-1 shadow-xl backdrop-blur"
          >
            {suggestions.map((suggestion) => {
              const pred = suggestion.placePrediction;
              if (!pred) return null;
              return (
                <li key={pred.placeId || pred.text.text}>
                  <button
                    type="button"
                    onClick={() => {
                      void handleSelectSuggestion(suggestion);
                    }}
                    className="flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-muted"
                  >
                    <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 leading-snug">{pred.text.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Loading / Error State Card */}
      {(!isLoaded || hasError) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
          <div className="pointer-events-auto max-w-sm rounded-3xl border border-border bg-background/95 p-6 text-center shadow-xl backdrop-blur">
            <MapPin className="mx-auto mb-3 size-9" />
            <p role="status" className="text-sm text-muted-foreground">
              {hasError
                ? "Unable to load Google Maps right now. Please check your connection or API quota."
                : "Loading Google Maps…"}
            </p>
          </div>
        </div>
      )}

      {/* Map Controls */}
      <div className="absolute right-4 top-16 z-10 flex flex-col gap-2">
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full shadow-lg"
          aria-label="Zoom in"
          disabled={!isLoaded || hasError || !map}
          onClick={() => map?.setZoom(Math.min(21, (map.getZoom() ?? DEFAULT_ZOOM) + 1))}
        >
          <Plus />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full shadow-lg"
          aria-label="Zoom out"
          disabled={!isLoaded || hasError || !map}
          onClick={() => map?.setZoom(Math.max(2, (map.getZoom() ?? DEFAULT_ZOOM) - 1))}
        >
          <Minus />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full shadow-lg"
          aria-label="Center on me"
          disabled={!isLoaded || hasError || !map || !position}
          onClick={() => {
            if (position && map) {
              map.panTo(position);
              map.setZoom(15);
            }
          }}
        >
          <LocateFixed />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full shadow-lg"
          aria-label={mapTypeId === "roadmap" ? "Switch to satellite view" : "Switch to map view"}
          aria-pressed={mapTypeId === "hybrid"}
          disabled={!isLoaded || hasError || !map}
          onClick={() => setMapTypeId((prev) => (prev === "roadmap" ? "hybrid" : "roadmap"))}
        >
          <Layers />
        </Button>
      </div>
    </>
  );
}

export function LiveMap({ position, accuracy }: LiveMapProps) {
  const [mounted, setMounted] = useState(false);
  const apiKey = getGoogleMapsApiKey();

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <section className="relative min-h-0 flex-1 overflow-hidden bg-muted" aria-label="Live map">
      {!mounted ? (
        <div className="flex h-full w-full items-center justify-center p-8">
          <div className="max-w-sm rounded-3xl border border-border bg-background p-6 text-center shadow-xl">
            <MapPin className="mx-auto mb-3 size-9" />
            <p role="status" className="text-sm text-muted-foreground">
              Loading Google Maps…
            </p>
          </div>
        </div>
      ) : !apiKey ? (
        <div className="flex h-full w-full items-center justify-center p-8">
          <div className="max-w-sm rounded-3xl border border-border bg-background p-6 text-center shadow-xl">
            <MapPin className="mx-auto mb-3 size-9" />
            <p role="status" className="text-sm text-muted-foreground">
              Google Maps API key is not configured.
            </p>
          </div>
        </div>
      ) : (
        <APIProvider apiKey={apiKey} libraries={["places", "marker"]} language="en">
          <div className="relative h-full w-full">
            <MapContent position={position} accuracy={accuracy ?? null} />
          </div>
        </APIProvider>
      )}
    </section>
  );
}
