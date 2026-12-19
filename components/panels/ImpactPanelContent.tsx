'use client';

import { useMemo } from 'react';

import { HeadlineList, LiveVideoSection, PositioningRows, QuoteRows, StreamRows } from '@/components/panels/SituationSections';
import { useDataSource } from '@/hooks/useDataSource';
import { useHeadlines } from '@/hooks/useHeadlines';
import { useMarketQuotes } from '@/hooks/useMarketQuotes';
import { useStreams } from '@/hooks/useStreams';
import { STRESS_COLOR, computeChokepointStatus } from '@/lib/data/trade-stress';
import { GROUP_LABELS, instrumentsForCommodities, type InstrumentGroup } from '@/lib/markets/instruments';
import { STREAM_GROUP_LABELS, type StreamGroup } from '@/lib/streams/catalog';
import { CHOKEPOINT_KEYWORDS, keywordsFromText, relatedHeadlines } from '@/lib/news/related';
import { useDataStore } from '@/lib/store/data-store';

interface ImpactPanelContentProps {
  onFlyTo: (view: { lat: number; lng: number; zoom: number }) => void;
}

interface Situation {
  id: string;
  kind: string;
  title: string;
  detail: string;
  color: string;
  lat: number;
  lng: number;
  zoom: number;
  instrumentIds: string[];
  keywords: string[];
  videoQuery: string;
}

interface PredictionMarket {
  id: string;
  question: string;
  yesProbability: number;
  volume24hr: number;
}

const MAJOR_QUAKE = 6;
const GROUP_ORDER: InstrumentGroup[] = ['risk', 'fx', 'energy', 'materials', 'agriculture', 'equities', 'crypto'];
const STREAM_ORDER: StreamGroup[] = ['rates', 'credit', 'liquidity', 'inventories'];

// What is happening, and which markets, headlines and live feeds sit next to it.
export function ImpactPanelContent({ onFlyTo }: ImpactPanelContentProps) {
  const mapGeo = useDataStore((state) => state.mapGeo);
  const market = useMarketQuotes();
  const streams = useStreams();
  const headlines = useHeadlines();
  const polymarket = useDataSource<PredictionMarket[]>('polymarket');

  const situations = useMemo<Situation[]>(() => {
    const list: Situation[] = [];

    for (const status of computeChokepointStatus(mapGeo.features)) {
      if (status.level === 'calm') continue;
      const commodities = [...new Set(status.routes.map((route) => route.commodity))];
      list.push({
        id: `chokepoint-${status.chokepoint.id}`,
        kind: `Chokepoint · ${status.level}`,
        title: status.chokepoint.name,
        detail: `${status.eventCount} conflict report${status.eventCount === 1 ? '' : 's'} nearby. ${status.chokepoint.note}.`,
        color: STRESS_COLOR[status.level],
        lat: status.chokepoint.lat,
        lng: status.chokepoint.lng,
        zoom: 5.2,
        instrumentIds: instrumentsForCommodities(commodities, true),
        keywords: CHOKEPOINT_KEYWORDS[status.chokepoint.id] ?? [status.chokepoint.name],
        videoQuery: `${status.chokepoint.name} live`,
      });
    }

    for (const feature of mapGeo.features) {
      if (feature.geometry?.type !== 'Point' || feature.properties?.layerId !== 'earthquakes') continue;
      const magnitude = Number(feature.properties?.magnitude ?? feature.properties?.mag ?? 0);
      if (!(magnitude >= MAJOR_QUAKE)) continue;
      const place = String(feature.properties?.place ?? feature.properties?.title ?? 'Earthquake');
      const [lng, lat] = feature.geometry.coordinates;
      list.push({
        id: `quake-${String(feature.id ?? place)}`,
        kind: 'Major earthquake',
        title: `M${magnitude.toFixed(1)} · ${place}`,
        detail: 'Magnitude 6 or greater in the current feed.',
        color: '#f59e0b',
        lat,
        lng,
        zoom: 6,
        instrumentIds: [],
        keywords: keywordsFromText(place, 'earthquake'),
        videoQuery: `${place.replace(/^.*\bof\b\s*/i, '').slice(0, 50)} earthquake live`,
      });
    }

    return list.slice(0, 8);
  }, [mapGeo.features]);

  const predictions = useMemo(
    () => [...(polymarket.data ?? [])].sort((a, b) => b.volume24hr - a.volume24hr).slice(0, 6),
    [polymarket.data],
  );

  return (
    <div className="trade-panel">
      <section>
        <h3 className="trade-heading">Situations</h3>
        {situations.length === 0 ? (
          <p className="intel-card-muted">
            Nothing flagged right now: all chokepoints read calm and no magnitude 6+ earthquake is in the feed.
          </p>
        ) : (
          <ul className="situation-list">
            {situations.map((situation) => {
              const quotes = market.quotes.filter((quote) => situation.instrumentIds.includes(quote.id));
              const crowd = streams.positioning.filter((row) => row.instrumentId && situation.instrumentIds.includes(row.instrumentId));
              return (
                <li key={situation.id} className="situation-card" style={{ borderLeftColor: situation.color }}>
                  <div className="situation-kind" style={{ color: situation.color }}>
                    {situation.kind}
                  </div>
                  <button
                    type="button"
                    className="situation-title"
                    onClick={() => onFlyTo({ lat: situation.lat, lng: situation.lng, zoom: situation.zoom })}
                  >
                    {situation.title} <span aria-hidden="true">→</span>
                  </button>
                  <p className="situation-detail">{situation.detail}</p>

                  {quotes.length > 0 ? (
                    <>
                      <div className="trade-detail-label">Benchmarks to watch</div>
                      <QuoteRows quotes={quotes} />
                    </>
                  ) : null}

                  {crowd.length > 0 ? (
                    <>
                      <div className="trade-detail-label">How speculators are positioned</div>
                      <PositioningRows rows={crowd} />
                    </>
                  ) : null}

                  <div className="trade-detail-label">Headlines</div>
                  <HeadlineList
                    headlines={relatedHeadlines(headlines, situation.keywords, 3)}
                    emptyText="No loaded headline mentions this."
                  />

                  <LiveVideoSection query={situation.videoQuery} context={situation.title} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="trade-heading">Market tape</h3>
        {market.quotes.length === 0 ? (
          <p className="intel-card-muted">
            {market.loaded ? 'Quote feed unreachable. Situations, headlines and video still work without it.' : 'Fetching quotes.'}
          </p>
        ) : (
          GROUP_ORDER.map((group) => {
            const quotes = market.quotes.filter((quote) => quote.group === group);
            if (quotes.length === 0) return null;
            return (
              <div key={group} className="tape-group">
                <div className="trade-detail-label">{GROUP_LABELS[group]}</div>
                <QuoteRows quotes={quotes} />
              </div>
            );
          })
        )}
        {market.quotes.length > 0 ? (
          <p className="trade-footnote">
            {market.source}. Change is day-on-day, with the five-session move beside it. Benchmarks are listed next to
            situations because they are commonly watched alongside them; a move here is not evidence the event caused it.
          </p>
        ) : null}
      </section>

      <section>
        <h3 className="trade-heading">Rates, credit and liquidity</h3>
        {streams.readings.length === 0 ? (
          <p className="intel-card-muted">
            {streams.loaded ? 'Rates and credit feeds unreachable. Everything else works without them.' : 'Fetching rates and credit.'}
          </p>
        ) : (
          STREAM_ORDER.map((group) => {
            // Inventories only exist with a key, so show whatever arrived; elsewhere keep to the shortlist.
            const readings = streams.readings.filter((reading) => reading.group === group && (reading.panel || group === 'inventories'));
            if (readings.length === 0) return null;
            return (
              <div key={group} className="tape-group">
                <div className="trade-detail-label">{STREAM_GROUP_LABELS[group]}</div>
                <StreamRows readings={readings} />
              </div>
            );
          })
        )}
        {streams.readings.length > 0 ? (
          <p className="trade-footnote">
            {streams.sources.filter((source) => source !== 'CFTC').join(', ')}. Official daily and weekly figures, published
            with a delay of a day or more; each row shows the date it describes. Change is against the previous reading,
            with the move over about a month beside it.
            {streams.unavailable.length > 0 ? ` Unreachable just now: ${streams.unavailable.join(', ')}.` : ''}
            {streams.needsKey.length > 0 ? ` Not configured: ${streams.needsKey.join(', ')}.` : ''}
          </p>
        ) : null}
      </section>

      {streams.positioning.length > 0 ? (
        <section>
          <h3 className="trade-heading">Futures positioning</h3>
          <PositioningRows rows={streams.positioning} />
          <p className="trade-footnote">
            CFTC Commitments of Traders, legacy futures-only report. Large speculators&apos; long positions minus short, as a
            share of all open contracts, with the weekly change and where the reading sits in the last three years.
            Measured each Tuesday and published the following Friday, so it is always several days old. Crowded
            positioning is context, not a timing signal.
          </p>
        </section>
      ) : null}

      {predictions.length > 0 ? (
        <section>
          <h3 className="trade-heading">Prediction markets · most traded</h3>
          <ul className="prediction-list">
            {predictions.map((item) => (
              <li key={item.id}>
                <span>{item.question}</span>
                <strong>{Math.round(item.yesProbability * 100)}%</strong>
                <i style={{ width: `${Math.round(item.yesProbability * 100)}%` }} />
              </li>
            ))}
          </ul>
          <p className="trade-footnote">Polymarket implied probability of “yes”. Thin markets can be noisy.</p>
        </section>
      ) : null}
    </div>
  );
}
