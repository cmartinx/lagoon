import { inBoundingBox, withinRadiusKm } from '@/lib/geo';
import { toNumber } from '@/lib/utils';

export interface NormalizedCamera {
  id: string;
  source: string;
  name: string;
  lat: number;
  lng: number;
  imageUrl: string;
  city?: string;
  route?: string;
  direction?: string;
  region: string;
  state?: string;
  lastUpdated?: string;
}

interface CameraQuery {
  lat?: number;
  lng?: number;
  radiusKm?: number;
  south?: number;
  west?: number;
  north?: number;
  east?: number;
}

export interface CameraSourceDiagnostic {
  sourceId: string;
  region: string;
  endpoint: string;
  status: 'ok' | 'error';
  cameraCount: number;
  durationMs: number;
  error?: string;
}

export interface CameraCatalogDiagnostics {
  cameras: NormalizedCamera[];
  diagnostics: CameraSourceDiagnostic[];
  sourceCounts: Record<string, number>;
  errors: string[];
  fromCache: boolean;
  fetchedAt: number;
  cacheAgeMs: number;
}

const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

const FALLBACK_IMAGE_PATTERNS: Record<string, (id: string) => string> = {
  txdot: (id) => `https://its.txdot.gov/ITS_WEB/FrontEnd/cam/${encodeURIComponent(id)}.jpg`,
};

declare global {
  // eslint-disable-next-line no-var
  var __lagoonCameraCatalogCache:
    | {
        timestamp: number;
        cameras: NormalizedCamera[];
        diagnostics: CameraSourceDiagnostic[];
        sourceCounts: Record<string, number>;
        errors: string[];
      }
    | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : undefined;
}

function normalizeCameraId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.length) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function looksLikeImageUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (/\.(jpg|jpeg|png|gif|webp|bmp)(\?|$)/i.test(url)) return true;
  if (/\/cam\//i.test(url)) return true;
  if (/cctv|camera|image|snapshot/i.test(url)) return true;
  return false;
}

async function fetchJsonUnknown(url: string, timeoutMs = 12_000): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json,text/plain,*/*',
        'User-Agent': 'Lagoon/1.0 (Global Intelligence Platform)',
      },
    });

    if (!response.ok) {
      throw new Error(`Request failed (${response.status}) for ${url}`);
    }

    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function pickNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = asNumber(record[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function pickString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = asString(record[key]);
    if (value) return value;
  }
  return undefined;
}

function pickCoordinates(record: Record<string, unknown>): { lat: number; lng: number } | null {
  const location =
    asRecord(record.location) ??
    asRecord(record.Location) ??
    asRecord(record.geoLocation) ??
    asRecord(record.position);

  const lat =
    pickNumber(record, ['lat', 'latitude', 'Latitude', 'y']) ??
    (location ? pickNumber(location, ['lat', 'latitude', 'Latitude', 'y']) : undefined);

  const lng =
    pickNumber(record, ['lng', 'lon', 'long', 'longitude', 'Longitude', 'x']) ??
    (location ? pickNumber(location, ['lng', 'lon', 'long', 'longitude', 'Longitude', 'x']) : undefined);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat: lat as number,
    lng: lng as number,
  };
}

function pickImageUrl(record: Record<string, unknown>): string | undefined {
  const cctv = asRecord(record.cctv);
  const imageUrlObj = asRecord(cctv?.imageUrl) ?? asRecord(record.imageUrl);
  const imageData = asRecord(record.imageData) ?? asRecord(cctv?.imageData);
  const staticImageData = asRecord(imageData?.static);
  const additionalProperties = asArray(record.additionalProperties);

  const direct =
    pickString(record, ['currentImageURL', 'currentImageUrl', 'ImageURL', 'image', 'url']) ??
    (cctv ? pickString(cctv, ['currentImageURL', 'currentImageUrl', 'ImageURL', 'image', 'url']) : undefined) ??
    (staticImageData ? pickString(staticImageData, ['currentImageURL', 'currentImageUrl', 'url']) : undefined) ??
    (imageData ? pickString(imageData, ['currentImageURL', 'currentImageUrl', 'url']) : undefined) ??
    (imageUrlObj ? pickString(imageUrlObj, ['url', 'href']) : undefined);

  if (direct && looksLikeImageUrl(direct)) return direct;

  for (const property of additionalProperties) {
    const item = asRecord(property);
    if (!item) continue;
    const key = pickString(item, ['key', 'Key', 'name', 'Name'])?.toLowerCase() ?? '';
    const value = pickString(item, ['value', 'Value', 'url', 'href']);
    if (!value || !looksLikeImageUrl(value)) continue;
    if (key.includes('image') || key.includes('snapshot') || key.includes('camera')) {
      return value;
    }
  }

  return undefined;
}

function collectRecords(value: unknown, output: Record<string, unknown>[], depth = 0) {
  if (depth > 6) return;

  if (Array.isArray(value)) {
    for (const item of value) {
      collectRecords(item, output, depth + 1);
    }
    return;
  }

  if (!isRecord(value)) return;
  output.push(value);

  for (const nested of Object.values(value)) {
    if (!nested || typeof nested !== 'object') continue;
    collectRecords(nested, output, depth + 1);
  }
}

function normalizeFromUnknown(
  payload: unknown,
  options: {
    source: string;
    region: string;
    fallbackImage?: (id: string) => string;
    refreshSeconds?: number;
  },
): NormalizedCamera[] {
  const records: Record<string, unknown>[] = [];
  collectRecords(payload, records);

  const out: NormalizedCamera[] = [];

  for (const record of records) {
    const activeRaw = pickString(record, ['inService', 'isActive', 'IsActive', 'status']);
    if (activeRaw && ['false', '0', 'offline', 'inactive'].includes(activeRaw.toLowerCase())) {
      continue;
    }

    const coords = pickCoordinates(record);
    if (!coords) continue;

    const location = asRecord(record.location) ?? asRecord(record.Location);
    const rawId =
      pickString(record, ['id', 'cameraId', 'CameraID', 'index', 'uid']) ??
      `${coords.lat.toFixed(5)}:${coords.lng.toFixed(5)}`;
    const id = normalizeCameraId(rawId);

    let imageUrl = pickImageUrl(record);
    if (!imageUrl && options.fallbackImage) {
      imageUrl = options.fallbackImage(id);
    }

    if (!imageUrl || !looksLikeImageUrl(imageUrl)) continue;

    out.push({
      id: `${options.source}-${options.region}-${id}`,
      source: options.source,
      name:
        pickString(record, ['title', 'Title', 'name', 'Name', 'label', 'description', 'Description']) ??
        (location ? pickString(location, ['locationName', 'city', 'nearbyPlace', 'name']) : undefined) ??
        `${options.source.toUpperCase()} Camera`,
      lat: coords.lat,
      lng: coords.lng,
      imageUrl,
      city: location ? pickString(location, ['city', 'nearbyPlace']) : undefined,
      route:
        pickString(record, ['route', 'Route']) ??
        (location ? pickString(location, ['route']) : undefined),
      direction:
        pickString(record, ['direction', 'Direction']) ??
        (location ? pickString(location, ['direction']) : undefined),
      region: options.region,
      state: options.region,
      lastUpdated: pickString(record, ['recordTimestamp', 'LastUpdated', 'lastUpdated']),
    });
  }

  return out;
}

async function fetchCaltransCatalog(): Promise<NormalizedCamera[]> {
  const districts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  const responses = await Promise.allSettled(
    districts.map(async (district) => {
      const districtPath = `d${district}`;
      const districtId = String(district).padStart(2, '0');
      const url = `https://cwwp2.dot.ca.gov/data/${districtPath}/cctv/cctvStatusD${districtId}.json`;
      const payload = await fetchJsonUnknown(url);
      return { district, payload };
    }),
  );

  const cameras: NormalizedCamera[] = [];

  for (const [index, response] of responses.entries()) {
    const district = districts[index];
    const districtPrefix = `d${String(district).padStart(2, '0')}`;

    if (response.status !== 'fulfilled') {
      const message = response.reason instanceof Error ? response.reason.message : 'Unknown fetch error';
      console.error(`[LAGOON] caltrans-${districtPrefix}: fetch failed —`, message);
      continue;
    }

    const { payload } = response.value;
    const districtCameras = normalizeFromUnknown(payload, {
      source: 'caltrans',
      region: 'CA',
    }).map((camera) => ({
      ...camera,
      id: `caltrans-${districtPrefix}-${camera.id}`,
      source: 'caltrans',
      region: 'CA',
      state: 'CA',
    }));

    if (districtCameras.length === 0) {
      console.warn(`[LAGOON] caltrans-${districtPrefix}: returned 0 results — check API key or endpoint`);
    }

    cameras.push(...districtCameras);
  }

  return cameras;
}

async function fetchWsdotCatalog(): Promise<NormalizedCamera[]> {
  const endpoints = [
    'https://data.wsdot.wa.gov/log/camera/cameras.json',
    'https://wsdot.wa.gov/Traffic/api/Cameras/CamerasAsJson',
    'https://wsdot.com/Traffic/api/Cameras/CamerasAsJson',
  ];

  let lastError: Error | null = null;
  for (const endpoint of endpoints) {
    try {
      const payload = await fetchJsonUnknown(endpoint);
      const normalized = normalizeFromUnknown(payload, {
        source: 'wsdot',
        region: 'WA',
      });
      if (normalized.length) return normalized;
      lastError = new Error(`No cameras parsed from source response (${endpoint})`);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      // try next endpoint
    }
  }

  throw lastError ?? new Error('All WSDOT endpoints failed');
}

async function fetchOdotCatalog(): Promise<NormalizedCamera[]> {
  const payload = await fetchJsonUnknown('https://publicapi.ohgo.com/api/v1/cameras');
  return normalizeFromUnknown(payload, {
    source: 'ohgo',
    region: 'OH',
  });
}

async function fetchGenericStateCatalog(
  source: string,
  region: string,
  endpoint: string,
  fallbackImage?: (id: string) => string,
): Promise<NormalizedCamera[]> {
  const payload = await fetchJsonUnknown(endpoint);
  return normalizeFromUnknown(payload, {
    source,
    region,
    fallbackImage,
  });
}

async function fetchTflCatalog(): Promise<NormalizedCamera[]> {
  const payload = await fetchJsonUnknown('https://api.tfl.gov.uk/Place/Type/JamCam');
  const root = asRecord(payload);
  const places = Array.isArray(payload) ? payload : asArray(root?.places ?? root?.Places);
  const cameras: NormalizedCamera[] = [];

  for (const placeUnknown of places) {
    const place = asRecord(placeUnknown);
    if (!place) continue;

    const lat = asNumber(place.lat);
    const lng = asNumber(place.lon) ?? asNumber(place.lng) ?? asNumber(place.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const rawId = asString(place.id) ?? asString(place.naptanId) ?? `${lat}-${lng}`;
    const normalizedId = normalizeCameraId(rawId);

    let imageUrl = pickImageUrl(place);
    if (!imageUrl) {
      imageUrl = `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${encodeURIComponent(rawId)}.jpg`;
    }
    if (!looksLikeImageUrl(imageUrl)) continue;

    cameras.push({
      id: `tfl-jamcam-${normalizedId}`,
      source: 'tfl',
      name: asString(place.commonName) ?? 'TfL JamCam',
      lat: lat as number,
      lng: lng as number,
      imageUrl,
      city: 'London',
      region: 'UK',
      state: 'UK',
    });
  }

  return cameras;
}

async function fetchQuebecCatalog(): Promise<NormalizedCamera[]> {
  const endpoint =
    'https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=getfeature&typename=ms:infos_cameras&srsname=EPSG:4326&outputformat=geojson';
  const payload = await fetchJsonUnknown(endpoint);
  const root = asRecord(payload);
  const features = asArray(root?.features);
  const cameras: NormalizedCamera[] = [];

  for (const featureUnknown of features) {
    const feature = asRecord(featureUnknown);
    if (!feature) continue;
    const geometry = asRecord(feature.geometry);
    const coords = asArray(geometry?.coordinates);
    const lng = asNumber(coords[0]);
    const lat = asNumber(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const properties = asRecord(feature.properties) ?? {};
    const rawId =
      asString(feature.id) ??
      pickString(properties, ['id', 'camera_id', 'cameraid', 'identifiant']) ??
      `${lat}-${lng}`;
    const imageUrl = pickImageUrl(properties);
    if (!imageUrl || !looksLikeImageUrl(imageUrl)) continue;

    cameras.push({
      id: `quebec-${normalizeCameraId(rawId)}`,
      source: 'quebec',
      name: pickString(properties, ['name', 'nom', 'camera_name', 'camera']) ?? 'Quebec 511 Camera',
      lat: lat as number,
      lng: lng as number,
      imageUrl,
      city: pickString(properties, ['city', 'ville', 'municipality']),
      route: pickString(properties, ['route', 'autoroute']),
      direction: pickString(properties, ['direction']),
      region: 'QC',
      state: 'QC',
    });
  }

  return cameras;
}

async function fetchSingaporeCatalog(): Promise<NormalizedCamera[]> {
  const payload = await fetchJsonUnknown('https://api.data.gov.sg/v1/transport/traffic-images');
  const root = asRecord(payload);
  const items = asArray(root?.items);
  const first = asRecord(items[0]);
  const camerasRaw = asArray(first?.cameras);
  const cameras: NormalizedCamera[] = [];

  for (const cameraUnknown of camerasRaw) {
    const camera = asRecord(cameraUnknown);
    if (!camera) continue;
    const location = asRecord(camera.location);
    const lat = asNumber(location?.latitude);
    const lng = asNumber(location?.longitude);
    const imageUrl = asString(camera.image);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !imageUrl || !looksLikeImageUrl(imageUrl)) continue;

    const cameraId = asString(camera.camera_id) ?? `${lat}-${lng}`;
    cameras.push({
      id: `singapore-${normalizeCameraId(cameraId)}`,
      source: 'singapore',
      name: `SG Camera ${cameraId}`,
      lat: lat as number,
      lng: lng as number,
      imageUrl,
      city: 'Singapore',
      region: 'SG',
      state: 'SG',
      lastUpdated: asString(camera.timestamp),
    });
  }

  return cameras;
}

interface SourceTask {
  sourceId: string;
  region: string;
  endpoint: string;
  fetcher: () => Promise<NormalizedCamera[]>;
}

async function runSourceTask(task: SourceTask): Promise<{ cameras: NormalizedCamera[]; diagnostic: CameraSourceDiagnostic }> {
  const startedAt = Date.now();
  try {
    const cameras = await task.fetcher();
    if (cameras.length === 0) {
      console.warn(`[LAGOON] ${task.sourceId}: returned 0 results — check API key or endpoint`);
      return {
        cameras: [],
        diagnostic: {
          sourceId: task.sourceId,
          region: task.region,
          endpoint: task.endpoint,
          status: 'error',
          cameraCount: 0,
          durationMs: Date.now() - startedAt,
          error: 'No cameras parsed from source response',
        },
      };
    }

    return {
      cameras,
      diagnostic: {
        sourceId: task.sourceId,
        region: task.region,
        endpoint: task.endpoint,
        status: 'ok',
        cameraCount: cameras.length,
        durationMs: Date.now() - startedAt,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown fetch error';
    console.error(`[LAGOON] ${task.sourceId}: fetch failed —`, message);
    return {
      cameras: [],
      diagnostic: {
        sourceId: task.sourceId,
        region: task.region,
        endpoint: task.endpoint,
        status: 'error',
        cameraCount: 0,
        durationMs: Date.now() - startedAt,
        error: message,
      },
    };
  }
}

async function fetchAllSources(): Promise<{
  cameras: NormalizedCamera[];
  diagnostics: CameraSourceDiagnostic[];
  sourceCounts: Record<string, number>;
  errors: string[];
}> {
  const tasks: SourceTask[] = [
    {
      sourceId: 'caltrans',
      region: 'CA',
      endpoint: 'https://cwwp2.dot.ca.gov/data/d*/cctv/cctvStatusD**.json',
      fetcher: fetchCaltransCatalog,
    },
    {
      sourceId: 'wsdot',
      region: 'WA',
      endpoint: 'https://data.wsdot.wa.gov/log/camera/cameras.json',
      fetcher: fetchWsdotCatalog,
    },
    {
      sourceId: 'fdot',
      region: 'FL',
      endpoint: 'https://fl511.com/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('fdot', 'FL', 'https://fl511.com/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'txdot',
      region: 'TX',
      endpoint: 'https://its.txdot.gov/ITS_WEB/FrontEnd/camerasJson.do',
      fetcher: () =>
        fetchGenericStateCatalog(
          'txdot',
          'TX',
          'https://its.txdot.gov/ITS_WEB/FrontEnd/camerasJson.do',
          FALLBACK_IMAGE_PATTERNS.txdot,
        ),
    },
    {
      sourceId: 'ohgo',
      region: 'OH',
      endpoint: 'https://publicapi.ohgo.com/api/v1/cameras',
      fetcher: fetchOdotCatalog,
    },
    {
      sourceId: 'nysdot',
      region: 'NY',
      endpoint: 'https://www.511ny.org/api/getTransitCameras?key=DEMO_KEY&format=json',
      fetcher: () =>
        fetchGenericStateCatalog('nysdot', 'NY', 'https://www.511ny.org/api/getTransitCameras?key=DEMO_KEY&format=json'),
    },
    {
      sourceId: 'penndot',
      region: 'PA',
      endpoint: 'https://www.511pa.com/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('penndot', 'PA', 'https://www.511pa.com/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'vdot',
      region: 'VA',
      endpoint: 'https://www.511virginia.org/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('vdot', 'VA', 'https://www.511virginia.org/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'cdot',
      region: 'CO',
      endpoint: 'https://www.cotrip.org/api/v1/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('cdot', 'CO', 'https://www.cotrip.org/api/v1/cameras?format=json'),
    },
    {
      sourceId: 'mndot',
      region: 'MN',
      endpoint: 'https://www.511mn.org/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('mndot', 'MN', 'https://www.511mn.org/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'gdot',
      region: 'GA',
      endpoint: 'https://www.511ga.org/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('gdot', 'GA', 'https://www.511ga.org/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'azdot',
      region: 'AZ',
      endpoint: 'https://az511.com/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('azdot', 'AZ', 'https://az511.com/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'wisdot',
      region: 'WI',
      endpoint: 'https://511wi.gov/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('wisdot', 'WI', 'https://511wi.gov/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'tfl',
      region: 'UK',
      endpoint: 'https://api.tfl.gov.uk/Place/Type/JamCam',
      fetcher: fetchTflCatalog,
    },
    {
      sourceId: 'quebec',
      region: 'QC',
      endpoint:
        'https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=getfeature&typename=ms:infos_cameras&srsname=EPSG:4326&outputformat=geojson',
      fetcher: fetchQuebecCatalog,
    },
    {
      sourceId: 'singapore',
      region: 'SG',
      endpoint: 'https://api.data.gov.sg/v1/transport/traffic-images',
      fetcher: fetchSingaporeCatalog,
    },
    {
      sourceId: 'idot',
      region: 'IL',
      endpoint: 'https://www.travelmidwest.com/lmiga/cameraList.json',
      fetcher: () => fetchGenericStateCatalog('idot', 'IL', 'https://www.travelmidwest.com/lmiga/cameraList.json'),
    },
    {
      sourceId: 'ontario',
      region: 'ON',
      endpoint: 'https://511on.ca/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('ontario', 'ON', 'https://511on.ca/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'alberta',
      region: 'AB',
      endpoint: 'https://511.alberta.ca/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('alberta', 'AB', 'https://511.alberta.ca/api/v2/cameras?format=json'),
    },
    {
      sourceId: 'michigan',
      region: 'MI',
      endpoint: 'https://mdotjboss.state.mi.us/MiDrive/map/Cameras?format=json',
      fetcher: () =>
        fetchGenericStateCatalog('michigan', 'MI', 'https://mdotjboss.state.mi.us/MiDrive/map/Cameras?format=json'),
    },
    {
      sourceId: 'utah',
      region: 'UT',
      endpoint: 'https://udottraffic.utah.gov/api/v2/cameras?format=json',
      fetcher: () => fetchGenericStateCatalog('utah', 'UT', 'https://udottraffic.utah.gov/api/v2/cameras?format=json'),
    },
  ];

  const sourceResults = await Promise.all(tasks.map((task) => runSourceTask(task)));
  const merged: NormalizedCamera[] = [];
  const diagnostics: CameraSourceDiagnostic[] = [];
  for (const result of sourceResults) {
    merged.push(...result.cameras);
    diagnostics.push(result.diagnostic);
  }

  const deduped = new Map<string, NormalizedCamera>();
  for (const camera of merged) {
    const key = `${camera.source}:${camera.lat.toFixed(5)}:${camera.lng.toFixed(5)}:${camera.imageUrl}`;
    if (!deduped.has(key)) {
      deduped.set(key, camera);
    }
  }

  const cameras = [...deduped.values()].sort((a, b) => {
    if (a.region !== b.region) return a.region.localeCompare(b.region);
    return a.name.localeCompare(b.name);
  });

  const sourceCounts = Object.fromEntries(diagnostics.map((item) => [item.sourceId, item.cameraCount]));
  const errors = diagnostics
    .filter((item) => item.status === 'error' && item.error)
    .map((item) => `${item.sourceId}: ${item.error ?? 'unknown error'}`);

  const totalsByRegion = diagnostics.map((item) => `${item.region}=${item.cameraCount}`).join(' ');
  console.log(`[LAGOON] Camera catalog: ${totalsByRegion} total=${cameras.length}`);

  if (cameras.length === 0) {
    console.warn('[LAGOON] cameras: returned 0 results — check API key or endpoint');
  }

  return { cameras, diagnostics, sourceCounts, errors };
}

export async function getCameraCatalogWithDiagnostics(force = false): Promise<CameraCatalogDiagnostics> {
  const cache = global.__lagoonCameraCatalogCache;
  if (!force && cache && Date.now() - cache.timestamp < CATALOG_TTL_MS) {
    return {
      cameras: cache.cameras,
      diagnostics: cache.diagnostics,
      sourceCounts: cache.sourceCounts,
      errors: cache.errors,
      fromCache: true,
      fetchedAt: cache.timestamp,
      cacheAgeMs: Date.now() - cache.timestamp,
    };
  }

  const { cameras, diagnostics, sourceCounts, errors } = await fetchAllSources();
  if (!force && cameras.length === 0 && cache) {
    return {
      cameras: cache.cameras,
      diagnostics: diagnostics.length ? diagnostics : cache.diagnostics,
      sourceCounts: Object.keys(sourceCounts).length ? sourceCounts : cache.sourceCounts,
      errors: errors.length ? errors : cache.errors,
      fromCache: true,
      fetchedAt: cache.timestamp,
      cacheAgeMs: Date.now() - cache.timestamp,
    };
  }

  global.__lagoonCameraCatalogCache = {
    timestamp: Date.now(),
    cameras,
    diagnostics,
    sourceCounts,
    errors,
  };

  return {
    cameras,
    diagnostics,
    sourceCounts,
    errors,
    fromCache: false,
    fetchedAt: global.__lagoonCameraCatalogCache.timestamp,
    cacheAgeMs: 0,
  };
}

export async function getCameraCatalog(force = false): Promise<NormalizedCamera[]> {
  const result = await getCameraCatalogWithDiagnostics(force);
  return result.cameras;
}

export function filterCameraCatalog(cameras: NormalizedCamera[], query: CameraQuery): NormalizedCamera[] {
  const lat = Number.isFinite(query.lat) ? (query.lat as number) : Number.NaN;
  const lng = Number.isFinite(query.lng) ? (query.lng as number) : Number.NaN;
  const radiusKm = Number.isFinite(query.radiusKm) ? (query.radiusKm as number) : 120;

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return cameras.filter((camera) => withinRadiusKm({ lat, lng }, { lat: camera.lat, lng: camera.lng }, radiusKm));
  }

  const south = Number.isFinite(query.south) ? (query.south as number) : Number.NaN;
  const west = Number.isFinite(query.west) ? (query.west as number) : Number.NaN;
  const north = Number.isFinite(query.north) ? (query.north as number) : Number.NaN;
  const east = Number.isFinite(query.east) ? (query.east as number) : Number.NaN;

  if ([south, west, north, east].every((value) => Number.isFinite(value))) {
    return cameras.filter((camera) => inBoundingBox({ lat: camera.lat, lng: camera.lng }, { south, west, north, east }));
  }

  return cameras;
}

export function cameraToSummaryItem(camera: NormalizedCamera) {
  return {
    id: camera.id,
    lat: camera.lat,
    lng: camera.lng,
    title: camera.name,
    region: camera.region,
    state: camera.state ?? camera.region,
    source: camera.source,
    route: camera.route,
    direction: camera.direction,
    city: camera.city,
    snapshot: `/api/cameras/image?url=${encodeURIComponent(camera.imageUrl)}`,
    imageUrl: camera.imageUrl,
    lastUpdated: camera.lastUpdated,
  };
}

export function toCameraFeatureCollection(cameras: NormalizedCamera[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: cameras.map((camera) => ({
      type: 'Feature' as const,
      id: `cam-${camera.id}`,
      geometry: {
        type: 'Point' as const,
        coordinates: [camera.lng, camera.lat],
      },
      properties: {
        layerId: 'cameras',
        sourceId: 'dot-cameras',
        id: camera.id,
        title: camera.name,
        region: camera.region,
        state: camera.state ?? camera.region,
        source: camera.source,
        route: camera.route,
        direction: camera.direction,
        city: camera.city,
        snapshot: `/api/cameras/image?url=${encodeURIComponent(camera.imageUrl)}`,
        imageUrl: camera.imageUrl,
        refreshSeconds: 30,
        lastUpdated: camera.lastUpdated,
      },
    })),
  };
}

export function parseCameraQuery(searchParams: URLSearchParams): CameraQuery {
  return {
    lat: toNumber(searchParams.get('lat'), Number.NaN),
    lng: toNumber(searchParams.get('lng'), Number.NaN),
    radiusKm: toNumber(searchParams.get('radius'), 120),
    south: toNumber(searchParams.get('south'), Number.NaN),
    west: toNumber(searchParams.get('west'), Number.NaN),
    north: toNumber(searchParams.get('north'), Number.NaN),
    east: toNumber(searchParams.get('east'), Number.NaN),
  };
}
