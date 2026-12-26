/** The footer controls the active player (WebView on desktop, Media3 on Android). */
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
  syncNativePlaying?: (playing: boolean) => void;
}
