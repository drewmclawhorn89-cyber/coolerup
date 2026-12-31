import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDeviceLocation } from '@/lib/deviceLocation';

afterEach(() => { vi.restoreAllMocks(); delete (navigator as { geolocation?: Geolocation }).geolocation; });
describe('private device location', () => {
  function locationMock() {
    const watchPosition = vi.fn<Geolocation["watchPosition"]>(() => 42);
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch, getCurrentPosition: vi.fn() } });
    return { watchPosition, clearWatch };
  }
  it('does not request location until enabled', () => {
    const geo = locationMock();
    renderHook(() => useDeviceLocation(false));
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });
  it('stops tracking and clears the location when disabled', () => {
    const geo = locationMock();
    const { result, rerender } = renderHook(({ enabled }) => useDeviceLocation(enabled), { initialProps: { enabled: true } });
    const callback = geo.watchPosition.mock.calls[0]?.[0] as PositionCallback | undefined;
    act(() => callback?.({ coords: { latitude: 35, longitude: -78, accuracy: 10 } } as GeolocationPosition));
    expect(result.current.position).toEqual({ lat: 35, lng: -78 });
    rerender({ enabled: false });
    expect(geo.clearWatch).toHaveBeenCalledWith(42);
    expect(result.current.position).toBeNull();
  });
  it('stops tracking when the map closes', () => {
    const geo = locationMock();
    const { unmount } = renderHook(() => useDeviceLocation(true));
    unmount();
    expect(geo.clearWatch).toHaveBeenCalledWith(42);
  });
});
