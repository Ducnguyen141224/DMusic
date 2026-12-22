import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Compass, Disc3, ListMusic, Play, Plus, RefreshCw } from "lucide-react";
import {
  backend, backendMessage, decorate, native,
  type CatalogDetail, type CatalogEntry, type CatalogResults, type CatalogSource,
} from "../backend";
import { useBackHandler } from "../backNavigation";
import type { Track } from "../data";
import {
  DISCOVER_FALLBACK_QUERY, discoverEntries,
  type DiscoverFilter, type DiscoverKind,
} from "../discoverCatalog";
import { Artwork } from "./Artwork";

type ShelfData = { entries: CatalogEntry[]; source: CatalogSource; artist?: string };
type ShelfState = { key: string; data?: ShelfData; loading: boolean; error?: string };
type DetailState = { entry: CatalogEntry; kind: DiscoverKind; data?: CatalogDetail; error?: string; loading: boolean };

// Only coalesce in-flight reads (e.g. StrictMode remounts); SQLite owns persistent cache.
const inFlight = new Map<string, Promise<ShelfData>>();

function readShelf(kind: DiscoverKind, artist: string | undefined, refresh: boolean) {
  const key = JSON.stringify([kind, artist, refresh]);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const fetchShelf = async (): Promise<ShelfData> => {
    if (kind === "playlists") {
      const result = await backend.charts(refresh);
      return { entries: discoverEntries(result.entries), source: result.source };
    }
    if (artist) {
      try {
        const result = await backend.search(artist, "albums", refresh);
        const entries = discoverEntries(result.entries, artist);
        if (entries.length) return { entries, source: result.source, artist };
      } catch (failure) {
        if (failure === "provider_disabled") throw failure;
        // The general Vietnamese shelf may still be available from SQLite offline.
      }
    }
    const result: CatalogResults = await backend.search(DISCOVER_FALLBACK_QUERY, "albums", refresh);
    return { entries: discoverEntries(result.entries), source: result.source };
  };
  const promise = fetchShelf().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

function useShelf(kind: DiscoverKind, enabled: boolean, artist?: string) {
  const key = JSON.stringify([kind, artist]);
  const epoch = useRef(0);
  const [state, setState] = useState<ShelfState>({ key, loading: enabled });
  const load = useCallback(async (refresh = false) => {
    if (!enabled) return;
    const request = ++epoch.current;
    setState((previous) => ({
      key, data: previous.key === key ? previous.data : undefined, loading: true,
    }));
    try {
      const data = await readShelf(kind, artist, refresh);
      if (request === epoch.current) setState({ key, data, loading: false });
    } catch (failure) {
      if (request === epoch.current) setState((previous) => ({
        ...previous, loading: false, error: backendMessage(failure),
      }));
    }
  }, [kind, enabled, artist, key]);
  useEffect(() => {
    void load();
    return () => { epoch.current++; };
  }, [load]);
  return { state: state.key === key ? state : { key, loading: enabled }, load };
}

const FILTERS: readonly { value: DiscoverFilter; label: string }[] = [
  { value: "all", label: "Tất cả" },
  { value: "albums", label: "Album" },
  { value: "playlists", label: "Playlist" },
];

function Shelf({ kind, state, onRetry, onOpen }: {
  kind: DiscoverKind;
  state: ShelfState;
  onRetry: () => void;
  onOpen: (entry: CatalogEntry, kind: DiscoverKind) => void;
}) {
  const album = kind === "albums";
  const type = album ? "Album" : "Playlist";
  const heading = album
    ? state.data?.artist ? `Album của ${state.data.artist}` : "Album để khám phá"
    : "Playlist thịnh hành";
  const entries = state.data?.entries ?? [];
  return (
    <section aria-labelledby={`discover-${kind}-heading`} className="discover-shelf" aria-busy={state.loading}>
      <header className="discover-shelf-heading">
        <span className="discover-shelf-icon" aria-hidden="true">{album ? <Disc3 size={18} /> : <ListMusic size={18} />}</span>
        <div>
          <h2 id={`discover-${kind}-heading`}>{heading}</h2>
          <p>{album ? "Nghe trọn một bản phát hành, theo đúng thứ tự bài." : "Danh sách phát từ bảng xếp hạng Việt Nam."}</p>
        </div>
        {state.data?.source === "stale_cache" && <span className="discover-status-tag">Đã lưu</span>}
      </header>
      {state.loading && !entries.length && (
        <>
          <p role="status" className="discover-sr-only">Đang tải {type.toLowerCase()}…</p>
          <div className="discover-grid" aria-hidden="true">
            {[0, 1, 2, 3].map((n) => <div key={n} className="discover-skeleton"><div /><span /><span /></div>)}
          </div>
        </>
      )}
      {!!entries.length && (
        <div className="discover-grid">
          {entries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="discover-card"
              data-discover-key={JSON.stringify([kind, entry.id])}
              aria-label={`Mở ${type.toLowerCase()} ${entry.title}${album && entry.subtitle ? ` của ${entry.subtitle}` : ""}`}
              onClick={() => onOpen(entry, kind)}
            >
              <div className="discover-card-art">
                <Artwork src={entry.image} loading="lazy" decoding="async" />
                <span className="discover-card-kind"><span aria-hidden="true">{album ? <Disc3 size={12} /> : <ListMusic size={12} />}</span>{type}</span>
              </div>
              <div className="discover-card-copy">
                <div>
                  <strong title={entry.title}>{entry.title}</strong>
                  <small title={album ? entry.subtitle : "Bảng xếp hạng Việt Nam"}>
                    {album ? entry.subtitle || "YouTube Music" : "Bảng xếp hạng Việt Nam"}
                  </small>
                </div>
                <ArrowUpRight size={15} aria-hidden="true" />
              </div>
            </button>
          ))}
        </div>
      )}
      {state.error ? (
        <div className="discover-state">
          <p role="alert">{state.error}</p>
          <button className="secondary-action" type="button" onClick={onRetry}>Thử lại</button>
        </div>
      ) : !state.loading && !entries.length && (
        <div className="discover-state">
          <p>Chưa tìm thấy {type.toLowerCase()} phù hợp.</p>
          <button className="secondary-action" type="button" onClick={onRetry}>Thử lại</button>
        </div>
      )}
    </section>
  );
}

export function DiscoverView({
  enabled, ready, artist, filter, onFilter, onOpenSettings,
  onScrollToTop, onRegisterRefresh, onPlay, onSave, renderTracks,
}: {
  enabled: boolean;
  ready: boolean;
  artist?: string;
  filter: DiscoverFilter;
  onFilter: (filter: DiscoverFilter) => void;
  onOpenSettings: () => void;
  onScrollToTop: () => void;
  onRegisterRefresh: (refresh: (() => Promise<void>) | null) => void;
  onPlay: (tracks: Track[]) => void;
  onSave: (title: string, tracks: Track[]) => Promise<void>;
  renderTracks: (tracks: Track[]) => ReactNode;
}) {
  const canLoad = native && ready && enabled;
  const albums = useShelf("albums", canLoad, artist);
  const playlists = useShelf("playlists", canLoad);
  const [detail, setDetail] = useState<DetailState>();
  const [saving, setSaving] = useState(false);
  const detailEpoch = useRef(0);
  const saveEpoch = useRef(0);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const shelfHeading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<string | null>(null);
  const browse = useRef<HTMLDivElement>(null);
  useEffect(() => () => { detailEpoch.current++; saveEpoch.current++; }, []);

  const showDetail = useCallback(async (entry: CatalogEntry, kind: DiscoverKind, refresh = false) => {
    if (!canLoad) return;
    const request = ++detailEpoch.current;
    setDetail((previous) => ({
      entry, kind, loading: true,
      data: previous?.entry.id === entry.id && previous?.kind === kind ? previous.data : undefined,
    }));
    try {
      const data = await backend.detail(entry.id, kind, refresh);
      if (request === detailEpoch.current) setDetail({ entry, kind, data, loading: false });
    } catch (failure) {
      if (request === detailEpoch.current)
        setDetail((previous) => previous && ({ ...previous, loading: false, error: backendMessage(failure) }));
    }
  }, [canLoad]);

  function openDetail(entry: CatalogEntry, kind: DiscoverKind) {
    returnFocus.current = JSON.stringify([kind, entry.id]);
    onScrollToTop();
    void showDetail(entry, kind);
  }

  function closeDetail() {
    detailEpoch.current++;
    saveEpoch.current++;
    setDetail(undefined);
    setSaving(false);
  }

  const detailOpen = Boolean(detail);
  useEffect(() => {
    if (detailOpen) detailHeading.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      const cards = browse.current?.querySelectorAll<HTMLButtonElement>("[data-discover-key]");
      const card = [...(cards ?? [])].find((button) => button.dataset.discoverKey === returnFocus.current);
      if (card) card.focus();
      else shelfHeading.current?.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [detailOpen]);

  useBackHandler(() => {
    if (!detail) return false;
    closeDetail();
    return true;
  }, 50);

  const detailEntry = detail?.entry;
  const detailKind = detail?.kind;
  const refresh = useCallback(async () => {
    if (!canLoad) return;
    if (detailEntry && detailKind) {
      await showDetail(detailEntry, detailKind, true);
      return;
    }
    await Promise.all([
      filter !== "playlists" && albums.load(true),
      filter !== "albums" && playlists.load(true),
    ]);
  }, [canLoad, detailEntry, detailKind, showDetail, filter, albums.load, playlists.load]);
  useEffect(() => {
    onRegisterRefresh(refresh);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, refresh]);

  if (detail && canLoad) {
    const entry = detail.data?.entry ?? detail.entry;
    const album = detail.kind === "albums";
    const tracks = detail.data?.tracks.map(decorate) ?? [];
    return (
      <div className="discover-page discover-detail">
        <button type="button" className="back-link" onClick={closeDetail}><ArrowLeft size={16} /> Khám phá</button>
        <section className="discover-detail-hero" aria-labelledby="discover-detail-title" aria-busy={detail.loading}>
          <Artwork className="discover-detail-cover" src={entry.image} decoding="async" />
          <div className="discover-detail-copy">
            <span className="discover-kicker">{album ? "ALBUM" : "PLAYLIST"} · YOUTUBE MUSIC</span>
            <h1 id="discover-detail-title" ref={detailHeading} tabIndex={-1}>{entry.title}</h1>
            <p>{album ? entry.subtitle : "Bảng xếp hạng Việt Nam"}{detail.data ? ` · ${tracks.length} bài hát` : ""}</p>
            {detail.data?.source === "stale_cache" && <p className="discover-cached">Đang xem danh sách đã lưu</p>}
            <div className="discover-detail-actions">
              <button className="discover-play" type="button" disabled={!tracks.length} onClick={() => onPlay(tracks)}>
                <Play size={16} fill="currentColor" /> Phát {album ? "album" : "playlist"}
              </button>
              <button
                className="secondary-action"
                type="button"
                disabled={!tracks.length || saving}
                onClick={() => {
                  const request = ++saveEpoch.current;
                  setSaving(true);
                  void onSave(entry.title, tracks).catch(() => {}).finally(() => {
                    if (request === saveEpoch.current) setSaving(false);
                  });
                }}
              ><Plus size={15} /> {saving ? "Đang lưu…" : "Lưu thành playlist"}</button>
            </div>
          </div>
        </section>
        {detail.loading && <p role="status" className="discover-state">Đang tải danh sách bài hát…</p>}
        {detail.error && (
          <div className="discover-state">
            <p role="alert">{detail.error}</p>
            <button type="button" className="secondary-action" onClick={() => void showDetail(detail.entry, detail.kind, true)}>Thử lại</button>
          </div>
        )}
        {detail.data && !tracks.length && <p className="discover-state">Danh sách này chưa có bài hát khả dụng.</p>}
        {!!tracks.length && renderTracks(tracks)}
      </div>
    );
  }

  return (
    <div className="discover-page" ref={browse}>
      <header className="discover-hero">
        <div className="discover-hero-copy">
          <span className="discover-kicker"><Compass size={13} aria-hidden="true" /> DMUSIC / KHÁM PHÁ</span>
          <h1 ref={shelfHeading} tabIndex={-1}>Tìm giai điệu của bạn</h1>
          <p>Nghe trọn một album, tìm playlist cho lần nghe tiếp theo.</p>
        </div>
        <div className="discover-hero-orbit" aria-hidden="true"><Disc3 size={88} strokeWidth={0.7} /></div>
      </header>
      <div className="discover-toolbar">
        <div className="discover-filters" role="group" aria-label="Lọc nội dung Khám phá">
          {FILTERS.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => onFilter(value)}>{label}</button>
          ))}
        </div>
        {canLoad && (
          <button
            className="discover-refresh"
            type="button"
            aria-label="Làm mới Khám phá"
            title="Làm mới Khám phá"
            disabled={(filter !== "playlists" && albums.state.loading) || (filter !== "albums" && playlists.state.loading)}
            onClick={() => void refresh()}
          ><RefreshCw size={16} aria-hidden="true" /></button>
        )}
      </div>
      {!native ? (
        <p className="discover-state">Album và playlist trực tuyến có trong ứng dụng DMusic. Bạn vẫn có thể dùng ô tìm kiếm ở bản xem trước này.</p>
      ) : !ready ? (
        <p className="discover-state" role="status">Đang mở Khám phá…</p>
      ) : !enabled ? (
        <div className="discover-state">
          <p>Nguồn YouTube Music đang tắt.</p>
          <button type="button" className="secondary-action" onClick={onOpenSettings}>Mở cài đặt</button>
        </div>
      ) : (
        <>
          {filter !== "playlists" && <Shelf kind="albums" state={albums.state} onRetry={() => void albums.load(true)} onOpen={openDetail} />}
          {filter !== "albums" && <Shelf kind="playlists" state={playlists.state} onRetry={() => void playlists.load(true)} onOpen={openDetail} />}
        </>
      )}
    </div>
  );
}
