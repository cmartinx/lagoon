import { ImageResponse } from 'next/og';

export const size = {
  width: 64,
  height: 64,
};

export const contentType = 'image/png';

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0a0a0a',
          color: '#34d399',
          borderRadius: 14,
          border: '2px solid #262626',
          fontFamily: 'monospace',
          fontWeight: 700,
          fontSize: 40,
        }}
      >
        L
      </div>
    ),
    {
      ...size,
    },
  );
}
