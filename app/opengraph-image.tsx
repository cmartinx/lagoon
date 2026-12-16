import { ImageResponse } from 'next/og';

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: 'linear-gradient(120deg,#0a0a0a 0%,#111827 65%,#083344 100%)',
          color: '#e4e4e7',
          display: 'flex',
          flexDirection: 'column',
          padding: 48,
          fontFamily: 'monospace',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            display: 'flex',
            width: '100%',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', fontSize: 56, letterSpacing: 8, fontWeight: 700, color: '#34d399' }}>
            LAGOON
          </div>
          <div style={{ display: 'flex', fontSize: 18, color: '#a1a1aa' }}>GLOBAL INTELLIGENCE PLATFORM</div>
        </div>

        <div
          style={{
            marginTop: 40,
            border: '1px solid rgba(255,255,255,0.14)',
            background: 'rgba(10, 10, 10,0.65)',
            display: 'flex',
            width: '100%',
            gap: 24,
            flex: 1,
            padding: 20,
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              flex: 2,
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(52, 211, 153,0.08)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div style={{ display: 'flex', padding: 12, color: '#6ee7b7', fontSize: 20 }}>MAP OVERLAY: LIVE</div>
            <div style={{ display: 'flex', padding: 12, color: '#cbd5e1', fontSize: 16 }}>
              Conflicts | Quakes | Fires | Flights | Canary Signals
            </div>
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                border: '1px solid rgba(255,255,255,0.12)',
                padding: 12,
                background: 'rgba(239,68,68,0.14)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div style={{ display: 'flex', fontSize: 16, color: '#fca5a5' }}>CANARY GRID</div>
              <div style={{ display: 'flex', fontSize: 32, color: '#f87171', marginTop: 8 }}>ORANGE</div>
            </div>

            <div
              style={{
                border: '1px solid rgba(255,255,255,0.12)',
                padding: 12,
                background: 'rgba(15,23,42,0.65)',
                display: 'flex',
              }}
            >
              <div style={{ display: 'flex', fontSize: 14, color: '#a1a1aa' }}>Signal from the noise.</div>
            </div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
