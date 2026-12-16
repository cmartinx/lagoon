'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

interface AudioPlayerProps {
  feedName: string;
  location: string;
  listeners?: number;
  streamUrl: string;
  type: 'scanner' | 'atc';
  onClose: () => void;
}

export function AudioPlayer({ feedName, location, listeners, streamUrl, type, onClose }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.src = streamUrl;
    audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => setPlaying(false));

    return () => {
      audio.pause();
      audio.src = '';
    };
  }, [streamUrl]);

  const subtitle = useMemo(() => `${type.toUpperCase()} · ${location}`, [location, type]);

  return (
    <div className="audio-player">
      <button
        type="button"
        className="audio-play-btn"
        onClick={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (audio.paused) {
            void audio.play();
            setPlaying(true);
          } else {
            audio.pause();
            setPlaying(false);
          }
        }}
      >
        {playing ? '⏸' : '▶'}
      </button>

      <div className="audio-info">
        <span className="audio-name">{feedName}</span>
        <span className="audio-location">{subtitle}</span>
      </div>

      {typeof listeners === 'number' ? <span className="audio-listeners">{listeners} 👤</span> : null}

      <button type="button" className="audio-close" onClick={onClose}>
        ✕
      </button>

      <audio ref={audioRef} />
    </div>
  );
}
