import { useEffect, useRef } from 'react';
import { LngLatBounds, Map as MapLibre, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { PinTone } from './staff-words';

setWorkerUrl(workerUrl);

/** OpenStreetMap data, free and without a key: the same map the bookers' app shows. */
const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
/** Pakistan, for when there is nobody to show yet. */
const START = { center: [70, 30.4] as [number, number], zoom: 4.5 };

export interface MapPin {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  title: string;
  tone: PinTone;
  /** A person, drawn larger than a visit or an order. */
  large?: boolean;
  /** Drawn beside its place instead of on it, so it does not cover the visit it belongs to. */
  beside?: boolean;
  onPick?: () => void;
}

export interface MapCanvasProps {
  pins: MapPin[];
  lines: [number, number][][];
  /** The map moves to show everything when this changes, and otherwise stays where it was put. */
  view: string;
  theme: 'light' | 'dark';
  /** Room kept free for what floats over the map. */
  padding: { top: number; bottom: number; left: number; right: number };
  onFail: () => void;
}

const TONES: Record<PinTone, string> = {
  success: 'bg-success-solid text-white',
  warning: 'bg-warning-solid text-warning-solid-ink',
  neutral: 'bg-ink-subtle text-white',
  info: 'bg-info-solid text-white',
  violet: 'bg-avatar-violet text-white',
};

function drawRoute(map: MapLibre, lines: [number, number][][]) {
  const data = {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'MultiLineString' as const, coordinates: lines },
  };
  const source = map.getSource<GeoJSONSource>('route');
  if (source) {
    source.setData(data);
    return;
  }
  map.addSource('route', { type: 'geojson', data });
  map.addLayer({
    id: 'route',
    type: 'line',
    source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#4F5BD5', 'line-width': 4 },
  });
}

/** The map itself. Loaded only by the staff map, because the library is larger than the rest of the app's screens. */
export default function MapCanvas({ pins, lines, view, theme, padding, onFail }: MapCanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; element: HTMLElement }>());
  const shownStyle = useRef(theme);
  // The latest of each, for the map's own events, which outlive a render.
  const latest = useRef({ lines, pins, onFail });
  useEffect(() => {
    latest.current = { lines, pins, onFail };
  });

  useEffect(() => {
    if (!box.current) return undefined;
    const kept = markers.current;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: box.current,
        style: STYLES[shownStyle.current],
        ...START,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      // No WebGL, or it is switched off. The list still says where everybody stands.
      latest.current.onFail();
      return undefined;
    }
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
    // Again after every change of style, which takes the route away with it.
    let begun = false;
    map.on('style.load', () => {
      begun = true;
      drawRoute(map, latest.current.lines);
    });
    // The street map's own server does not answer. A single tile that fails later is no reason to give up.
    map.on('error', () => {
      if (!begun) latest.current.onFail();
    });
    mapRef.current = map;
    return () => {
      kept.clear();
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    if (shownStyle.current === theme) return;
    shownStyle.current = theme;
    mapRef.current?.setStyle(STYLES[theme]);
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getSource('route')) drawRoute(map, lines);
  }, [lines]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const kept = markers.current;
    const ids = new Set(pins.map(({ id }) => id));
    for (const [id, { marker }] of kept) {
      if (ids.has(id)) continue;
      marker.remove();
      kept.delete(id);
    }
    for (const pin of pins) {
      let entry = kept.get(pin.id);
      if (!entry) {
        const { id } = pin;
        // A stop for the keyboard only where there is something to open.
        const element = document.createElement(pin.onPick ? 'button' : 'div');
        if (element instanceof HTMLButtonElement) {
          element.type = 'button';
          element.addEventListener('click', (event) => {
            event.stopPropagation();
            latest.current.pins.find((shown) => shown.id === id)?.onPick?.();
          });
        }
        entry = { element, marker: new Marker({ element, offset: pin.beside ? [16, -14] : [0, 0] }).setLngLat([pin.longitude, pin.latitude]).addTo(map) };
        kept.set(pin.id, entry);
      }
      const { element, marker } = entry;
      marker.setLngLat([pin.longitude, pin.latitude]);
      element.textContent = pin.label;
      element.title = pin.title;
      element.setAttribute('aria-label', pin.title);
      element.style.zIndex = pin.large ? '2' : '1';
      // The library marks its own classes on the element, so ours are swapped rather than written over them.
      element.classList.remove(...(element.dataset.classes ?? '').split(' ').filter(Boolean));
      element.dataset.classes = `grid place-items-center rounded-full border-2 border-white font-bold shadow-md ${pin.large ? 'h-10 w-10 text-body-sm' : 'h-6 w-6 text-[0.6875rem]'} ${TONES[pin.tone]}`;
      element.classList.add(...element.dataset.classes.split(' '));
    }
  }, [pins]);

  useEffect(() => {
    const map = mapRef.current;
    const places = [...pins.map(({ longitude, latitude }): [number, number] => [longitude, latitude]), ...lines.flat()];
    if (!map || places.length === 0) return;
    const bounds = places.reduce((all, place) => all.extend(place), new LngLatBounds());
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.fitBounds(bounds, { padding, maxZoom: 15.5, duration: still ? 0 : 600 });
    // Only `view` moves the map: positions refresh all the time, and it must not jump under somebody's hand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  return <div ref={box} className="h-full w-full" />;
}
