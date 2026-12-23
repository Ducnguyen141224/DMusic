import { androidSleepFence } from "../androidPlaybackLifecycle";
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { ArrowLeft, Maximize2, Pause, Play, X } from "lucide-react";
import { backend, backendMessage, type NativePlayerState, type VideoPlayback, type YtVideo } from "../backend";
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
  onPauseAudio?: () => void;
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
  const [owned, setOwned] = useState(false);

  const lastPauseSignal = useRef(props.pauseSignal);
  const pausedWhileLoadingRef = useRef(false);
  const ownedRef = useRef(false);
  const playbackRef = useRef<VideoPlayback | null>(null);
  const startReqRef = useRef(0);
  const disposedRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stateRef = useRef(state);
  stateRef.current = state;

  const setOwnership = useCallback((nextOwned: boolean) => {
    ownedRef.current = nextOwned;
    setOwned(nextOwned);
  }, []);

  const control = useCallback((command: string, payload: object = {}) => {
    void backend.player("video_control", { id, command, ...payload }).catch(err => latest.current.onNotify(backendMessage(err)));
  }, [id]);

  const schedulePoll = useCallback((delayMs: number) => {
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    if (disposedRef.current) return;
    pollTimerRef.current = setTimeout(async () => {
      try {
        const next = await backend.player("state");
        if (disposedRef.current) return;
        if (next.id === id && next.source === "youtube-video") {
          setOwnership(true);
          setState(next);
          youtubeTimeStore.setTime(next.position, next.duration);
          if (next.error) setError(`Không phát được video (${next.error}).`);
        } else {
          setOwnership(false);
          setState(previous => previous?.playing ? { ...previous, playing: false } : previous);
        }
      } catch { /* A service connection can be briefly unavailable during activity changes. */ }
      if (!disposedRef.current) schedulePoll(750);
    }, delayMs);
  }, [id, setOwnership]);

  const launchVideo = useCallback(async ({ forceRefresh = false, showActivity = true } = {}) => {
    const sleepEpoch = androidSleepFence.capture();
    const req = ++startReqRef.current;
    const pauseAtStart = latest.current.pauseSignal;
    pausedWhileLoadingRef.current = false;
    setError("");
    if (!playbackRef.current || forceRefresh) setLoading(true);
    try {
      let playback = forceRefresh ? null : playbackRef.current;
      if (!playback) {
        playback = await backend.videoPlayback(latest.current.video.id, latest.current.video.isLive, forceRefresh);
        if (disposedRef.current || startReqRef.current !== req) return;
        playbackRef.current = playback;
      }
      if (
        disposedRef.current ||
        startReqRef.current !== req ||
        pausedWhileLoadingRef.current ||
        latest.current.pauseSignal !== pauseAtStart
      ) {
        return;
      }
      const p = latest.current;
      p.onPauseAudio?.();
      const started = await backend.startVideo(
        {
          id,
          title: p.title,
          artist: p.channelName,
          image: p.video.thumbnail,
          duration: p.video.duration || 0,
          album: "YouTube",
        },
        playback,
        p.video.isLive,
        showActivity,
        sleepEpoch,
      );
      if (disposedRef.current || startReqRef.current !== req) return;
      if (started === false) {
        setOwnership(false);
        latest.current.onNotify("Hẹn giờ đã hết. Nhấn Phát để phát lại.");
        return;
      }
      if (pausedWhileLoadingRef.current || latest.current.pauseSignal !== pauseAtStart) {
        // Music took over while startVideo was in flight: pause only if this video still owns ExoPlayer.
        setOwnership(false);
        void backend.player("video_control", { id, command: "pause" }).catch(() => {});
        return;
      }
      setOwnership(true);
      schedulePoll(0);
    } catch (err) {
      if (!disposedRef.current && startReqRef.current === req) {
        if (forceRefresh) playbackRef.current = null;
        setError(err === "stream_unavailable"
          ? "Chưa lấy được luồng video YouTube. Hãy thử lại hoặc mở trình phát YouTube."
          : backendMessage(err));
      }
    } finally {
      if (!disposedRef.current && startReqRef.current === req) setLoading(false);
    }
  }, [id, schedulePoll, setOwnership]);

  const resumeOrStart = useCallback((showActivity: boolean) => {
    if (showActivity) latest.current.onExpand();
    if (!ownedRef.current) {
      latest.current.onPauseAudio?.();
      void launchVideo({ showActivity });
    } else {
      if (showActivity) control("show");
      else control("play");
    }
  }, [control, launchVideo]);

  const show = useCallback(() => resumeOrStart(true), [resumeOrStart]);

  props.controlRef.current = {
    play: () => resumeOrStart(false),
    pause: () => control("pause"),
    toggle: () => {
      if (ownedRef.current && stateRef.current?.id === id && stateRef.current?.playing) {
        control("pause");
      } else {
        resumeOrStart(false);
      }
    },
    seek: position => control("seek", { position }),
    setVolume: volume => control("volume", { volume }),
    previous: () => latest.current.onPreviousVideo(),
    next: () => { const next = latest.current.upNext[0]; if (next) latest.current.onSelectVideo(next); },
    restore: show,
  };

  useEffect(() => {
    disposedRef.current = false;
    playbackRef.current = null;
    pausedWhileLoadingRef.current = false;
    setOwnership(false);
    setState(null);
    youtubeTimeStore.setTime(0, latest.current.video.duration || 0);
    void launchVideo({ forceRefresh: attempt > 0, showActivity: true });
    return () => {
      disposedRef.current = true;
      startReqRef.current++;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, [id, attempt, launchVideo, setOwnership]);

  useEffect(() => {
    if (lastPauseSignal.current !== props.pauseSignal) {
      lastPauseSignal.current = props.pauseSignal;
      pausedWhileLoadingRef.current = true;
      startReqRef.current++;
      setLoading(false);
      setOwnership(false);
      setState(previous => previous?.playing ? { ...previous, playing: false } : previous);
      control("pause");
    }
  }, [props.pauseSignal, control, setOwnership]);

  const playing = owned && state?.id === id && Boolean(state.playing);
  const duration = owned && state?.id === id ? state.duration : props.video.duration || 0;
  const volume = state?.volume ?? 1;
  useEffect(() => {
    props.onPlaybackChange?.({ id, title: props.title, artist: props.channelName,
      image: props.video.thumbnail, playing, duration, live: props.video.isLive, volume,
      hasPrevious: props.hasPreviousVideo, hasNext: props.upNext.length > 0 });
  }, [id, props.title, props.channelName, props.video.thumbnail, props.video.isLive,
    props.hasPreviousVideo, props.upNext.length, props.onPlaybackChange, playing, duration, volume]);

  return (
    <div className="yt-native-player" style={props.minimized ? { minHeight: 0, height: "100%" } : undefined}>
      <img src={props.video.thumbnail} alt="" className="yt-native-poster" referrerPolicy="no-referrer" />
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
          <button type="button" aria-label={playing ? "Tạm dừng video" : "Phát video"} onClick={() => playing ? control("pause") : resumeOrStart(false)}>
            {playing ? <Pause size={24} /> : <Play size={24} />}
          </button>
          <button type="button" onClick={show}><Maximize2 size={20} /> Xem video</button>
        </>}
      </div>
    </div>
  );
}
