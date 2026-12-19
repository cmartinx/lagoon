// Checks for the contract linker: reading a contract's rules, and scoring events, headlines and
// cameras against them. Fixtures only; nothing here touches the network.  Run: npm run test:contracts
import assert from 'node:assert/strict';

import { findPlaces } from '@/lib/contracts/gazetteer';
import { buildProfile, findThreshold, resolutionCriterion } from '@/lib/contracts/profile';
import { scoreCamera, scoreEvent, scoreHeadline, type EventItem } from '@/lib/contracts/score';
import { newsQuery } from '@/lib/contracts/evidence';

const NOW = Date.parse('2026-12-19T06:00:00Z');
const at = (iso: string) => Date.parse(iso);
let passed = 0;
function check(name: string, run: () => void) {
  run();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const quake = (title: string, lat: number, lng: number, magnitude: number, time = '2026-12-18T12:00:00Z'): EventItem => ({ id: `earthquakes:${title}`, layer: 'earthquakes', title, lat, lng, magnitude, time: at(time) });

const JAPAN = buildProfile({
  question: 'Will a 6.0+ magnitude earthquake occur in Japan this month?',
  rules:
    'This market resolves to "Yes" if the United States Geological Survey (USGS) reports an earthquake with a preferred magnitude of 6.0+ attributed to the listed country, with an origin time between December 1, 2026 and December 31, 2026. The resolution source is USGS. Earthquakes in Taiwan will not count.',
  opensAt: at('2026-12-01T00:00:00Z'),
  closesAt: at('2027-01-04T00:00:00Z'),
});

check('rules: the sentence that says what resolves YES is the criterion, and exclusions are not', () => {
  assert.match(JAPAN.criterion, /preferred magnitude of 6\.0\+/);
  assert.doesNotMatch(JAPAN.criterion, /Taiwan/);
  assert.deepEqual(JAPAN.places.map((entry) => entry.place.name), ['Japan'], 'a place named only in an exclusion is not what the contract is about');
  assert.equal(JAPAN.threshold?.value, 6);
  assert.equal(resolutionCriterion('If the highest magnitude is 7.2 or higher, then the market resolves to Yes. Kalshi may close early.'), 'If the highest magnitude is 7.2 or higher, then the market resolves to Yes.');
});

check('thresholds: magnitude bars in the wordings both venues use', () => {
  assert.equal(findThreshold('Magnitude of at least 7.2')?.value, 7.2);
  assert.equal(findThreshold('Will there be 0 earthquakes of 6.5 or above magnitude worldwide?')?.value, 6.5);
  assert.equal(findThreshold('8.0 magnitude earthquake in Japan before 2030?')?.value, 8);
  const price = findThreshold('Will the price of Bitcoin be above $46,000 on December 19?');
  assert.deepEqual([price?.kind, price?.value, price?.direction], ['price', 46000, 'above']);
});

check('places: longest name wins, ambiguous names need a capital', () => {
  assert.deepEqual(findPlaces('tension in the South China Sea').map((hit) => hit.place.id), ['south-china-sea']);
  assert.deepEqual(findPlaces('Will Jordan Peterson win? and a turkey dinner for us').map((hit) => hit.place.name), ['Jordan']);
  assert.equal(findPlaces('good for us all').length, 0);
});

check('events: right kind, right place, over the bar ranks as on the test', () => {
  const hit = scoreEvent(JAPAN, quake('M7.1 East of Hokkaido, Japan', 42.9, 146.1, 7.1), NOW)!;
  assert.equal(hit.tier, 'criterion');
  assert.ok(hit.score >= 80, `score ${hit.score}`);
  assert.ok(hit.reasons.some((reason) => /meets the 6\.0/.test(reason.text)));
});

check('events: right kind, wrong place is dropped', () => {
  assert.equal(scoreEvent(JAPAN, quake('M7.4 Central Chile', -33.4, -70.6, 7.4), NOW), null);
});

check('events: under the bar is context at most, far under is dropped, a near miss says to watch', () => {
  const under = scoreEvent(JAPAN, quake('M5.4 off Fukushima, Japan', 37.4, 141.6, 5.4), NOW)!;
  assert.equal(under.tier, 'context');
  assert.equal(scoreEvent(JAPAN, quake('M3.1 Nagano, Japan', 36.6, 138.2, 3.1), NOW), null);
  const near = scoreEvent(JAPAN, quake('M5.9 Miyagi, Japan', 38.3, 141.0, 5.9), NOW)!;
  assert.ok(near.reasons.some((reason) => /revises magnitudes/.test(reason.text)));
  assert.notEqual(near.tier, 'criterion');
});

check('events: after the close cannot count; before the open is marked down', () => {
  assert.equal(scoreEvent(JAPAN, quake('M7.0 Japan', 38, 141, 7, '2027-02-01T00:00:00Z'), at('2027-02-02T00:00:00Z')), null);
  const early = scoreEvent(JAPAN, quake('M7.0 Japan', 38, 141, 7, '2026-11-20T00:00:00Z'), NOW)!;
  assert.notEqual(early.tier, 'criterion');
});

check('events: with no bar readable, small quakes do not flood a worldwide contract', () => {
  const world = buildProfile({ question: 'Strongest earthquake worldwide this year?' });
  assert.equal(scoreEvent(world, quake('M1.2 Anza, CA', 33.5, -116.6, 1.2), NOW), null);
  assert.ok(scoreEvent(world, quake('M6.8 Vanuatu', -16, 167, 6.8), NOW));
});

const HORMUZ = buildProfile({
  question: 'Strait of Hormuz effectively closed by January 31?',
  rules: 'This market will resolve to "Yes" if Iran closes the Strait of Hormuz to commercial shipping, by blockade or by seizing tankers, before January 31, 2027. The resolution source will be a consensus of credible reporting.',
  closesAt: at('2027-01-31T00:00:00Z'),
});

check('events: a conflict report at the strait is on the test; the same report in Ukraine is not shown', () => {
  const near: EventItem = { id: 'c1', layer: 'gdelt-conflict', title: 'Naval clash reported', lat: 26.6, lng: 56.3, magnitude: null, time: at('2026-12-18T00:00:00Z') };
  const far: EventItem = { ...near, id: 'c2', lat: 48.5, lng: 37.9 };
  assert.equal(scoreEvent(HORMUZ, near, NOW)?.tier, 'criterion');
  assert.equal(scoreEvent(HORMUZ, far, NOW), null);
});

check('events: an unrelated kind of event at the same place is context only', () => {
  const tremor = scoreEvent(HORMUZ, quake('M5.6 southern Iran', 27.0, 56.0, 5.6), NOW);
  assert.ok(tremor === null || tremor.tier === 'context');
});

const headline = (title: string, time = '2026-12-18T20:00:00Z') => ({ id: title, title, source: 'test', time: at(time) });

check('headlines: subject plus test ranks high; subject alone is background; test alone is dropped', () => {
  const both = scoreHeadline(HORMUZ, headline('Iran seizes second tanker as Hormuz blockade fears grow'), NOW)!;
  const subject = scoreHeadline(HORMUZ, headline('Iran names new culture minister'), NOW)!;
  const testOnly = scoreHeadline(HORMUZ, headline('Tanker blockade at Danish strait ends after shipping talks'), NOW);
  assert.ok(both.score >= 70 && both.tier !== 'context', `both ${both.score}`);
  assert.equal(subject.tier, 'context');
  assert.ok(subject.score < 50);
  assert.equal(testOnly, null, 'the right verbs about somewhere else are not about this contract');
  assert.ok(both.reasons.some((reason) => /tanker/.test(reason.text)), 'the reason names the words that matched');
});

check('headlines: a contract with no names needs two words of its subject', () => {
  const fed = buildProfile({ question: 'Will the Fed cut rates in January?' });
  assert.equal(fed.actors.length, 0, 'the subject of the contract is not an actor');
  assert.ok(scoreHeadline(fed, headline('Powell signals Fed rate cut is on the table'), NOW));
  assert.equal(scoreHeadline(fed, headline('Fed up: commuters protest fare rise'), NOW), null);
});

check('headlines: a person is matched by surname', () => {
  const run = buildProfile({ question: 'Will Abdul El-Sayed announce a 2028 presidential run?' });
  assert.deepEqual(run.actors, ['Abdul El-Sayed']);
  assert.ok(scoreHeadline(run, headline('El-Sayed says presidential run announcement is coming'), NOW)!.score >= 60);
  assert.equal(scoreHeadline(run, headline('Governor announces presidential run'), NOW), null);
});

check('cameras: only for a specific place, scored by distance, never on the test', () => {
  const snow = buildProfile({ question: 'Will it snow in New York City on Christmas?' });
  const close = scoreCamera(snow, { id: 'a', name: 'FDR Drive', lat: 40.75, lng: -73.97, source: 'NY' })!;
  const far = scoreCamera(snow, { id: 'b', name: 'Buffalo', lat: 42.89, lng: -78.88, source: 'NY' });
  assert.ok(close.score >= 55 && close.tier !== 'criterion');
  assert.match(close.reasons.map((reason) => reason.text).join(' '), /New York City/);
  assert.equal(far, null);
  assert.equal(scoreCamera(JAPAN, { id: 'c', name: 'Tokyo', lat: 35.68, lng: 139.69, source: 'JP' }), null, 'a country is too vague for a camera');
  const strait = scoreCamera(HORMUZ, { id: 'd', name: 'Port', lat: 26.6, lng: 56.2, source: 'x' })!;
  assert.equal(strait.tier, 'context');
});

check('news search: built from who or where plus the test, and skipped when there is nothing to go on', () => {
  assert.match(newsQuery(HORMUZ)!, /"Strait of Hormuz"/);
  assert.equal(buildProfile({ question: 'Who will be the next Secretary of the Army? Will Brent Ingraham be next?' }).concepts.some((entry) => entry.concept.id === 'oil'), false, 'a man called Brent is not crude oil');
});

console.log(`\n${passed} checks passed`);
