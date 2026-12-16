'use client';

import { useMemo } from 'react';

import { HeadlineList, LiveVideoSection } from '@/components/panels/SituationSections';
import { Sparkline } from '@/components/ui/Sparkline';
import { formatChange, formatQuote, useCommodityPrices } from '@/hooks/useCommodityPrices';
import { useHeadlines } from '@/hooks/useHeadlines';
import { CHOKEPOINT_KEYWORDS, relatedHeadlines } from '@/lib/news/related';
import { COMMODITIES, COMMODITY_BY_ID, TRADE_ROUTES } from '@/lib/data/trade-routes';
import { STRESS_COLOR, STRESS_RADIUS_KM, VESSEL_RADIUS_KM, computeChokepointStatus } from '@/lib/data/trade-stress';
import { useDataStore } from '@/lib/store/data-store';

interface TradePanelContentProps {
  selectedChokepointId: string | null;
  onSelectChokepoint: (id: string | null) => void;
  onFlyTo: (view: { lat: number; lng: number; zoom: number }) => void;
  onOpenOps: (target: { lat: number; lng: number; radiusKm: number; label: string }) => void;
}

export function TradePanelContent({ selectedChokepointId, onSelectChokepoint, onFlyTo, onOpenOps }: TradePanelContentProps) {
  const mapGeo = useDataStore((state) => state.mapGeo);
  const statuses = useMemo(() => computeChokepointStatus(mapGeo.features), [mapGeo.features]);
  const prices = useCommodityPrices();
  const headlines = useHeadlines();
  const selected = statuses.find((status) => status.chokepoint.id === selectedChokepointId) ?? null;

  return (
    <div className="trade-panel">
      <section>
        <h3 className="trade-heading">Benchmarks</h3>
        <ul className="trade-prices">
          {COMMODITIES.map((commodity) => {
            const quote = prices.quotes.find((item) => item.commodity === commodity.id);
            const lanes = TRADE_ROUTES.filter((route) => route.commodity === commodity.id).length;
            return (
              <li key={commodity.id}>
                <i style={{ background: commodity.color }} />
                <span className="trade-price-name">
                  {commodity.label}
                  <small>{quote ? quote.name : `${lanes} lane${lanes === 1 ? '' : 's'}`}</small>
                </span>
                {quote ? (
                  <>
                    <Sparkline series={quote.series} color={commodity.color} />
                    <span className="trade-price-value">
                      {formatQuote(quote)}
                      <small className={quote.changePct !== null && quote.changePct < 0 ? 'is-down' : 'is-up'}>
                        {formatChange(quote.changePct)}
                      </small>
                    </span>
                  </>
                ) : (
                  <span className="trade-price-missing">{prices.loaded ? 'no quote' : 'loading'}</span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="trade-footnote">
          {prices.quotes.length > 0
            ? `${prices.source}. Indicative only.`
            : prices.loaded
              ? 'Price feed unreachable. Lanes and chokepoints still work without it.'
              : 'Fetching benchmark quotes.'}
        </p>
      </section>

      <section>
        <h3 className="trade-heading">Chokepoints</h3>
        <ul className="trade-chokepoints">
          {statuses.map((status) => {
            const active = status.chokepoint.id === selectedChokepointId;
            return (
              <li key={status.chokepoint.id}>
                <button
                  type="button"
                  className={active ? 'trade-chokepoint is-active' : 'trade-chokepoint'}
                  onClick={() => {
                    onSelectChokepoint(active ? null : status.chokepoint.id);
                    if (!active) onFlyTo({ lat: status.chokepoint.lat, lng: status.chokepoint.lng, zoom: 5.2 });
                  }}
                >
                  <span className="trade-stress-dot" style={{ background: STRESS_COLOR[status.level] }} />
                  <span className="trade-chokepoint-name">{status.chokepoint.name}</span>
                  <span className="trade-stress-label" style={{ color: STRESS_COLOR[status.level] }}>
                    {status.level}
                  </span>
                  <span className="trade-chokepoint-count">{status.eventCount}</span>
                </button>

                {active && selected ? (
                  <div className="trade-detail">
                    <p>{selected.chokepoint.note}.</p>

                    <dl>
                      <div>
                        <dt>Conflict reports within {STRESS_RADIUS_KM} km</dt>
                        <dd>{selected.eventCount}</dd>
                      </div>
                      <div>
                        <dt>Tracked vessels within {VESSEL_RADIUS_KM} km</dt>
                        <dd>{selected.vesselCount > 0 ? selected.vesselCount : 'no live AIS'}</dd>
                      </div>
                    </dl>

                    <div className="trade-detail-label">Lanes through here</div>
                    <ul className="trade-detail-lanes">
                      {selected.routes.map((route) => (
                        <li key={route.id}>
                          <i style={{ background: COMMODITY_BY_ID[route.commodity].color }} />
                          {COMMODITY_BY_ID[route.commodity].label}: {route.from} → {route.to}
                        </li>
                      ))}
                    </ul>

                    {selected.events.length > 0 ? (
                      <>
                        <div className="trade-detail-label">Nearest reports</div>
                        <ul className="trade-detail-events">
                          {selected.events.map((event, index) => (
                            <li key={`${event.title}-${index}`}>
                              <button type="button" onClick={() => onFlyTo({ lat: event.lat, lng: event.lng, zoom: 7 })}>
                                <span>{event.title}</span>
                                <small>{Math.round(event.km)} km</small>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}

                    <div className="trade-detail-label">Related headlines</div>
                    <HeadlineList
                      headlines={relatedHeadlines(headlines, CHOKEPOINT_KEYWORDS[selected.chokepoint.id] ?? [selected.chokepoint.name])}
                      emptyText="No loaded headline mentions this area."
                    />

                    <LiveVideoSection query={`${selected.chokepoint.name} live`} context={selected.chokepoint.name} />

                    <button
                      type="button"
                      className="trade-detail-action"
                      onClick={() =>
                        onOpenOps({
                          lat: selected.chokepoint.lat,
                          lng: selected.chokepoint.lng,
                          radiusKm: 150,
                          label: selected.chokepoint.name,
                        })
                      }
                    >
                      Full operational picture →
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="trade-footnote">
          Status counts live conflict reports near each chokepoint: 1 or more is watch, 5 or more is disrupted. Lanes
          through a disrupted chokepoint turn red on the map. Lanes are indicative, not ship tracks.
        </p>
      </section>
    </div>
  );
}
