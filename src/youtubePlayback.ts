/** The footer controls the existing video element; it never opens a second stream. */
export interface YouTubePlaybackState {
  id: string;
  title: string;
  artist: string;
  image: string;
  playing: boolean;
  duration: number;
  live: boolean;
  volume: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

export interface YouTubePlaybackControls {
  toggle: () => void;
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  previous: () => void;
  next: () => void;
  restore: () => void;
}
