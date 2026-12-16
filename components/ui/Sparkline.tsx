export function Sparkline({ series, color }: { series: number[]; color: string }) {
  if (series.length < 2) return <span className="trade-spark-empty" />;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const points = series
    .map((value, index) => `${((index / (series.length - 1)) * 72).toFixed(1)},${(20 - ((value - min) / span) * 18 - 1).toFixed(1)}`)
    .join(' ');
  return (
    <svg className="trade-spark" viewBox="0 0 72 20" aria-hidden="true">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}
