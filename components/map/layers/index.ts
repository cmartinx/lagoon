import { conflictLayerConfig } from '@/components/map/layers/ConflictLayer';
import { aqiLayerConfig } from '@/components/map/layers/AqiLayer';
import { auroraLayerConfig } from '@/components/map/layers/AuroraLayer';
import { borderWaitLayerConfig } from '@/components/map/layers/BorderWaitLayer';
import { cameraLayerConfig } from '@/components/map/layers/CameraLayer';
import { earthquakeLayerConfig } from '@/components/map/layers/EarthquakeLayer';
import { fireHotspotLayerConfig } from '@/components/map/layers/FireHotspotLayer';
import { flightLayerConfig } from '@/components/map/layers/FlightLayer';
import { floodLayerConfig } from '@/components/map/layers/FloodLayer';
import {
  gdeltBreakingLayerConfig,
  gdeltConflictLayerConfig,
  gdeltDisasterLayerConfig,
  gdeltUnrestLayerConfig,
} from '@/components/map/layers/GdeltFeedLayers';
import {
  basesLayerConfig,
  cablesLayerConfig,
  nuclearLayerConfig,
  pipelinesLayerConfig,
} from '@/components/map/layers/InfrastructureLayer';
import { internetOutageLayerConfig } from '@/components/map/layers/InternetOutageLayer';
import { jammingLayerConfig } from '@/components/map/layers/JammingLayer';
import { maritimeLayerConfig } from '@/components/map/layers/MaritimeLayer';
import { newsEventLayerConfig } from '@/components/map/layers/NewsEventLayer';
import { outbreakLayerConfig } from '@/components/map/layers/OutbreakLayer';
import { powerLayerConfig } from '@/components/map/layers/PowerLayer';
import { radiationLayerConfig } from '@/components/map/layers/RadiationLayer';
import { scannerLayerConfig } from '@/components/map/layers/ScannerLayer';
import { travelAdvisoryLayerConfig } from '@/components/map/layers/TravelAdvisoryLayer';
import { volcanoLayerConfig } from '@/components/map/layers/VolcanoLayer';
import { weatherAlertLayerConfig } from '@/components/map/layers/WeatherAlertLayer';

export const mapLayerConfigs = [
  earthquakeLayerConfig,
  fireHotspotLayerConfig,
  conflictLayerConfig,
  flightLayerConfig,
  maritimeLayerConfig,
  cameraLayerConfig,
  volcanoLayerConfig,
  jammingLayerConfig,
  weatherAlertLayerConfig,
  aqiLayerConfig,
  radiationLayerConfig,
  scannerLayerConfig,
  floodLayerConfig,
  powerLayerConfig,
  newsEventLayerConfig,
  gdeltConflictLayerConfig,
  gdeltUnrestLayerConfig,
  gdeltDisasterLayerConfig,
  gdeltBreakingLayerConfig,
  travelAdvisoryLayerConfig,
  outbreakLayerConfig,
  internetOutageLayerConfig,
  borderWaitLayerConfig,
  auroraLayerConfig,
  basesLayerConfig,
  cablesLayerConfig,
  nuclearLayerConfig,
  pipelinesLayerConfig,
];
