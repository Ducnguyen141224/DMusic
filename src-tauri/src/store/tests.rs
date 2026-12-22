use super::*;

#[test]
fn google_sync_replaces_owned_channels_keeps_manual_channels_and_rolls_back_invalid_input() {
    let store = Store::open(Path::new(":memory:")).unwrap();
    let sub = |id: &str| Subscription { channel_id: id.into(), name: "Channel".into(), avatar: "".into(), handle: "".into(), subscribed_at: 0 };
    let manual = sub("UCmanual_channel");
    let old = sub("UCold_account_channel");
    let new = sub("UCnew_account_channel");
    store.subscribe(&manual).unwrap();
    store.replace_google_subscriptions(&[old.clone(), manual.clone()]).unwrap();
    let result = store.replace_google_subscriptions(&[new.clone()]).unwrap();
    assert_eq!(result.len(), 2);
    assert!(result.iter().any(|s| s.channel_id == manual.channel_id));
    assert!(!result.iter().any(|s| s.channel_id == old.channel_id));
    let mut invalid = old.clone(); invalid.avatar = "http://untrusted.test/image".into();
    assert!(store.replace_google_subscriptions(&[invalid]).is_err());
    assert_eq!(store.list_subscriptions().unwrap(), result);
    let backup = serde_json::to_string(&store.export().unwrap()).unwrap();
    assert!(!backup.contains("google_subscription_ids"));
    assert!(!backup.contains("refresh_token"));
}

#[test]
fn playlist_order_and_saved_tracks_survive_reopen() {
    let dir = std::env::temp_dir().join(format!("dmusic-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("library.sqlite");
    let store = Store::open(&path).unwrap();
    let track = Track {
        id: "ytm:abcdefghijk".into(),
        title: "Track".into(),
        artist: "Artist".into(),
        image: "".into(),
        duration: 120,
        album: "Album".into(),
    };
    store
        .cache_put("test", "{}", std::slice::from_ref(&track))
        .unwrap();
    assert!(store.cache_get("test").unwrap().unwrap().1);
    store
        .change(LibraryAction::Favorite {
            id: track.id.clone(),
            enabled: true,
        })
        .unwrap();
    let created = store
        .change(LibraryAction::Create {
            name: "Playlist".into(),
            tracks: vec![track.id.clone(), "demo-1".into(), "demo-1".into()],
        })
        .unwrap();
    let id = created.playlists[0].id.clone();
    store
        .change(LibraryAction::Move {
            playlist: id.clone(),
            track: "demo-1".into(),
            offset: -1,
        })
        .unwrap();
    store
        .change(LibraryAction::Rename {
            id: id.clone(),
            name: "Đổi tên".into(),
        })
        .unwrap();
    drop(store);
    let restored = Store::open(&path).unwrap();
    let result = restored.library().unwrap();
    assert_eq!(result.favorites, vec![track.id.clone()]);
    assert_eq!(result.tracks[0].title, "Track");
    assert_eq!(result.playlists[0].name, "Đổi tên");
    assert_eq!(result.playlists[0].ids, vec!["demo-1", &track.id]);
    restored.change(LibraryAction::Delete { id }).unwrap();
    assert!(restored.library().unwrap().playlists.is_empty());
    drop(restored);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn import_is_atomic_and_merge_is_idempotent() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let invalid = r#"{"version":1,"tracks":[],"favorites":["demo-1"],"playlists":[{"id":"a","name":"Valid","ids":["ytm:abcdefghijk"]}]}"#;
    assert!(db.import(invalid).is_err());
    assert!(db.library().unwrap().favorites.is_empty());
    let valid = r#"{"version":1,"tracks":[],"favorites":["demo-1"],"playlists":[{"id":"a","name":"Valid","ids":["demo-1"]}]}"#;
    db.import(valid).unwrap();
    let state = db.import(valid).unwrap();
    assert_eq!(state.playlists.len(), 1);
    assert_eq!(state.playlists[0].ids.len(), 1);
    assert_eq!(state.favorites.len(), 1);
}

#[test]
fn subscriptions_crud_and_backup_roundtrip() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let sub = Subscription {
        channel_id: "UC_x5XG1OV2P6uZZ5FSM9Ttw".into(),
        name: "Google for Developers".into(),
        avatar: "https://yt3.ggpht.com/example=s88".into(),
        handle: "@GoogleDevelopers".into(),
        subscribed_at: 0,
    };
    let list = db.subscribe(&sub).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "Google for Developers");

    let exported = serde_json::to_string(&db.export().unwrap()).unwrap();
    let db2 = Store::open(Path::new(":memory:")).unwrap();
    db2.import(&exported).unwrap();
    let imported_subs = db2.list_subscriptions().unwrap();
    assert_eq!(imported_subs.len(), 1);
    assert_eq!(imported_subs[0].channel_id, sub.channel_id);

    let after_unsub = db.unsubscribe(&sub.channel_id).unwrap();
    assert!(after_unsub.is_empty());
}

#[test]
fn play_events_rank_affinity_and_suppress_early_skips() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let liked_track = Track {
        id: "ytm:likedtrack1".into(),
        title: "Loved Song".into(),
        artist: "Alpha".into(),
        image: "".into(),
        duration: 210,
        album: "".into(),
    };
    let skipped_track = Track {
        id: "ytm:skippedtrck".into(),
        title: "Skipped Song".into(),
        artist: "Beta".into(),
        image: "".into(),
        duration: 200,
        album: "".into(),
    };
    db.record_play_event(Some(&liked_track), &liked_track.id, 200, 210, true, false, 20)
        .unwrap();
    db.record_play_event(Some(&liked_track), &liked_track.id, 45, 210, false, false, 20)
        .unwrap();
    db.record_play_event(Some(&skipped_track), &skipped_track.id, 3, 200, false, true, 20)
        .unwrap();
    db.record_play_event(Some(&skipped_track), &skipped_track.id, 4, 200, false, true, 20)
        .unwrap();

    let skips = db.early_skipped_ids(50).unwrap();
    assert!(skips.contains(&skipped_track.id));
    assert!(!skips.contains(&liked_track.id));

    let ranked = db.ranked_affinity_tracks(20, 10).unwrap();
    assert_eq!(ranked.len(), 1);
    assert_eq!(ranked[0].0.id, liked_track.id);
    assert!(ranked[0].1 > 0.0);
    assert_eq!(db.top_artists(5).unwrap(), vec!["Alpha".to_string()]);

    db.cache_put_raw("home_rec:v2:20", r#"{"stale":true}"#).unwrap();
    db.cache_put_raw("charts:vn", r#"{"keep":true}"#).unwrap();
    db.clear_history().unwrap();
    assert!(db.history().unwrap().is_empty());
    assert!(db.ranked_affinity_tracks(20, 10).unwrap().is_empty());
    assert!(db.early_skipped_ids(50).unwrap().is_empty());
    assert!(db.cache_get("home_rec:v2:20").unwrap().is_none());
    assert!(db.cache_get("charts:vn").unwrap().is_some());
}
