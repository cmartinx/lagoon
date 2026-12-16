import { create } from 'zustand';

export interface NowPlaying {
  videoId: string;
  title: string;
  channel: string;
  context: string;
}

interface LiveVideoState {
  nowPlaying: NowPlaying | null;
  play: (video: NowPlaying) => void;
  close: () => void;
}

// Which live stream, if any, is open in the docked player. Shared so any panel can start one.
export const useLiveVideo = create<LiveVideoState>((set) => ({
  nowPlaying: null,
  play: (nowPlaying) => set({ nowPlaying }),
  close: () => set({ nowPlaying: null }),
}));

export function youtubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=1&playsinline=1`;
}
