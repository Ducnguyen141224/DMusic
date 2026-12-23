import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ArrowLeft, Cloud, Link2, ListMusic, Play, Search } from "lucide-react";
import {
  backend,
  backendMessage,
  decorate,
  isSoundCloudUrl,
  native,
  type SoundCloudHome,
  type SoundCloudPlaylist,
  type SoundCloudPlaylistDetail,
  type SoundCloudResults,
} from "../backend";
import { art, type Track } from "../data";
import { Artwork } from "./Artwork";
import { useBackHandler } from "../backNavigation";

const QUICK_TAGS = [
  { id: "home", label: "Tất cả", query: "" },
  { id: "remix", label: "Remix Việt", query: "remix việt hot" },
  { id: "vinahouse", label: "Vinahouse", query: "vinahouse nonstop" },
  { id: "lofi", label: "Lofi Việt", query: "lofi chill vietnam" },
  { id: "acoustic", label: "Acoustic / Cover", query: "acoustic cover việt" },
  { id: "hiphop", label: "Rap / Indie", query: "rap việt indie" },
];

const DEMO_SC_TRACKS: Track[] = [
  {
    id: "demo-sc-1",
    title: "Lạc Trôi (Triple D Remix)",
    artist: "Triple D",
    image: art.night,
    duration: 261,
    album: "SoundCloud",
  },
  {
    id: "demo-sc-2",
    title: "Kẻ Điên Tin Vào Tình Yêu (Lofi Chill Ver.)",
    artist: "Ekid x T-Bin",
    image: art.forest,
    duration: 225,
    album: "SoundCloud",
  },
  {
    id: "demo-sc-3",
    title: "Nonstop Vietmix · Đêm Chill Nhẹ Nhàng",
    artist: "SoundCloud Select",
    image: art.sunset,
    duration: 312,
    album: "SoundCloud",
  },
];

export const SoundCloudCatalog = memo(function SoundCloudCatalog({
  query = "",
  compact = false,
  renderTracks,
  onOpenPlaylist,
  onRegisterRefresh,
}: {
  query?: string;
  compact?: boolean;
  renderTracks: (tracks: Track[], options?: { radioOnSelect?: boolean }) => ReactNode;
  onOpenPlaylist?: (playlist: SoundCloudPlaylist) => void;
  onRegisterRefresh?: (handler: (() => Promise<void>) | null) => void;
}) {
  const [results, setResults] = useState<SoundCloudResults>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const reqRef = useRef(0);
  const cleanQuery = query.trim();
  const searchTimerRef = useRef<number | null>(null);
  const clearPendingSearch = useCallback(() => {
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  }, []);

  const load = useCallback(
    async (refresh: boolean) => {
      if (!native) {
        setLoading(false);
        setResults({
          tracks: DEMO_SC_TRACKS.filter(
            (t) =>
              !cleanQuery ||
              `${t.title} ${t.artist}`.toLowerCase().includes(cleanQuery.toLowerCase()),
          ),
          playlists: [],
          source: "live",
        });
        return;
      }
      if (!cleanQuery) {
        setLoading(false);
        setResults(undefined);
        return;
      }
      const id = ++reqRef.current;
      setLoading(true);
      setError("");
      try {
        const data = await backend.scSearch(cleanQuery, refresh);
        if (reqRef.current === id) setResults(data);
      } catch (err) {
        if (reqRef.current === id) setError(backendMessage(err));
      } finally {
        if (reqRef.current === id) setLoading(false);
      }
    },
    [cleanQuery],
  );

  useEffect(() => {
    setResults(undefined);
    setError("");
    setLoading(Boolean(cleanQuery));
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null;
      void load(false);
    }, cleanQuery ? 380 : 0);
    return () => {
      clearPendingSearch();
      reqRef.current++;
    };
  }, [load, cleanQuery, clearPendingSearch]);

  const refreshCatalog = useCallback(async () => {
    if (!cleanQuery) return;
    clearPendingSearch();
    await load(true);
  }, [cleanQuery, load, clearPendingSearch]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    onRegisterRefresh(cleanQuery ? refreshCatalog : null);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, cleanQuery, refreshCatalog]);

  if (!cleanQuery) return null;
  const shownTracks = results
    ? compact
      ? results.tracks.slice(0, 6)
      : results.tracks
    : [];

  return (
    <section
      className="catalog-section sc-catalog-section"
      aria-label="Kết quả SoundCloud"
      aria-busy={loading}
    >
      <div className="section-heading">
        <h2>
          <Cloud size={18} className="sc-heading-icon" /> SoundCloud
        </h2>
      </div>
      {loading && (
        <p role="status" className="muted">
          Đang tìm trên SoundCloud…
        </p>
      )}
      {error && (
        <div className="catalog-error">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => void refreshCatalog()}
          >
            Thử lại
          </button>
        </div>
      )}
      {results &&
        (shownTracks.length > 0 ? (
          renderTracks(shownTracks.map(decorate), { radioOnSelect: true })
        ) : (
          <p className="muted">Chưa tìm thấy bài phát đầy đủ phù hợp trên SoundCloud.</p>
        ))}
      {!compact && results && results.playlists.length > 0 && onOpenPlaylist && (
        <div className="catalog-grid sc-playlist-grid">
          {results.playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              className="catalog-entry"
              onClick={() => onOpenPlaylist(pl)}
            >
              <Artwork src={pl.image || art.placeholder} />
              <div>
                <strong>{pl.title}</strong>
                <small>{pl.subtitle}</small>
              </div>
              <ListMusic size={16} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
});

export const SoundCloudLinkCard = memo(function SoundCloudLinkCard({
  url,
  onPlayTrack,
  onOpenPlaylist,
  onRegisterRefresh,
}: {
  url: string;
  onPlayTrack: (track: Track, list?: Track[]) => void;
  onOpenPlaylist: (playlist: SoundCloudPlaylist) => void;
  onRegisterRefresh?: (handler: (() => Promise<void>) | null) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resolvedTrack, setResolvedTrack] = useState<Track | null>(null);
  const [resolvedPlaylist, setResolvedPlaylist] = useState<SoundCloudPlaylistDetail | null>(null);
  const reqRef = useRef(0);

  const resolve = useCallback(async () => {
    const id = ++reqRef.current;
    setLoading(true);
    setError("");
    setResolvedTrack(null);
    setResolvedPlaylist(null);
    if (!native) {
      setResolvedTrack(DEMO_SC_TRACKS[0]);
      setLoading(false);
      return;
    }
    try {
      const res = await backend.scResolveUrl(url);
      if (reqRef.current !== id) return;
      if (res.kind === "track") {
        setResolvedTrack(decorate(res.track));
      } else {
        setResolvedPlaylist(res.detail);
      }
    } catch (err) {
      if (reqRef.current === id) setError(backendMessage(err));
    } finally {
      if (reqRef.current === id) setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void resolve();
    return () => {
      reqRef.current++;
    };
  }, [resolve]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    onRegisterRefresh(resolve);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, resolve]);

  return (
    <section className="catalog-section sc-link-resolver" aria-label="Mở liên kết SoundCloud">
      <div className="section-heading">
        <div>
          <h2>
            <Link2 size={18} className="sc-heading-icon" /> Liên kết SoundCloud
          </h2>
          <p>{url}</p>
        </div>
      </div>
      {loading && (
        <p role="status" className="muted">
          Đang giải mã liên kết SoundCloud…
        </p>
      )}
      {error && (
        <div className="catalog-error">
          <p role="alert">{error}</p>
          <button type="button" className="secondary-action" onClick={() => void resolve()}>
            Thử lại
          </button>
        </div>
      )}
      {resolvedTrack && (
        <div className="catalog-entry sc-resolved-entry">
          <Artwork src={resolvedTrack.image || art.placeholder} />
          <span>
            <strong>{resolvedTrack.title}</strong>
            <small>{resolvedTrack.artist} · SoundCloud</small>
          </span>
          <button
            type="button"
            className="primary-action"
            onClick={() => onPlayTrack(resolvedTrack, [resolvedTrack])}
          >
            <Play size={15} fill="currentColor" /> Phát ngay
          </button>
        </div>
      )}
      {resolvedPlaylist && (
        <div className="catalog-entry sc-resolved-entry">
          <Artwork src={resolvedPlaylist.playlist.image || art.placeholder} />
          <span>
            <strong>{resolvedPlaylist.playlist.title}</strong>
            <small>{resolvedPlaylist.playlist.subtitle}</small>
          </span>
          <button
            type="button"
            className="primary-action"
            onClick={() => onOpenPlaylist(resolvedPlaylist.playlist)}
          >
            <ListMusic size={15} /> Mở playlist ({resolvedPlaylist.tracks.length})
          </button>
        </div>
      )}
    </section>
  );
});

export const SoundCloudView = memo(function SoundCloudView({
  renderTracks,
  onPlayTrack,
  onPlayPlaylist,
  initialPlaylist,
  onClearInitialPlaylist,
  onRegisterRefresh,
}: {
  renderTracks: (tracks: Track[], options?: { radioOnSelect?: boolean }) => ReactNode;
  onPlayTrack: (track: Track, list?: Track[]) => void;
  onPlayPlaylist?: (tracks: Track[]) => void;
  initialPlaylist?: SoundCloudPlaylist | null;
  onClearInitialPlaylist?: () => void;
  onRegisterRefresh?: (handler: (() => Promise<void>) | null) => void;
}) {
  const [input, setInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [activeTag, setActiveTag] = useState("home");
  const [home, setHome] = useState<SoundCloudHome | null>(null);
  const [searchData, setSearchData] = useState<{
    query: string;
    result: SoundCloudResults;
  } | null>(null);
  const searchResults = searchData?.query === activeQuery ? searchData.result : null;
  const [playlistDetail, setPlaylistDetail] = useState<SoundCloudPlaylistDetail | null>(null);
  const [resolvedTrack, setResolvedTrack] = useState<Track | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const reqRef = useRef(0);
  const activeInitialIdRef = useRef<string | null>(null);
  const pendingPlaylistRef = useRef(false);
  // Retry the committed action, not the input's current (possibly edited) text.
  const lastFailedDetailRef = useRef<
    { kind: "playlist"; playlist: SoundCloudPlaylist } | { kind: "link"; url: string } | null
  >(null);

  useLayoutEffect(() => {
    return () => {
      // A resolved track can start playback in the parent even after this view unmounts.
      reqRef.current++;
    };
  }, []);

  const openPlaylist = useCallback(async (pl: SoundCloudPlaylist, refresh = false) => {
    const id = ++reqRef.current;
    pendingPlaylistRef.current = true;
    lastFailedDetailRef.current = null;
    setLoading(true);
    setError("");
    setResolvedTrack(null);
    if (!native) {
      pendingPlaylistRef.current = false;
      setPlaylistDetail({
        playlist: pl,
        tracks: DEMO_SC_TRACKS,
        source: "live",
      });
      setLoading(false);
      return;
    }
    try {
      const detail = await backend.scPlaylist(pl.id, refresh);
      if (reqRef.current === id) setPlaylistDetail(detail);
    } catch (err) {
      if (reqRef.current === id) {
        lastFailedDetailRef.current = { kind: "playlist", playlist: pl };
        setError(backendMessage(err));
      }
    } finally {
      if (reqRef.current === id) {
        pendingPlaylistRef.current = false;
        activeInitialIdRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  const loadHome = useCallback(async (refresh = false) => {
    const id = ++reqRef.current;
    pendingPlaylistRef.current = false;
    activeInitialIdRef.current = null;
    lastFailedDetailRef.current = null;
    setLoading(true);
    setError("");
    setSearchData(null);
    setResolvedTrack(null);
    if (!native) {
      setHome({
        sections: [
          {
            id: "remix-vi",
            title: "Remix Việt nổi bật",
            playlists: [],
            tracks: DEMO_SC_TRACKS,
          },
        ],
        tracks: DEMO_SC_TRACKS,
        source: "live",
      });
      setLoading(false);
      return;
    }
    try {
      const data = await backend.scHome(refresh);
      if (reqRef.current === id) setHome(data);
    } catch (err) {
      if (reqRef.current === id) setError(backendMessage(err));
    } finally {
      if (reqRef.current === id) setLoading(false);
    }
  }, []);

  const runSearch = useCallback(async (q: string, refresh = false) => {
    const clean = q.trim();
    if (!clean) {
      setActiveQuery("");
      void loadHome(refresh);
      return;
    }
    const id = ++reqRef.current;
    pendingPlaylistRef.current = false;
    activeInitialIdRef.current = null;
    lastFailedDetailRef.current = null;
    setLoading(true);
    setError("");
    setPlaylistDetail(null);
    setResolvedTrack(null);
    setActiveQuery(clean);
    setSearchData((previous) => (previous?.query === clean ? previous : null));
    if (!native) {
      setSearchData({
        query: clean,
        result: { tracks: DEMO_SC_TRACKS, playlists: [], source: "live" },
      });
      setLoading(false);
      return;
    }
    try {
      const data = await backend.scSearch(clean, refresh);
      if (reqRef.current === id) setSearchData({ query: clean, result: data });
    } catch (err) {
      if (reqRef.current === id) setError(backendMessage(err));
    } finally {
      if (reqRef.current === id) setLoading(false);
    }
  }, [loadHome]);

  const resolveLink = useCallback(async (rawUrl: string) => {
    const id = ++reqRef.current;
    pendingPlaylistRef.current = false;
    activeInitialIdRef.current = null;
    lastFailedDetailRef.current = null;
    setLoading(true);
    setError("");
    setActiveQuery("");
    setSearchData(null);
    setPlaylistDetail(null);
    setResolvedTrack(null);
    if (!native) {
      setResolvedTrack(DEMO_SC_TRACKS[0]);
      setLoading(false);
      return;
    }
    try {
      const res = await backend.scResolveUrl(rawUrl);
      if (reqRef.current !== id) return;
      if (res.kind === "track") {
        const track = decorate(res.track);
        setResolvedTrack(track);
        onPlayTrack(track, [track]);
      } else {
        setPlaylistDetail(res.detail);
      }
    } catch (err) {
      if (reqRef.current === id) {
        lastFailedDetailRef.current = { kind: "link", url: rawUrl };
        setError(backendMessage(err));
      }
    } finally {
      if (reqRef.current === id) setLoading(false);
    }
  }, [onPlayTrack]);

  const closePlaylistDetail = useCallback(() => {
    reqRef.current++;
    pendingPlaylistRef.current = false;
    activeInitialIdRef.current = null;
    lastFailedDetailRef.current = null;
    setPlaylistDetail(null);
    setLoading(false);
    setError("");
    if (!home && !searchResults && !activeQuery) {
      void loadHome(false);
    }
  }, [home, searchResults, activeQuery, loadHome]);

  useEffect(() => {
    if (initialPlaylist) {
      const pl = initialPlaylist;
      activeInitialIdRef.current = pl.id;
      void openPlaylist(pl);
      onClearInitialPlaylist?.();
      return;
    }
    if (
      !home &&
      !activeQuery &&
      !playlistDetail &&
      !activeInitialIdRef.current
    ) {
      void loadHome(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPlaylist]);

  const refreshActiveView = useCallback(async () => {
    const failed = lastFailedDetailRef.current;
    if (failed?.kind === "link") {
      await resolveLink(failed.url);
      return;
    }
    if (failed?.kind === "playlist") {
      await openPlaylist(failed.playlist, true);
      return;
    }
    if (playlistDetail) {
      await openPlaylist(playlistDetail.playlist, true);
      return;
    }
    if (resolvedTrack) {
      return;
    }
    if (activeQuery) {
      await runSearch(activeQuery, true);
      return;
    }
    await loadHome(true);
  }, [playlistDetail, resolvedTrack, activeQuery, openPlaylist, resolveLink, runSearch, loadHome]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    onRegisterRefresh(refreshActiveView);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, refreshActiveView]);

  useBackHandler(() => {
    if (playlistDetail || pendingPlaylistRef.current) {
      closePlaylistDetail();
      return true;
    }
    if (resolvedTrack) {
      reqRef.current++;
      setResolvedTrack(null);
      setLoading(false);
      if (!home && !searchResults && !activeQuery) {
        void loadHome(false);
      }
      return true;
    }
    return false;
  }, 55);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const val = input.trim();
    if (!val) {
      setActiveTag("home");
      void runSearch("");
      return;
    }
    if (isSoundCloudUrl(val)) {
      void resolveLink(val);
    } else {
      setActiveTag("");
      void runSearch(val);
    }
  }

  if (playlistDetail) {
    const decorated = playlistDetail.tracks.map(decorate);
    return (
      <div className="sc-page">
        <button
          type="button"
          className="back-link"
          onClick={closePlaylistDetail}
        >
          <ArrowLeft size={16} /> Quay lại SoundCloud
        </button>
        <div className="collection-hero">
          <Artwork
            className="catalog-cover"
            src={playlistDetail.playlist.image || art.placeholder}
          />
          <div>
            <h1>{playlistDetail.playlist.title}</h1>
            <p>{playlistDetail.playlist.subtitle}</p>
            <span>SoundCloud Playlist · {decorated.length} bài phát đầy đủ</span>
            {decorated.length > 0 && onPlayPlaylist && (
              <div className="hero-actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="primary-action"
                  onClick={() => onPlayPlaylist(decorated)}
                >
                  <Play size={16} fill="currentColor" /> Phát tất cả
                </button>
              </div>
            )}
          </div>
        </div>
        {error && (
          <div className="catalog-error">
            <p role="alert">{error}</p>
          </div>
        )}
        {renderTracks(decorated, { radioOnSelect: true })}
      </div>
    );
  }

  return (
    <div className="sc-page">
      <form className="sc-search-bar" onSubmit={handleSubmit}>
        <div className="sc-search-input-wrap">
          {isSoundCloudUrl(input) ? (
            <Link2 size={17} className="sc-input-icon" />
          ) : (
            <Search size={17} className="sc-input-icon" />
          )}
          <input
            type="text"
            aria-label="Tìm nhạc hoặc dán link SoundCloud"
            placeholder="Tìm remix, lofi, nghệ sĩ hoặc dán link soundcloud.com/..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </div>
        <button type="submit" className="primary-action" disabled={loading}>
          {isSoundCloudUrl(input) ? "Mở link" : "Tìm"}
        </button>
      </form>

      <div className="sc-chips" role="group" aria-label="Thể loại nhanh SoundCloud">
        {QUICK_TAGS.map((tag) => (
          <button
            key={tag.id}
            type="button"
            className={`sc-chip ${activeTag === tag.id ? "is-active" : ""}`}
            onClick={() => {
              setActiveTag(tag.id);
              setInput(tag.query);
              void runSearch(tag.query);
            }}
          >
            {tag.label}
          </button>
        ))}
      </div>

      {loading && (
        <p role="status" className="muted">
          Đang tải nhạc từ SoundCloud…
        </p>
      )}
      {error && (
        <div className="catalog-error">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => void refreshActiveView()}
          >
            Thử lại
          </button>
        </div>
      )}

      {resolvedTrack && (
        <section className="catalog-section sc-resolved-card">
          <div className="section-heading">
            <h2>Đã mở từ link SoundCloud</h2>
          </div>
          {renderTracks([resolvedTrack], { radioOnSelect: true })}
        </section>
      )}

      {searchResults && !loading && (
        <>
          <section className="catalog-section">
            <div className="section-heading">
              <h2>Kết quả cho “{activeQuery}”</h2>
              <p>{searchResults.tracks.length} bài hát đầy đủ</p>
            </div>
            {searchResults.tracks.length > 0 ? (
              renderTracks(searchResults.tracks.map(decorate), { radioOnSelect: true })
            ) : (
              <p className="muted">Không tìm thấy bài hát phù hợp trên SoundCloud.</p>
            )}
          </section>
          {searchResults.playlists.length > 0 && (
            <section className="catalog-section">
              <div className="section-heading">
                <h2>Playlist SoundCloud</h2>
              </div>
              <div className="catalog-grid">
                {searchResults.playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    className="catalog-entry"
                    onClick={() => void openPlaylist(pl)}
                  >
                    <Artwork src={pl.image || art.placeholder} />
                    <div>
                      <strong>{pl.title}</strong>
                      <small>{pl.subtitle}</small>
                    </div>
                    <ListMusic size={16} />
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {!activeQuery &&
        !loading &&
        home &&
        home.sections.map((section) => (
          <section key={section.id} className="catalog-section">
            <div className="section-heading">
              <h2>{section.title}</h2>
            </div>
            {section.tracks.length > 0 &&
              renderTracks(section.tracks.map(decorate), { radioOnSelect: true })}
            {section.playlists.length > 0 && (
              <div className="catalog-grid">
                {section.playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    className="catalog-entry"
                    onClick={() => void openPlaylist(pl)}
                  >
                    <Artwork src={pl.image || art.placeholder} />
                    <div>
                      <strong>{pl.title}</strong>
                      <small>{pl.subtitle}</small>
                    </div>
                    <ListMusic size={16} />
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
    </div>
  );
});
