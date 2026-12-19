// Discovery from the command line.
//   npm run discover -- weather            load or top up weather history for every city
//   npm run discover -- weather --source=noaa   force NOAA station data (US cities only)
//   npm run discover -- scan               run the search and print what survives
// The scan reads only what is already in the store; run the backfill first for prices.

import { closeDb, dbPath } from '@/lib/research/db';
import { CRITERION_ORDER } from '@/lib/research/discovery';
import { getCriteria, getHoldoutLock, runScan } from '@/lib/research/discovery-store';
import { CITIES, WEATHER_SOURCE_LABELS, refreshCityWeather, type WeatherSource } from '@/lib/research/weather';

const command = process.argv[2];
const argValue = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];

async function weather() {
  const forced = argValue('source');
  const sources: WeatherSource[] | undefined = forced === 'noaa' ? ['noaa-ghcn'] : forced === 'open-meteo' ? ['open-meteo'] : undefined;
  const years = Number(argValue('years') ?? 8) || 8;
  for (const city of CITIES) {
    const row = await refreshCityWeather(city, { years, sources });
    const status = row.error ? `FAILED (${row.error})` : `${row.days} days ${row.from} → ${row.to} from ${row.source ? WEATHER_SOURCE_LABELS[row.source] : '?'}`;
    console.log(`  ${city.label.padEnd(12)} ${status}`);
  }
}

function scan() {
  const started = Date.now();
  const result = runScan();
  if (typeof result === 'string') {
    console.log(result);
    return;
  }
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
  const lock = getHoldoutLock();
  console.log(`Discovery ${result.discoveryFrom} → ${result.discoveryTo}; holdout sealed from ${lock?.start}. Took ${((Date.now() - started) / 1000).toFixed(1)}s.`);
  console.log(`Weather: ${result.cities.join(', ') || 'none loaded'}. Outcomes: ${result.outcomes}. Conditions: ${result.conditions}.`);
  console.log(`Tested ${result.tested.toLocaleString()} combinations.`);
  console.log(`  look significant alone (p < 0.05): ${result.lookSignificant.toLocaleString()}   shuffled noise makes ${median(result.noise.lookSignificant).toLocaleString()} (median of ${result.noise.runs} runs)`);
  console.log(`  clear the false-discovery cut:     ${result.clearFalseDiscovery.toLocaleString()}   shuffled noise makes ${median(result.noise.clearFalseDiscovery).toLocaleString()}`);
  console.log(`  beat the noise bar (strength > ${result.noise.bar.toFixed(2)}):   ${result.beatNoise}`);
  console.log(`  pass every check but the holdout:  ${result.candidates}`);
  console.log(`  valid:                             ${result.valid}`);
  for (const note of result.notes) console.log(`  note: ${note}`);
  const criteria = getCriteria();
  console.log('\nStrongest findings and their scorecards:');
  for (const finding of result.findings.slice(0, Number(argValue('top') ?? 12))) {
    const marks = CRITERION_ORDER.map((id) => {
      const check = finding.checks.find((item) => item.id === id)!;
      return `${check.status === 'pass' ? '✓' : check.status === 'fail' ? (criteria.required[id] ? '✗' : '!') : check.status === 'pending' ? '?' : '–'}${id}`;
    }).join(' ');
    const size = finding.measure === 'range' ? `${finding.mean.toFixed(2)}x its usual move` : finding.outcomeKind === 'price' ? `${(finding.mean * 100).toFixed(2)}%` : `${(finding.mean * 100).toFixed(2)} pts`;
    console.log(`  [${finding.verdict.padEnd(9)}] ${finding.conditionText} → ${finding.outcomeLabel}, ${finding.window}: ${size} avg over ${finding.n} days, strength ${Math.abs(finding.z).toFixed(1)}, q ${finding.q.toFixed(3)}`);
    console.log(`              ${marks}`);
  }
}

async function main() {
  console.log(`Store: ${dbPath()}`);
  if (command === 'weather') await weather();
  else if (command === 'scan') scan();
  else console.log('Usage: npm run discover -- weather | scan');
  closeDb();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
