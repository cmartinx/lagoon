'use client';

interface IntelFileData {
  id: string;
  title: string;
  source: string;
  timestamp: string;
  description: string;
  lat?: number;
  lng?: number;
}

interface IntelFileContentProps {
  data: IntelFileData | null;
  onOpenOps?: () => void;
}

function formatDTG(timestamp: string): string {
  const d = new Date(timestamp);
  const day = d.getUTCDate().toString().padStart(2, '0');
  const hours = d.getUTCHours().toString().padStart(2, '0');
  const mins = d.getUTCMinutes().toString().padStart(2, '0');
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${day}${hours}${mins}Z ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function IntelFileContent({ data, onOpenOps }: IntelFileContentProps) {
  if (!data) {
    return <div className="p-4 text-xs text-text-secondary">No intel file selected.</div>;
  }

  return (
    <div className="intel-body">
      <div className="intel-field">
        <span className="intel-label">SUBJECT</span>
        <span className="intel-value">{data.title}</span>
      </div>

      <div className="intel-field">
        <span className="intel-label">DTG</span>
        <span className="intel-value">{formatDTG(data.timestamp)}</span>
      </div>

      <div className="intel-field">
        <span className="intel-label">SOURCE</span>
        <span className="intel-value">{data.source}</span>
      </div>

      <div className="intel-field">
        <span className="intel-label">COORDINATES</span>
        <span className="intel-value">
          {typeof data.lat === 'number' && typeof data.lng === 'number'
            ? `${data.lat.toFixed(4)}°, ${data.lng.toFixed(4)}°`
            : 'Unavailable'}
        </span>
      </div>

      <div className="intel-divider" />

      <div className="intel-field">
        <span className="intel-label">ASSESSMENT</span>
        <span className="intel-value intel-body-text">{data.description}</span>
      </div>

      {onOpenOps ? (
        <button type="button" className="mt-3 border border-emerald-500/30 px-2 py-1 text-[10px] uppercase tracking-wider text-emerald-300" onClick={onOpenOps}>
          View Full Operational Picture →
        </button>
      ) : null}
    </div>
  );
}
