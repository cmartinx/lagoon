import type { DataSource } from '@/lib/data-sources/types';

import { acledSource } from '@/lib/data-sources/acled';
import { auroraSource } from '@/lib/data-sources/aurora';
import { borderWaitSource } from '@/lib/data-sources/border-wait';
import { camerasSource } from '@/lib/data-sources/cameras';
import { copernicusSource } from '@/lib/data-sources/copernicus';
import { currencySource } from '@/lib/data-sources/currency';
import { cyberThreatsSource } from '@/lib/data-sources/cyber-threats';
import { faaSource } from '@/lib/data-sources/faa';
import { gdacsSource } from '@/lib/data-sources/gdacs';
import { chokepointNewsSource } from '@/lib/data-sources/chokepoint-news';
import { gdeltSource } from '@/lib/data-sources/gdelt';
import { internetOutagesSource } from '@/lib/data-sources/internet-outages';
import { jammingSource } from '@/lib/data-sources/jamming';
import { maritimeSource } from '@/lib/data-sources/maritime';
import { nasaFirmsSource } from '@/lib/data-sources/nasa-firms';
import { ofacSource } from '@/lib/data-sources/ofac';
import { openskySource } from '@/lib/data-sources/opensky';
import { polymarketSource } from '@/lib/data-sources/polymarket';
import { rssFeedsSource } from '@/lib/data-sources/rss-feeds';
import { serviceStatusSource } from '@/lib/data-sources/service-status';
import { scannerSource } from '@/lib/data-sources/scanner';
import { spaceWeatherSource } from '@/lib/data-sources/space-weather';
import { travelAdvisoriesSource } from '@/lib/data-sources/travel-advisories';
import { usgsEarthquakesSource } from '@/lib/data-sources/usgs-earthquakes';
import { volcanoesSource } from '@/lib/data-sources/volcanoes';
import { weatherAlertsSource } from '@/lib/data-sources/weather-alerts';
import { whoSource } from '@/lib/data-sources/who';

export const defaultSources: DataSource[] = [
  usgsEarthquakesSource,
  nasaFirmsSource,
  gdeltSource,
  chokepointNewsSource,
  rssFeedsSource,
  weatherAlertsSource,
  gdacsSource,
  acledSource,
  openskySource,
  faaSource,
  polymarketSource,
  currencySource,
  internetOutagesSource,
  whoSource,
  travelAdvisoriesSource,
  serviceStatusSource,
  ofacSource,
  maritimeSource,
  jammingSource,
  copernicusSource,
  camerasSource,
  volcanoesSource,
  spaceWeatherSource,
  cyberThreatsSource,
  scannerSource,
  borderWaitSource,
  auroraSource,
];
