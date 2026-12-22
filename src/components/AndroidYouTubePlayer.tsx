import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { ArrowLeft, Maximize2, Pause, Play, X } from "lucide-react";
import { backend, backendMessage, type NativePlayerState, type YtVideo } from "../backend";
import { youtubeTimeStore } from "../playbackTime";
import type { YouTubePlaybackControls, YouTubePlaybackState } from "../youtubePlayback";

/** Android's service owns media; this card and the footer are controllers only. */
export function AndroidYouTubePlayer(props: {
  video: YtVideo;
  title: string;
  channelName: string;
  minimized: boolean;
  pauseSignal: number;
  controlRef: MutableRefObject<YouTubePlaybackControls | null>;
  onPlaybackChange?: (state: YouTubePlaybackState | null) => void;
  onBack: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onExpand: () => void;
  upNext: YtVideo[];
  hasPreviousVideo: boolean;
  onPreviousVideo: () => void;
  onSelectVideo: (video: YtVideo) => void;
  onNotify: (message: string) => void;
}) {
  const latest = useRef(props);
  latest.current = props;
  const id = `yt:${props.video.id}`;
  const [state, setState] = useState<NativePlayerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const lastPauseSignal = useRef(props.pauseSignal);
  const stateRef = useRef(state);
  stateRef.current = state;
  const control = (command: string, payload: object = {}) => {
    void backend.player("video_control", { id, command, ...payload }).catch(err => latest.current.onNotify(backendMessage(err)));
  };
  const show = () => { latest.current.onExpand(); control("show"); };
  props.controlRef.current = {
    play: () => control("play"), pause: () => control("pause"),
    toggle: () => control(stateRef.current?.playing ? "pause" : "play"),
    seek: position => control("seek", { position }),
    setVolume: volume => control("volume", { volume }),
    previous: () => latest.current.onPreviousVideo(),
    next: () => { const next = latest.current.upNext[0]; if (next) latest.current.onSelectVideo(next); },
    restore: show,
  };

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true); setError(""); setState(null);
    youtubeTimeStore.setTime(0, latest.current.video.duration || 0);
    async function poll() {
      try {
        const next = await backend.player("state");
        if (disposed) return;
        if (next.id === id && next.source === "youtube-video") {
          setState(next);
          youtubeTimeStore.setTime(next.position, next.duration);
          if (next.error) setError(`Không phát được video (${next.error}).`);
        } else {
          setState(previous => previous?.playing ? { ...previous, playing: false } : previous);
        }
      } catch { /* A service connection can be briefly unavailable during activity changes. */ }
      if (!disposed) timer = setTimeout(poll, 750);
    }
    void (async () => {
      try {
        const playback = await backend.videoPlayback(latest.current.video.id, latest.current.video.isLive, attempt > 0);
        if (disposed) return;
        const p = latest.current;
        await backend.startVideo({ id, title: p.title, artist: p.channelName,
          image: p.video.thumbnail, duration: p.video.duration || 0, album: "YouTube" }, playback, p.video.isLive);
        if (!disposed) void poll();
      } catch (err) {
        if (!disposed) setError(err === "stream_unavailable"
          ? "Chưa lấy được luồng video YouTube. Hãy thử lại hoặc mở trình phát YouTube."
          : backendMessage(err));
      } finally { if (!disposed) setLoading(false); }
    })();
    return () => { disposed = true; clearTimeout(timer); };
  }, [id, attempt]);

  useEffect(() => {
    if (lastPauseSignal.current !== props.pauseSignal) {
      lastPauseSignal.current = props.pauseSignal;
      control("pause");
    }
  }, [props.pauseSignal]);

  const playing = state?.id === id && Boolean(state.playing);
  const duration = state?.id === id ? state.duration : props.video.duration || 0;
  const volume = state?.volume ?? 1;
  useEffect(() => {
    props.onPlaybackChange?.({ id, title: props.title, artist: props.channelName,
      image: props.video.thumbnail, playing, duration, live: props.video.isLive, volume,
      hasPrevious: props.hasPreviousVideo, hasNext: props.upNext.length > 0 });
  }, [id, props.title, props.channelName, props.video.thumbnail, props.video.isLive,
    props.hasPreviousVideo, props.upNext.length, props.onPlaybackChange, playing, duration, volume]);

  return (
    <div className="yt-native-player" style={props.minimized ? { minHeight: 0, height: "100%" } : undefined}>
      <img src={props.video.thumbnail} alt="" className="yt-native-poster" />
      <div className="yt-native-header">
        <button type="button" aria-label="Thu nhỏ và quay lại" onClick={props.onBack}><ArrowLeft size={20} /></button>
        <strong>{props.title}</strong>
        <button type="button" aria-label="Đóng video" onClick={props.onClose}><X size={20} /></button>
      </div>
      <div className="yt-native-actions">
        {loading ? <p role="status">Đang mở trình phát…</p> : error ? <>
          <p role="alert">{error}</p>
          <button type="button" onClick={() => setAttempt(value => value + 1)}>Thử lại</button>
          <button type="button" onClick={() => void backend.openYouTube(props.video.id, props.title, props.channelName).catch(err => props.onNotify(backendMessage(err)))}>Mở trình phát YouTube</button>
        </> : <>
          <button type="button" aria-label={playing ? "Tạm dừng video" : "Phát video"} onClick={() => control(playing ? "pause" : "play")}>
            {playing ? <Pause size={24} /> : <Play size={24} />}
          </button>
          <button type="button" onClick={show}><Maximize2 size={20} /> Xem video</button>
        </>}
      </div>
    </div>
  );
}
