import { radiusToZoom, zoomToRadius } from '@/lib/globe/utils';

export interface GlobeMapView {
  lat: number;
  lng: number;
  zoom: number;
}

export interface SphericalView {
  phi: number;
  theta: number;
  radius: number;
}

export function latLngToSpherical(lat: number, lng: number, radius: number): SphericalView {
  const phi = ((90 - lat) * Math.PI) / 180;
  const lngRad = ((lng + 180) * Math.PI) / 180;
  const x = -Math.sin(phi) * Math.cos(lngRad);
  const y = Math.cos(phi);
  const z = Math.sin(phi) * Math.sin(lngRad);

  return {
    phi: Math.acos(y),
    theta: Math.atan2(x, z),
    radius,
  };
}

export function sphericalToLatLng(phi: number, theta: number): { lat: number; lng: number } {
  const x = Math.sin(phi) * Math.sin(theta);
  const y = Math.cos(phi);
  const z = Math.sin(phi) * Math.cos(theta);

  const lat = 90 - (Math.acos(y) * 180) / Math.PI;
  const lng = (-Math.atan2(-x, z) * 180) / Math.PI;

  return { lat, lng };
}

export function globeToMapView(spherical: SphericalView): GlobeMapView {
  const center = sphericalToLatLng(spherical.phi, spherical.theta);
  return {
    lat: center.lat,
    lng: center.lng,
    zoom: radiusToZoom(spherical.radius),
  };
}

export function mapToGlobeView(mapView: GlobeMapView): SphericalView {
  return latLngToSpherical(mapView.lat, mapView.lng, zoomToRadius(mapView.zoom));
}
