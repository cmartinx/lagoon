const attributions = [
  'Earthquake data: USGS (earthquake.usgs.gov)',
  'Weather alerts: National Weather Service (weather.gov)',
  'Conflict data: ACLED (acleddata.com)',
  'Flight data: The OpenSky Network (opensky-network.org)',
  'Weather radar: RainViewer (rainviewer.com)',
  'Map data: © OpenStreetMap contributors',
  'Satellite imagery: Copernicus Sentinel data, European Space Agency',
  'Radiation: Safecast (safecast.org) — CC0',
  'Air quality: World Air Quality Index project (aqicn.org)',
  'Nuclear facilities: GeoNuclearData',
  'Submarine cables: TeleGeography',
  'Power outages: ODIN / Oak Ridge National Laboratory / US DOE',
  'Stream gauges: USGS National Water Information System',
  'Webcams: Windy.com',
];

export default function SourcesPage() {
  return (
    <main className="min-h-screen bg-bg-primary px-4 py-8 text-text-primary">
      <div className="mx-auto max-w-4xl">
        <h1 className="data-font text-2xl tracking-[0.16em] text-emerald-300">LAGOON DATA SOURCES</h1>
        <p className="mt-3 text-sm text-text-secondary">
          Attribution and licensing references for publicly available intelligence feeds used by Lagoon.
        </p>

        <section className="mt-6 space-y-2">
          {attributions.map((line) => (
            <div key={line} className="panel border border-white/10 p-3 text-sm text-text-secondary">
              {line}
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
