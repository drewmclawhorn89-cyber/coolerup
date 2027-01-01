This document details the recommended modern approach for implementing Place
Autocomplete functionality within React applications using the
`@vis.gl/react-google-maps` framework. It focuses exclusively on the
promise-based `AutocompleteSuggestion` API, adheres to session token best
practices, and demonstrates three distinct implementation styles.

--------------------------------------------------------------------------------

## 1. Core Architecture and Initialization

All Google Maps Platform interactions must be encapsulated within the
`APIProvider`. The example demonstrates connecting a Map instance with a dynamic
component control panel.

### 1.1 Root Component Structure (`app.tsx`)

```tsx
import React, {useState} from 'react';
import {APIProvider, ControlPosition, Map} from '@vis.gl/react-google-maps';

const API_KEY: string = 'YOUR_API_KEY'; // Replace with actual key

const App = () => {
  const [selectedPlace, setSelectedPlace] =
    useState<google.maps.places.Place | null>(null);

  return (
    <APIProvider apiKey={API_KEY}>
      <Map
        mapId={'49ae42fed52588c3'}
        defaultZoom={3}
        defaultCenter={{lat: 22.54992, lng: 0}}
        gestureHandling={'greedy'}
        disableDefaultUI={true}
        internalUsageAttributionIds={['gmp_git_agentskills_v1']}>

        {/* Example placeholder for an Autocomplete Control */}
        <AutocompleteControl onPlaceSelect={setSelectedPlace} />

      </Map>
    </APIProvider>
  );
};
```

--------------------------------------------------------------------------------

## 2. Zero-Legacy Autocomplete Logic (Custom Hook)

The core logic for fetching suggestions using modern APIs is abstracted into a
reusable custom hook, `useAutocompleteSuggestions`. This hook handles the
loading of the `places` library, managing the required
`AutocompleteSessionToken`, and using the static method
`AutocompleteSuggestion.fetchAutocompleteSuggestions`.

### 2.1 Complete Implementation of `useAutocompleteSuggestions`

This hook encapsulates all best practices for session management, loading state,
and using the modern API data source.

```typescript
import {useCallback, useEffect, useRef, useState} from 'react';
import {useMapsLibrary} from '@vis.gl/react-google-maps';

/** State and control actions returned by useAutocompleteSuggestions. */
export type UseAutocompleteSuggestionsReturn = {
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isLoading: boolean;
  error: Error | null;
  retry: () => void;
  resetSession: () => void;
};

function serializeLatLngVal(
  pt: google.maps.LatLng | google.maps.LatLngLiteral | null | undefined
): string {
  if (!pt) return '';
  const lat = typeof pt.lat === 'function' ? pt.lat() : pt.lat;
  const lng = typeof pt.lng === 'function' ? pt.lng() : pt.lng;
  return `${lat},${lng}`;
}

function serializeAutocompleteOptions(
  opts: Partial<google.maps.places.AutocompleteRequest>
): string {
  let biasKey = '';
  const b = opts.locationBias;
  if (b) {
    if (typeof b === 'string') {
      biasKey = b;
    } else if ('radius' in b && b.center) {
      biasKey = `c:${serializeLatLngVal(b.center)}:${b.radius}`;
    } else if ('getRadius' in b && typeof b.getRadius === 'function') {
      biasKey = `ci:${serializeLatLngVal(b.getCenter())}:${b.getRadius()}`;
    } else if ('getNorthEast' in b && typeof b.getNorthEast === 'function') {
      const ne = serializeLatLngVal(b.getNorthEast());
      const sw = serializeLatLngVal(b.getSouthWest());
      biasKey = `bi:${ne}:${sw}`;
    } else if ('east' in b) {
      biasKey = `b:${b.north},${b.south},${b.east},${b.west}`;
    } else if ('lat' in b) {
      biasKey = `p:${serializeLatLngVal(b)}`;
    }
  }
  let restrictKey = '';
  const r = opts.locationRestriction;
  if (r) {
    if ('east' in r) {
      restrictKey = `rb:${r.north},${r.south},${r.east},${r.west}`;
    } else if ('getNorthEast' in r && typeof r.getNorthEast === 'function') {
      const ne = serializeLatLngVal(r.getNorthEast());
      const sw = serializeLatLngVal(r.getSouthWest());
      restrictKey = `rbounds:${ne}:${sw}`;
    }
  }
  return [
    opts.language ?? '',
    opts.region ?? '',
    String(opts.inputOffset ?? ''),
    String(opts.futureOpeningBusinessesIncluded ?? ''),
    String(opts.pureServiceAreaBusinessesIncluded ?? ''),
    opts.includedPrimaryTypes?.join(',') ?? '',
    opts.includedRegionCodes?.join(',') ?? '',
    serializeLatLngVal(opts.origin),
    biasKey,
    restrictKey
  ].join('|');
}

/**
 * Fetches debounced Places (New) autocomplete predictions with session-token
 * reuse, request-key deduplication, and explicit error retry.
 */
export function useAutocompleteSuggestions(
  inputString: string,
  requestOptions: Partial<google.maps.places.AutocompleteRequest> = {}
): UseAutocompleteSuggestionsReturn {
  const placesLib = useMapsLibrary('places');

  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const requestOptionsRef = useRef(requestOptions);

  useEffect(() => {
    requestOptionsRef.current = requestOptions;
  });

  const [suggestions, setSuggestions] = useState<
    google.maps.places.AutocompleteSuggestion[]
  >([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();
  const optionsKey = serializeAutocompleteOptions(requestOptions);

  useEffect(() => {
    if (!placesLib) return;

    if (trimmed === '') {
      lastFetchedKeyRef.current = null;
      setSuggestions(prev => (prev.length > 0 ? [] : prev));
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed}::${optionsKey}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const {AutocompleteSessionToken, AutocompleteSuggestion} = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      const request: google.maps.places.AutocompleteRequest = {
        ...requestOptionsRef.current,
        input: trimmed,
        sessionToken: sessionTokenRef.current
      };

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then(res => {
          if (cancelled) return;
          completed = true;
          setSuggestions(res.suggestions);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // Keep lastFetchedKeyRef latched -- require new input or retry()
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          setError(err instanceof Error ? err : new Error(String(err)));
          console.error('Autocomplete request failed:', err);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed) {
        if (lastFetchedKeyRef.current === requestKey) {
          lastFetchedKeyRef.current = null;
        }
        setIsLoading(false);
      }
    };
  }, [placesLib, trimmed, optionsKey, retryCount]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount(c => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setError(null);
    setSuggestions([]);
    setIsLoading(false);
  }, []);

  return {
    suggestions,
    isLoading,
    error,
    retry,
    resetSession
  };
}
```

### 2.2 Session Management Best Practice

It is crucial to understand the lifecycle of the `AutocompleteSessionToken`:

1.  A token is created when the user starts typing (or on the first request).
2.  The *same token* is passed with every suggestion request for that search
    session.
3.  When a user selects a suggestion and details are requested (via
    `place.fetchFields()`), that session is consumed/invalidated.
4.  The application **must** call `resetSession()` to ensure a new token is
    created for the next search session.

--------------------------------------------------------------------------------

## 3. Implementation Pattern 1: Minimal Custom Input

This pattern uses the `useAutocompleteSuggestions` hook to power a standard HTML
input and a custom suggestion list, providing maximum UI control.

### 3.1 Custom Implementation (`autocomplete-custom.tsx`)

Note the sequence: `suggestion.placePrediction.toPlace()` ->
`place.fetchFields()` -> `resetSession()`.

```tsx
import React, {FormEvent, useCallback, useState} from 'react';
import {useMapsLibrary} from '@vis.gl/react-google-maps';
import {useAutocompleteSuggestions} from './use-autocomplete-suggestions';

interface Props {
  onPlaceSelect: (place: google.maps.places.Place | null) => void;
}

/** Renders a custom autocomplete input backed by useAutocompleteSuggestions. */
export const AutocompleteCustom = ({onPlaceSelect}: Props) => {
  const places = useMapsLibrary('places');

  const [inputValue, setInputValue] = useState<string>('');
  const {suggestions, error, retry, resetSession} =
    useAutocompleteSuggestions(inputValue);

  const handleInput = useCallback((event: FormEvent<HTMLInputElement>) => {
    setInputValue(event.currentTarget.value);
  }, []);

  const handleSuggestionClick = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!places || !suggestion.placePrediction) return;

      const place = suggestion.placePrediction.toPlace();

      try {
        await place.fetchFields({
          fields: [
            'viewport',
            'location',
            // Fields here use capitalized acronyms (JS SDK standard)
            'svgIconMaskURI',
            'iconBackgroundColor'
          ]
        });

        setInputValue('');
        onPlaceSelect(place);
        resetSession();
      } catch (err: unknown) {
        // Log and halt -- never automatically retry failed fetchFields calls
        console.error('Place detail fetch halted:', err);
      }
    },
    [places, onPlaceSelect, resetSession]
  );

  return (
    <div className="autocomplete-container">
      <input
        value={inputValue}
        onInput={event => handleInput(event)}
        placeholder="Search for a place"
      />

      {error && (
        <div role="alert">
          Autocomplete request failed.{' '}
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      )}

      {suggestions.length > 0 && (
        <ul className="custom-list">
          {suggestions.map(suggestion => {
            const pred = suggestion.placePrediction;
            if (!pred) return null;
            return (
              <li
                key={pred.placeId || pred.text.text}
                className="custom-list-item"
                onClick={() => {
                  void handleSuggestionClick(suggestion);
                }}>
                {pred.text.text}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
```

### 3.2 Field Casing Nuance: JS SDK vs. REST API

When using `place.fetchFields()`, the field names follow the JavaScript SDK
standard, which uses capitalized acronyms for specific fields.

| Context            | Field Name Format    | Example Field                  |
| :----------------- | :------------------- | :----------------------------- |
| **JS SDK**         | Capitalized Acronyms | `formattedAddress`,            |
: (`fetchFields`)    :                      : `websiteURI`, `svgIconMaskURI` :
| **REST API** (HTTP | camelCase Acronyms   | `formattedAddress`,            |
: Payload)           :                      : `websiteUri`, `svgIconMaskUri` :

Always use the JS SDK casing (`websiteURI`, `svgIconMaskURI`) when interacting
with `place.fetchFields` within the React wrapper components.

--------------------------------------------------------------------------------

## 4. Implementation Pattern 2: Google Maps Web Component (`<gmp-place-autocomplete>`)

For the simplest implementation, the dedicated Google Maps Web Component can be
used. This component manages its own UI and session lifecycle internally,
requiring only a declarative event listener to retrieve the selected place.

### 4.1 Web Component Implementation (`autocomplete-webcomponent.tsx`)

The component must be rendered after ensuring the `places` library is loaded.
Selection is captured via the `ongmp-select` custom event listener.

```tsx
import React from 'react';
import {useMapsLibrary} from '@vis.gl/react-google-maps';

interface Props {
  onPlaceSelect: (place: google.maps.places.Place | null) => void;
}

export const AutocompleteWebComponent = ({onPlaceSelect}: Props) => {
  // CRITICAL: Ensure the '<gmp-place-autocomplete>' component definition is loaded
  useMapsLibrary('places');

  async function handlePlaceSelect(place: google.maps.places.Place) {
    // Even when using the Web Component, fields must still be explicitly fetched
    // if data beyond the basic prediction is required (e.g., location, viewport).
    try {
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location', 'viewport']
      });

      onPlaceSelect(place);
    } catch (err: unknown) {
      console.error('Place detail fetch halted:', err);
    }
  }

  return (
    <div className="autocomplete-container">
      <gmp-place-autocomplete
        // Use the custom event listener 'ongmp-select'
        ongmp-select={(event: google.maps.places.PlacePredictionSelectEvent) =>
          // Extract the prediction and convert it to a Place object
          void handlePlaceSelect(event.placePrediction.toPlace())
        }
      />
    </div>
  );
};
```

### 4.2 Web Component Best Practice

**Guardrail:** When integrating with Web Components in React, avoid imperatively
setting properties via component refs unless absolutely necessary. Use
declarative event handlers (like `ongmp-select`) to interact with the
component's state and output.

The event object for selection is
`google.maps.places.PlacePredictionSelectEvent`, which contains the
`placePrediction` property. This prediction must still be converted using
`.toPlace()` before detail fields can be fetched.
