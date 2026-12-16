// Where the sun is directly overhead right now, and the resulting night side of the Earth.
// Low-precision solar position (good to a fraction of a degree), which is ample for drawing a terminator.

export interface SubsolarPoint {
  lat: number;
  lng: number;
}

const RAD = Math.PI / 180;

export function subsolarPoint(date: Date = new Date()): SubsolarPoint {
  const daysSinceJ2000 = date.getTime() / 86_400_000 - 10_957.5;

  const meanLongitude = (280.46 + 0.9856474 * daysSinceJ2000) % 360;
  const meanAnomaly = ((357.528 + 0.9856003 * daysSinceJ2000) % 360) * RAD;
  const eclipticLongitude =
    (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RAD;
  const obliquity = (23.439 - 0.0000004 * daysSinceJ2000) * RAD;

  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude));
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(eclipticLongitude), Math.cos(eclipticLongitude));

  // Greenwich mean sidereal time, in degrees.
  const gmst = (280.46061837 + 360.98564736629 * daysSinceJ2000) % 360;
  let lng = rightAscension / RAD - gmst;
  lng = ((((lng + 180) % 360) + 360) % 360) - 180;

  return { lat: declination / RAD, lng };
}

// A polygon covering the night hemisphere, for shading a flat or globe map.
export function nightPolygon(date: Date = new Date(), stepDegrees = 2): GeoJSON.Feature<GeoJSON.Polygon> {
  const sun = subsolarPoint(date);
  // Avoid a division by zero at the exact equinox.
  const declination = (Math.abs(sun.lat) < 0.01 ? 0.01 * (sun.lat < 0 ? -1 : 1) : sun.lat) * RAD;

  const terminator: Array<[number, number]> = [];
  for (let lng = -180; lng <= 180; lng += stepDegrees) {
    const hourAngle = (lng - sun.lng) * RAD;
    const lat = Math.atan(-Math.cos(hourAngle) / Math.tan(declination)) / RAD;
    terminator.push([lng, lat]);
  }

  // Close the ring over whichever pole is currently in darkness.
  const darkPole = sun.lat > 0 ? -90 : 90;
  const ring: Array<[number, number]> = [[-180, darkPole], ...terminator, [180, darkPole], [-180, darkPole]];

  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}
