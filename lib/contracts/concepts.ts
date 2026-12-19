// What a contract can be about, and which Lagoon inputs bear on each kind of question.
//
// This is an editorial table, not a model. For each concept it says which event layers are the thing the
// rules measure ("measures"), which only plausibly push the odds ("drives"), which instruments settle
// the contract or merely move with it, and which words in a headline show the headline is about the
// resolution test rather than just the same place.

export interface Concept {
  id: string;
  label: string;
  // Found in the question or in the sentence of the rules that says what resolves YES.
  match: RegExp;
  exclude?: RegExp;
  // Event layers whose events are the kind of thing the rules count.
  measures: string[];
  // Event layers that could push the odds without being what the rules count.
  drives: string[];
  // Instruments whose price is the settlement value (only for price-threshold contracts).
  settlesOn?: string[];
  // Instruments that tend to move with this kind of event. Context only.
  movesWith: string[];
  // News-coverage and social topic ids (lib/research/topics.ts) that track this.
  topics: string[];
  // Public data stream ids that are inputs to the outcome.
  streams: string[];
  // Words that mark a headline as being about the resolution test.
  newsTerms: string[];
  // A camera can show the thing being measured (weather), not just the place.
  camerasShowIt?: boolean;
  // The contract is a chokepoint or shipping question, so chokepoint status applies.
  chokepoints?: boolean;
}

const CONFLICT = ['conflicts', 'gdelt-conflict'];

export const CONCEPTS: Concept[] = [
  {
    id: 'earthquake',
    label: 'Earthquake',
    match: /\b(earthquakes?|quakes?|seismic|richter|megaquake|tsunami)\b/i,
    measures: ['earthquakes'],
    drives: ['gdacs-disasters', 'gdelt-disaster'],
    movesWith: [],
    topics: ['earthquake'],
    streams: [],
    newsTerms: ['earthquake', 'quake', 'magnitude', 'tsunami', 'aftershock', 'usgs'],
  },
  {
    id: 'volcano',
    label: 'Volcanic eruption',
    match: /\b(volcano|volcanic|erupt(s|ion|ions|ed)?|lava)\b/i,
    measures: ['volcanoes'],
    drives: ['earthquakes', 'gdacs-disasters'],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['volcano', 'eruption', 'erupts', 'lava', 'ash'],
  },
  {
    id: 'storm',
    label: 'Hurricane or storm',
    match: /\b(hurricanes?|typhoons?|cyclones?|tropical storm|landfall|named storm|tornado(es)?)\b/i,
    measures: ['weather-alerts', 'gdacs-disasters'],
    drives: ['gdelt-disaster'],
    movesWith: ['henry-hub'],
    topics: [],
    streams: [],
    newsTerms: ['hurricane', 'typhoon', 'cyclone', 'landfall', 'tropical storm', 'category', 'tornado'],
    camerasShowIt: true,
  },
  {
    id: 'weather',
    label: 'Local weather',
    match: /\b(temperature|snow(fall)?|rain(fall)?|inches of|degrees|heat wave|°f|°c|high temp|low temp)\b/i,
    exclude: /\b(rate|fed|inflation|global temperature)\b/i,
    measures: ['weather-alerts'],
    drives: [],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['snow', 'snowfall', 'rain', 'temperature', 'heat', 'forecast', 'storm', 'weather'],
    camerasShowIt: true,
  },
  {
    id: 'wildfire',
    label: 'Wildfire',
    match: /\b(wildfires?|acres burned|fire season)\b/i,
    measures: ['fires'],
    drives: ['weather-alerts'],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['wildfire', 'fire', 'evacuation', 'acres', 'containment'],
    camerasShowIt: true,
  },
  {
    id: 'chokepoint',
    label: 'Shipping chokepoint',
    match: /\b(strait|canal|shipping|tankers?|blockade|chokepoint|maritime|vessels?|houthi|red sea)\b/i,
    exclude: /\b(shipping (cost|fee)s?|free shipping)\b/i,
    measures: [...CONFLICT, 'chokepoint-news', 'chokepoint-status'],
    drives: ['gdelt-unrest', 'gdelt-breaking'],
    movesWith: ['brent', 'wti', 'ttf'],
    topics: ['hormuz', 'red-sea', 'suez', 'malacca', 'panama', 'black-sea', 'taiwan-strait'],
    streams: [],
    newsTerms: ['strait', 'tanker', 'shipping', 'blockade', 'closure', 'closed', 'seized', 'vessel', 'transit', 'navy', 'mines'],
    chokepoints: true,
  },
  {
    id: 'conflict',
    label: 'War, strikes and ceasefires',
    match: /\b(ceasefire|cease-fire|truce|peace (deal|agreement|treaty)|invad(e|es|ed)|invasion|military (strike|action|operation)|air ?strikes?|strikes? (on|against)|attacks? (on|against)|missiles?|war\b|troops|annex(es|ed|ation)?|blockade|regime change|coup|declare war|nuclear (weapon|test|strike))/i,
    exclude: /\b(box office|star wars|trade war|price war|console war|culture war|labor strike|workers? strike|strike (ends|vote)|writers)\b/i,
    measures: CONFLICT,
    drives: ['gdelt-unrest', 'gdelt-breaking', 'jamming', 'internet-outages'],
    movesWith: ['gold', 'vix', 'brent', 'defense-equities'],
    topics: ['missile-strike', 'sanctions'],
    streams: [],
    newsTerms: [
      'ceasefire', 'truce', 'peace', 'talks', 'strike', 'strikes', 'airstrike', 'missile', 'drone', 'invasion', 'invade', 'troops',
      'attack', 'offensive', 'killed', 'war', 'negotiations', 'deal', 'coup', 'nuclear',
    ],
  },
  {
    id: 'unrest',
    label: 'Protest and unrest',
    match: /\b(protests?|riots?|unrest|martial law|state of emergency|impeach(ed|ment)?|resign(s|ation)?|ousted|removed from office)\b/i,
    measures: ['gdelt-unrest'],
    drives: [...CONFLICT, 'internet-outages'],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['protest', 'protests', 'riot', 'unrest', 'martial law', 'emergency', 'impeach', 'resign', 'resigns', 'ousted', 'crackdown'],
  },
  {
    id: 'outbreak',
    label: 'Disease outbreak',
    match: /\b(outbreak|pandemic|epidemic|measles|bird flu|h5n1|mpox|ebola|covid|polio|cases of|who declares?|public health emergency)\b/i,
    measures: ['outbreaks'],
    drives: [],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['outbreak', 'cases', 'measles', 'h5n1', 'bird flu', 'mpox', 'ebola', 'pandemic', 'cdc', 'who'],
  },
  {
    id: 'internet',
    label: 'Internet shutdown',
    match: /\b(internet (shutdown|outage|blackout)|social media ban|block(s|ed)? (x|twitter|telegram|whatsapp|tiktok))\b/i,
    measures: ['internet-outages'],
    drives: ['gdelt-unrest'],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['internet', 'shutdown', 'blackout', 'outage', 'blocked', 'ban'],
  },
  {
    id: 'oil',
    label: 'Oil price',
    match: /\b(crude|wti|brent crude|brent oil|opec\+?)\b|\bbrent\b.*(\$|price|barrel|settle)|\boil\b.*(\$|price|barrel|settle|close)|\b(gas(oline)? prices?)\b/i,
    measures: [],
    drives: [...CONFLICT, 'chokepoint-news', 'chokepoint-status'],
    settlesOn: ['wti', 'brent'],
    movesWith: ['energy-equities'],
    topics: ['oil-supply', 'hormuz', 'red-sea', 'sanctions'],
    streams: ['eia:WCESTUS1', 'cot:067651'],
    newsTerms: ['oil', 'crude', 'opec', 'barrel', 'brent', 'wti', 'supply', 'output', 'inventories', 'sanctions'],
    chokepoints: true,
  },
  {
    id: 'natgas',
    label: 'Natural gas price',
    match: /\b(natural gas|natgas|henry hub|lng|ttf)\b/i,
    measures: [],
    drives: ['weather-alerts', ...CONFLICT],
    settlesOn: ['henry-hub', 'ttf'],
    movesWith: [],
    topics: ['lng'],
    streams: ['eia:NW2_EPG0_SWO_R48_BCF', 'cot:023651'],
    newsTerms: ['natural gas', 'lng', 'pipeline', 'storage', 'henry hub'],
  },
  {
    id: 'gold',
    label: 'Gold price',
    match: /\bgold\b.*(\$|price|ounce|settle|close|above|below|hit)|\bprice of gold\b/i,
    exclude: /\b(gold medal|golden|gold cup|gold glove)\b/i,
    measures: [],
    drives: CONFLICT,
    settlesOn: ['gold'],
    movesWith: ['dxy', 'vix'],
    topics: [],
    streams: ['fred:DFII10', 'cot:088691'],
    newsTerms: ['gold', 'bullion', 'ounce', 'safe haven'],
  },
  {
    id: 'grain',
    label: 'Grain prices',
    match: /\b(wheat|corn|soybeans?|grain)\b.*(\$|price|bushel|settle|close|above|below)/i,
    measures: [],
    drives: ['weather-alerts', ...CONFLICT],
    settlesOn: ['wheat', 'corn', 'soybeans'],
    movesWith: [],
    topics: ['drought', 'black-sea'],
    streams: [],
    newsTerms: ['wheat', 'corn', 'soybean', 'grain', 'harvest', 'drought', 'export'],
  },
  {
    id: 'bitcoin',
    label: 'Bitcoin price',
    match: /\b(bitcoin|btc)\b/i,
    measures: [],
    drives: [],
    settlesOn: ['bitcoin'],
    movesWith: ['spx', 'dxy'],
    topics: [],
    streams: ['cot:133741'],
    newsTerms: ['bitcoin', 'btc', 'crypto', 'etf', 'halving'],
  },
  {
    id: 'ether',
    label: 'Ether price',
    match: /\b(ethereum|ether|eth)\b/i,
    exclude: /\bwhether\b/i,
    measures: [],
    drives: [],
    settlesOn: ['ether'],
    movesWith: ['bitcoin'],
    topics: [],
    streams: [],
    newsTerms: ['ethereum', 'ether', 'eth', 'crypto'],
  },
  {
    id: 'equities',
    label: 'Stock index level',
    match: /\b(s&p ?500|s&p|spx|nasdaq|dow jones|stock market|bear market)\b/i,
    measures: [],
    drives: [],
    settlesOn: ['spx'],
    movesWith: ['vix', 'dxy'],
    topics: ['tariffs'],
    streams: ['fred:DGS10', 'fred:BAMLH0A0HYM2', 'cot:13874A'],
    newsTerms: ['s&p', 'stocks', 'wall street', 'nasdaq', 'selloff', 'rally', 'record high'],
  },
  {
    id: 'fed',
    label: 'Fed policy',
    match: /\b(fed|fomc|federal reserve|powell)\b|\b(rate cut|rate hike|interest rates?|fed funds|basis points|bps)\b/i,
    measures: [],
    drives: [],
    movesWith: ['spx', 'dxy', 'gold'],
    topics: [],
    streams: ['fred:DGS3MO', 'fred:DGS2', 'fred:SOFR', 'fred:T10Y2Y'],
    newsTerms: ['fed', 'fomc', 'powell', 'rate cut', 'rate hike', 'interest rates', 'basis points', 'federal reserve'],
  },
  {
    id: 'inflation',
    label: 'Inflation',
    match: /\b(inflation|cpi|pce|consumer prices?)\b/i,
    measures: [],
    drives: [],
    movesWith: ['gold', 'dxy'],
    topics: ['tariffs'],
    streams: ['fred:T10YIE', 'fred:DGS2'],
    newsTerms: ['inflation', 'cpi', 'pce', 'consumer prices', 'bls'],
  },
  {
    id: 'recession',
    label: 'Growth and recession',
    match: /\b(recession|gdp|unemployment|jobless|payrolls|jobs report)\b/i,
    measures: [],
    drives: [],
    movesWith: ['spx', 'vix'],
    topics: [],
    streams: ['fred:ICSA', 'fred:T10Y2Y', 'fred:BAMLH0A0HYM2'],
    newsTerms: ['recession', 'gdp', 'unemployment', 'jobless', 'payrolls', 'jobs report', 'nber'],
  },
  {
    id: 'tariffs',
    label: 'Tariffs and sanctions',
    match: /\b(tariffs?|trade deal|trade war|sanctions?|export controls?|embargo)\b/i,
    measures: [],
    drives: [],
    movesWith: ['spx', 'dxy', 'copper'],
    topics: ['tariffs', 'sanctions'],
    streams: [],
    newsTerms: ['tariff', 'tariffs', 'trade deal', 'sanctions', 'embargo', 'export controls', 'duties'],
  },
  {
    id: 'shutdown',
    label: 'US fiscal standoff',
    match: /\b(government shutdown|debt ceiling|debt limit|continuing resolution|default on)\b/i,
    measures: [],
    drives: [],
    movesWith: ['spx', 'vix'],
    topics: [],
    streams: ['treasury:tga', 'fred:DGS2'],
    newsTerms: ['shutdown', 'debt ceiling', 'debt limit', 'continuing resolution', 'appropriations', 'funding bill'],
  },
  {
    id: 'nuclear',
    label: 'Nuclear incident',
    match: /\b(nuclear (accident|incident|plant|facility|meltdown)|radiation|reactor)\b/i,
    measures: ['radiation'],
    drives: [...CONFLICT, 'earthquakes'],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['nuclear', 'reactor', 'radiation', 'iaea', 'meltdown'],
  },
  {
    id: 'aviation',
    label: 'Flights and airspace',
    match: /\b(airspace|flights? (cancell?ed|delays?)|ground stop|airport (closure|closed)|no-fly)\b/i,
    measures: ['faa'],
    drives: ['weather-alerts', 'jamming', ...CONFLICT],
    movesWith: [],
    topics: [],
    streams: [],
    newsTerms: ['airspace', 'flights', 'airport', 'ground stop', 'cancelled', 'faa'],
    camerasShowIt: true,
  },
];

export const CONCEPT_BY_ID = new Map(CONCEPTS.map((concept) => [concept.id, concept]));

export function findConcepts(text: string): Array<{ concept: Concept; matched: string }> {
  const out: Array<{ concept: Concept; matched: string }> = [];
  for (const concept of CONCEPTS) {
    const hit = concept.match.exec(text);
    if (!hit || concept.exclude?.test(text)) continue;
    out.push({ concept, matched: hit[0].trim() });
  }
  return out;
}
