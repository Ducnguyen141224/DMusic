import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Check, Compass, Disc3, ListMusic, Play, Plus, RefreshCw, Sparkles } from "lucide-react";
import {
  backend, backendMessage, decorate, native,
  type CatalogDetail, type CatalogEntry, type CatalogResults, type CatalogSource, type HomeRecommendations,
} from "../backend";
import { useBackHandler } from "../backNavigation";
import type { Track } from "../data";
import {
  DISCOVER_FALLBACK_QUERY,
  DISCOVER_SHELF_LIMIT,
  buildDynamicMixes,
  discoverEntries,
  interleaveAlbums,
  sanitizePlaylistName,
  type DiscoverFilter,
  type DiscoverKind,
  type DiscoverMix,
} from "../discoverCatalog";
import { Artwork } from "./Artwork";

type AlbumShelfData = { entries: CatalogEntry[]; source: CatalogSource; artists: string[] };
type ChartShelfData = { entries: CatalogEntry[]; tracks: Track[]; source: CatalogSource };
type ShelfState<T> = { key: string; data?: T; loading: boolean; error?: string };
type DetailKind = DiscoverKind | "mix";
type DetailState = {
  entry: CatalogEntry;
  kind: DetailKind;
  subtitle?: string;
  data?: CatalogDetail;
  error?: string;
  loading: boolean;
};

// Only coalesce in-flight reads (e.g. StrictMode remounts); SQLite search_cache owns persistent cache.
const inFlight = new Map<string, Promise<unknown>>();

function coalesce<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const promise = factory().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

function readAlbumsShelf(
  artists: readonly string[],
  refresh: boolean,
  seed: number,
): Promise<AlbumShelfData> {
  const key = JSON.stringify(["albums", artists, refresh, seed]);
  return coalesce(key, async () => {
    const groups: { artist: string; entries: CatalogEntry[] }[] = [];
    let source: CatalogSource = "live";
    let hadAnySuccess = false;
    let firstError: unknown;

    if (artists.length) {
      const settled = await Promise.allSettled(
        artists.map(async (artist) => ({
          artist,
          result: await backend.search(artist, "albums", refresh),
        })),
      );
      for (const item of settled) {
        if (item.status === "rejected") {
          if (item.reason === "provider_disabled") throw item.reason;
          firstError ??= item.reason;
          continue;
        }
        hadAnySuccess = true;
        if (item.value.result.source === "stale_cache") source = "stale_cache";
        const filtered = discoverEntries(item.value.result.entries, item.value.artist);
        if (filtered.length) groups.push({ artist: item.value.artist, entries: filtered });
      }
    }

    const preliminary = interleaveAlbums(groups, [], DISCOVER_SHELF_LIMIT, seed);
    let fallbackEntries: CatalogEntry[] = [];
    if (preliminary.entries.length < DISCOVER_SHELF_LIMIT) {
      try {
        const fallbackRes: CatalogResults = await backend.search(
          DISCOVER_FALLBACK_QUERY,
          "albums",
          refresh,
        );
        hadAnySuccess = true;
        if (fallbackRes.source === "stale_cache") source = "stale_cache";
        else if (preliminary.entries.length === 0) source = fallbackRes.source;
        fallbackEntries = discoverEntries(fallbackRes.entries);
      } catch (failure) {
        if (failure === "provider_disabled") throw failure;
        firstError ??= failure;
      }
    }

    if (!hadAnySuccess && firstError !== undefined) throw firstError;
    const merged = interleaveAlbums(groups, fallbackEntries, DISCOVER_SHELF_LIMIT, seed);
    return { entries: merged.entries, source, artists: merged.artists };
  });
}

function readChartsShelf(refresh: boolean): Promise<ChartShelfData> {
  const key = JSON.stringify(["charts", refresh]);
  return coalesce(key, async () => {
    const result = await backend.charts(refresh);
    return {
      entries: discoverEntries(result.entries),
      tracks: result.tracks,
      source: result.source,
    };
  });
}

function readHomeRec(refresh: boolean): Promise<HomeRecommendations> {
  const hour = new Date().getHours();
  const key = JSON.stringify(["home_rec", hour, refresh]);
  return coalesce(key, () => backend.homeRecommendations(hour, refresh));
}

function useAlbumsShelf(enabled: boolean, artists: readonly string[]) {
  const key = JSON.stringify(["albums", artists]);
  const epoch = useRef(0);
  const artistsRef = useRef(artists);
  artistsRef.current = artists;
  const [state, setState] = useState<ShelfState<AlbumShelfData>>({ key, loading: enabled });
  const load = useCallback(async (refresh = false, nextSeed = 0) => {
    if (!enabled) return;
    const request = ++epoch.current;
    setState((previous) => ({
      key,
      data: previous.key === key ? previous.data : undefined,
      loading: true,
    }));
    try {
      const data = await readAlbumsShelf(artistsRef.current, refresh, nextSeed);
      if (request === epoch.current) setState({ key, data, loading: false });
    } catch (failure) {
      if (request === epoch.current) setState((previous) => ({
        ...previous,
        loading: false,
        error: backendMessage(failure),
      }));
    }
  }, [enabled, key]);
  useEffect(() => {
    void load(false, 0);
    return () => { epoch.current++; };
  }, [load]);
  return { state: state.key === key ? state : { key, loading: enabled }, load };
}

function useChartsShelf(enabled: boolean) {
  const key = "charts";
  const epoch = useRef(0);
  const [state, setState] = useState<ShelfState<ChartShelfData>>({ key, loading: enabled });
  const load = useCallback(async (refresh = false) => {
    if (!enabled) return;
    const request = ++epoch.current;
    setState((previous) => ({
      key,
      data: previous.data,
      loading: true,
    }));
    try {
      const data = await readChartsShelf(refresh);
      if (request === epoch.current) setState({ key, data, loading: false });
    } catch (failure) {
      if (request === epoch.current) setState((previous) => ({
        ...previous,
        loading: false,
        error: backendMessage(failure),
      }));
    }
  }, [enabled]);
  useEffect(() => {
    void load(false);
    return () => { epoch.current++; };
  }, [load]);
  return { state, load };
}

const FILTERS: readonly { value: DiscoverFilter; label: string }[] = [
  { value: "all", label: "Tất cả" },
  { value: "albums", label: "Album" },
  { value: "playlists", label: "Playlist" },
];

function formatArtistSubtitle(artists: readonly string[]): string {
  if (!artists.length) return "Đa dạng nghệ sĩ và bản phát hành Việt.";
  if (artists.length === 1) return `Gợi ý theo ${artists[0]} và các nghệ sĩ liên quan.`;
  if (artists.length === 2) return `Trộn từ ${artists[0]} và ${artists[1]}.`;
  return `Trộn từ ${artists[0]}, ${artists[1]} và ${artists.length - 2} nghệ sĩ khác.`;
}

function EntryShelf({
  kind,
  heading,
  subtitle,
  entries,
  source,
  loading,
  error,
  onRetry,
  onOpen,
}: {
  kind: DiscoverKind;
  heading: string;
  subtitle: string;
  entries: readonly CatalogEntry[];
  source?: CatalogSource;
  loading: boolean;
  error?: string;
  onRetry: () => void;
  onOpen: (entry: CatalogEntry, kind: DiscoverKind) => void;
}) {
  const album = kind === "albums";
  const type = album ? "Album" : "Playlist";
  return (
    <section aria-labelledby={`discover-${kind}-heading`} className="discover-shelf" aria-busy={loading}>
      <header className="discover-shelf-heading">
        <span className="discover-shelf-icon" aria-hidden="true">
          {album ? <Disc3 size={18} /> : <ListMusic size={18} />}
        </span>
        <div>
          <h2 id={`discover-${kind}-heading`}>{heading}</h2>
          <p>{subtitle}</p>
        </div>
        {source === "stale_cache" && <span className="discover-status-tag">Đã lưu</span>}
      </header>
      {loading && !entries.length && (
        <>
          <p role="status" className="discover-sr-only">Đang tải {type.toLowerCase()}…</p>
          <div className="discover-grid" aria-hidden="true">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} className="discover-skeleton"><div /><span /><span /></div>
            ))}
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
                <span className="discover-card-kind">
                  <span aria-hidden="true">{album ? <Disc3 size={12} /> : <ListMusic size={12} />}</span>
                  {type}
                </span>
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
      {error ? (
        <div className="discover-state">
          <p role="alert">{error}</p>
          <button className="secondary-action" type="button" onClick={onRetry}>Thử lại</button>
        </div>
      ) : !loading && !entries.length && (
        <div className="discover-state">
          <p>Chưa tìm thấy {type.toLowerCase()} phù hợp.</p>
          <button className="secondary-action" type="button" onClick={onRetry}>Thử lại</button>
        </div>
      )}
    </section>
  );
}

function MixShelf({
  mixes,
  onOpenMix,
}: {
  mixes: readonly DiscoverMix[];
  onOpenMix: (mix: DiscoverMix) => void;
}) {
  if (!mixes.length) return null;
  const stale = mixes.every((mix) => mix.source === "stale_cache");
  return (
    <section aria-labelledby="discover-mixes-heading" className="discover-shelf">
      <header className="discover-shelf-heading">
        <span className="discover-shelf-icon" aria-hidden="true"><Sparkles size={18} /></span>
        <div>
          <h2 id="discover-mixes-heading">Mix dành cho bạn</h2>
          <p>Xáo trộn động từ cache SQLite, chỉ lưu vào thư viện khi bạn bấm Lưu.</p>
        </div>
        {stale && <span className="discover-status-tag">Đã lưu</span>}
      </header>
      <div className="discover-grid">
        {mixes.map((mix) => (
          <button
            key={mix.id}
            type="button"
            className="discover-card"
            data-discover-key={JSON.stringify(["mix", mix.id])}
            aria-label={`Mở mix ${mix.title}`}
            onClick={() => onOpenMix(mix)}
          >
            <div className="discover-card-art">
              <Artwork src={mix.image} loading="lazy" decoding="async" />
              <span className="discover-card-kind">
                <span aria-hidden="true"><Sparkles size={12} /></span>
                Mix · {mix.tracks.length}
              </span>
            </div>
            <div className="discover-card-copy">
              <div>
                <strong title={mix.title}>{mix.title}</strong>
                <small title={mix.subtitle}>{mix.subtitle}</small>
              </div>
              <ArrowUpRight size={15} aria-hidden="true" />
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

export function DiscoverView({
  enabled,
  ready,
  artists,
  filter,
  homeRec,
  homeRecResetKey = 0,
  libraryTracks,
  history,
  favorites,
  onHomeRec,
  onFilter,
  onOpenSettings,
  onScrollToTop,
  onRegisterRefresh,
  onPlay,
  onSave,
  renderTracks,
}: {
  enabled: boolean;
  ready: boolean;
  artists: readonly string[];
  filter: DiscoverFilter;
  homeRec?: HomeRecommendations | null;
  homeRecResetKey?: number;
  libraryTracks: readonly Track[];
  history: readonly string[];
  favorites: readonly string[];
  onHomeRec?: (rec: HomeRecommendations) => void;
  onFilter: (filter: DiscoverFilter) => void;
  onOpenSettings: () => void;
  onScrollToTop: () => void;
  onRegisterRefresh: (refresh: (() => Promise<void>) | null) => void;
  onPlay: (tracks: Track[]) => void;
  onSave: (title: string, tracks: Track[]) => Promise<void>;
  renderTracks: (tracks: Track[]) => ReactNode;
}) {
  const canLoad = native && ready && enabled;
  const [seed, setSeed] = useState(0);
  const [localHomeRec, setLocalHomeRec] = useState<HomeRecommendations | null>(null);
  const activeHomeRec = localHomeRec ?? homeRec ?? null;
  const lastResetKeyRef = useRef(homeRecResetKey);
  const albums = useAlbumsShelf(canLoad, artists);
  const charts = useChartsShelf(canLoad);
  const [detail, setDetail] = useState<DetailState>();
  const [saving, setSaving] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const detailEpoch = useRef(0);
  const saveEpoch = useRef(0);
  const recEpoch = useRef(0);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const shelfHeading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<string | null>(null);
  const browse = useRef<HTMLDivElement>(null);
  useEffect(() => () => {
    detailEpoch.current++;
    saveEpoch.current++;
    recEpoch.current++;
  }, []);

  const loadHomeRec = useCallback(async (refresh = false) => {
    if (!canLoad) return;
    const request = ++recEpoch.current;
    try {
      const rec = await readHomeRec(refresh);
      if (request === recEpoch.current) {
        setLocalHomeRec(rec);
        onHomeRec?.(rec);
      }
    } catch {
      // Charts and local history still power dynamic mixes offline.
    }
  }, [canLoad, onHomeRec]);

  useEffect(() => {
    if (lastResetKeyRef.current !== homeRecResetKey) {
      lastResetKeyRef.current = homeRecResetKey;
      recEpoch.current++;
      setLocalHomeRec(null);
      if (canLoad) void loadHomeRec(true);
      return;
    }
    if (canLoad && !homeRec && !localHomeRec) {
      void loadHomeRec(false);
    }
  }, [canLoad, homeRec, localHomeRec, loadHomeRec, homeRecResetKey]);

  const dynamicMixes = useMemo(
    () =>
      canLoad
        ? buildDynamicMixes({
            homeRec: activeHomeRec,
            chartTracks: charts.state.data?.tracks ?? [],
            libraryTracks,
            history,
            favorites,
            chartSource: charts.state.data?.source ?? "live",
            seed,
          })
        : [],
    [canLoad, activeHomeRec, charts.state.data?.tracks, charts.state.data?.source, libraryTracks, history, favorites, seed],
  );

  const showDetail = useCallback(async (entry: CatalogEntry, kind: DiscoverKind, refresh = false) => {
    if (!canLoad) return;
    const request = ++detailEpoch.current;
    setSavedKey(null);
    setDetail((previous) => ({
      entry,
      kind,
      loading: true,
      data: previous?.entry.id === entry.id && previous?.kind === kind ? previous.data : undefined,
    }));
    try {
      const data = await backend.detail(entry.id, kind, refresh);
      if (request === detailEpoch.current) setDetail({ entry, kind, data, loading: false });
    } catch (failure) {
      if (request === detailEpoch.current) {
        setDetail((previous) => previous && ({ ...previous, loading: false, error: backendMessage(failure) }));
      }
    }
  }, [canLoad]);

  function openDetail(entry: CatalogEntry, kind: DiscoverKind) {
    returnFocus.current = JSON.stringify([kind, entry.id]);
    onScrollToTop();
    void showDetail(entry, kind);
  }

  function openMix(mix: DiscoverMix) {
    detailEpoch.current++;
    saveEpoch.current++;
    setSaving(false);
    setSavedKey(null);
    returnFocus.current = JSON.stringify(["mix", mix.id]);
    onScrollToTop();
    const entry: CatalogEntry = {
      id: mix.id,
      title: mix.title,
      subtitle: mix.subtitle,
      image: mix.image,
    };
    setDetail({
      entry,
      kind: "mix",
      subtitle: mix.description,
      loading: false,
      data: { entry, tracks: mix.tracks, source: mix.source },
    });
  }

  function closeDetail() {
    detailEpoch.current++;
    saveEpoch.current++;
    setDetail(undefined);
    setSaving(false);
    setSavedKey(null);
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
    if (detailEntry && detailKind && detailKind !== "mix") {
      await showDetail(detailEntry, detailKind, true);
      return;
    }
    const nextSeed = seed + 1;
    setSeed(nextSeed);
    await Promise.all([
      filter !== "playlists" && albums.load(true, nextSeed),
      filter !== "albums" && charts.load(true),
      filter !== "albums" && loadHomeRec(true),
    ]);
  }, [canLoad, detailEntry, detailKind, showDetail, filter, albums.load, charts.load, loadHomeRec, seed]);
  useEffect(() => {
    onRegisterRefresh(refresh);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, refresh]);

  if (detail && canLoad) {
    const entry = detail.data?.entry ?? detail.entry;
    const isAlbum = detail.kind === "albums";
    const isMix = detail.kind === "mix";
    const tracks = detail.data?.tracks.map(decorate) ?? [];
    const currentSaveKey = `${detail.kind}:${entry.id}`;
    const alreadySaved = savedKey === currentSaveKey;
    const kicker = isAlbum ? "ALBUM · YOUTUBE MUSIC" : isMix ? "MIX ĐỘNG · CACHE SQLITE" : "PLAYLIST · YOUTUBE MUSIC";
    const subtitleText = isAlbum
      ? entry.subtitle
      : isMix
        ? detail.subtitle || entry.subtitle
        : "Bảng xếp hạng Việt Nam";
    return (
      <div className="discover-page discover-detail">
        <button type="button" className="back-link" onClick={closeDetail}>
          <ArrowLeft size={16} /> Khám phá
        </button>
        <section className="discover-detail-hero" aria-labelledby="discover-detail-title" aria-busy={detail.loading}>
          <Artwork className="discover-detail-cover" src={entry.image} decoding="async" />
          <div className="discover-detail-copy">
            <span className="discover-kicker">{kicker}</span>
            <h1 id="discover-detail-title" ref={detailHeading} tabIndex={-1}>{entry.title}</h1>
            <p>{subtitleText}{detail.data ? ` · ${tracks.length} bài hát` : ""}</p>
            {detail.data?.source === "stale_cache" && <p className="discover-cached">Đang xem danh sách đã lưu</p>}
            <div className="discover-detail-actions">
              <button className="discover-play" type="button" disabled={!tracks.length} onClick={() => onPlay(tracks)}>
                <Play size={16} fill="currentColor" /> Phát {isAlbum ? "album" : isMix ? "mix" : "playlist"}
              </button>
              <button
                className="secondary-action"
                type="button"
                disabled={!tracks.length || saving || alreadySaved}
                onClick={() => {
                  const request = ++saveEpoch.current;
                  setSaving(true);
                  const safeName = sanitizePlaylistName(entry.title);
                  void onSave(safeName, tracks.slice(0, 500))
                    .then(() => {
                      if (request === saveEpoch.current) setSavedKey(currentSaveKey);
                    })
                    .catch(() => {})
                    .finally(() => {
                      if (request === saveEpoch.current) setSaving(false);
                    });
                }}
              >
                {alreadySaved ? <Check size={15} /> : <Plus size={15} />}
                {alreadySaved ? "Đã lưu playlist" : saving ? "Đang lưu…" : "Lưu thành playlist"}
              </button>
            </div>
          </div>
        </section>
        {detail.loading && <p role="status" className="discover-state">Đang tải danh sách bài hát…</p>}
        {detail.error && (
          <div className="discover-state">
            <p role="alert">{detail.error}</p>
            <button type="button" className="secondary-action" onClick={() => void showDetail(detail.entry, detail.kind as DiscoverKind, true)}>
              Thử lại
            </button>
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
          <p>Album từ nhiều nghệ sĩ bạn nghe và các mix xáo trộn mỗi lần làm mới.</p>
        </div>
        <div className="discover-hero-orbit" aria-hidden="true"><Disc3 size={88} strokeWidth={0.7} /></div>
      </header>
      <div className="discover-toolbar">
        <div className="discover-filters" role="group" aria-label="Lọc nội dung Khám phá">
          {FILTERS.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => onFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        {canLoad && (
          <button
            className="discover-refresh"
            type="button"
            aria-label="Làm mới Khám phá"
            title="Làm mới & xáo trộn Khám phá"
            disabled={(filter !== "playlists" && albums.state.loading) || (filter !== "albums" && charts.state.loading)}
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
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
          {filter !== "playlists" && (
            <EntryShelf
              kind="albums"
              heading="Album dành cho bạn"
              subtitle={formatArtistSubtitle(albums.state.data?.artists ?? artists)}
              entries={albums.state.data?.entries ?? []}
              source={albums.state.data?.source}
              loading={albums.state.loading}
              error={albums.state.error}
              onRetry={() => void albums.load(true, seed)}
              onOpen={openDetail}
            />
          )}
          {filter !== "albums" && (
            <>
              <MixShelf mixes={dynamicMixes} onOpenMix={openMix} />
              <EntryShelf
                kind="playlists"
                heading="Playlist thịnh hành"
                subtitle="Danh sách phát từ bảng xếp hạng Việt Nam."
                entries={charts.state.data?.entries ?? []}
                source={charts.state.data?.source}
                loading={charts.state.loading}
                error={charts.state.error}
                onRetry={() => void charts.load(true)}
                onOpen={openDetail}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
