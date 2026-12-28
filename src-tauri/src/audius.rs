use std::{collections::HashSet, time::Duration};

use reqwest::{Client, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

use crate::{
    catalog::CacheSource,
    model::{audius_id, safe_artwork, AppError, Result, Track},
    store::Store,
};

const API: &str = "https://api.audius.co/v1/tracks";

pub struct Audius(Client);

#[derive(Serialize, Deserialize)]
pub struct AudiusResults {
    pub tracks: Vec<Track>,
    pub source: CacheSource,
}

#[derive(Deserialize)]
struct Payload<T> {
    data: T,
}

#[derive(Deserialize)]
struct Artist {
    name: String,
}

#[derive(Deserialize)]
struct Artwork {
    #[serde(rename = "480x480")]
    medium: Option<String>,
    #[serde(rename = "150x150")]
    small: Option<String>,
}

#[derive(Deserialize)]
struct PublicTrack {
    genre: Option<String>,
    id: String,
    title: String,
    user: Artist,
    duration: u32,
    artwork: Option<Artwork>,
    #[serde(default)]
    is_streamable: bool,
    #[serde(default)]
    is_stream_gated: bool,
    #[serde(default)]
    is_unlisted: bool,
    stream_conditions: Option<serde_json::Value>,
    access_authorities: Option<Vec<String>>,
}

impl PublicTrack {
    fn playable(&self) -> bool {
        self.is_streamable
            && !self.is_stream_gated
            && !self.is_unlisted
            && self.stream_conditions.is_none()
            && self.access_authorities.as_ref().is_none_or(Vec::is_empty)
            && self.duration > 0
    }

    fn normalize(self) -> Option<Track> {
        let id = format!("audius:{}", self.id);
        audius_id(&id)?;
        if !self.playable() || self.title.trim().is_empty() {
            return None;
        }
        let image = self
            .artwork
            .and_then(|artwork| {
                [artwork.medium, artwork.small]
                    .into_iter()
                    .flatten()
                    .find(|url| url.len() <= 2048 && safe_artwork(url))
            })
            .unwrap_or_default();
        Some(Track {
            id,
            title: self.title.trim().to_owned(),
            artist: self.user.name,
            image,
            duration: self.duration,
            album: String::new(),
            genre: self.genre.filter(|g| !g.trim().is_empty() && g.len() <= 128),
        })
    }
}

impl Audius {
    pub fn new() -> reqwest::Result<Self> {
        Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map(Self)
    }

    async fn get<T: DeserializeOwned>(&self, url: &str, params: &[(&str, &str)]) -> Result<T> {
        let response = self
            .0
            .get(url)
            .query(params)
            .send()
            .await
            .map_err(|_| AppError::AudiusUnavailable)?;
        match response.status() {
            StatusCode::OK => response
                .json::<Payload<T>>()
                .await
                .map(|body| body.data)
                .map_err(|_| AppError::AudiusUnavailable),
            StatusCode::TOO_MANY_REQUESTS => Err(AppError::RateLimited),
            StatusCode::NOT_FOUND | StatusCode::GONE => Err(AppError::NotFound),
            _ => Err(AppError::AudiusUnavailable),
        }
    }

    pub async fn list(&self, store: &Store, query: String, refresh: bool) -> Result<AudiusResults> {
        let query = query.split_whitespace().collect::<Vec<_>>().join(" ");
        if query.chars().count() > 200 || query.chars().any(char::is_control) {
            return Err(AppError::InvalidInput);
        }
        let key = format!("audius:tracks:{}", query.to_lowercase());
        let cached = store.cache_get(&key)?.and_then(|(raw, fresh)| {
            serde_json::from_str::<AudiusResults>(&raw)
                .ok()
                .map(|items| (items, fresh))
        });
        let (resource, params) = if query.is_empty() {
            ("trending", vec![("limit", "12")])
        } else {
            ("search", vec![("query", query.as_str()), ("limit", "30")])
        };
        let result = match (cached, refresh) {
            (Some((mut cached, true)), false) => {
                cached.source = CacheSource::Cache;
                return Ok(cached);
            }
            (cached, _) => match self
                .get::<Vec<PublicTrack>>(&format!("{API}/{resource}"), &params)
                .await
            {
                Ok(items) => items,
                Err(error) => {
                    if let Some((mut cached, _)) = cached {
                        cached.source = CacheSource::StaleCache;
                        return Ok(cached);
                    }
                    return Err(error);
                }
            },
        };
        let mut seen = HashSet::new();
        let result = AudiusResults {
            tracks: result
                .into_iter()
                .filter_map(PublicTrack::normalize)
                .filter(|track| seen.insert(track.id.clone()))
                .collect(),
            source: CacheSource::Live,
        };
        store.cache_put(
            &key,
            &serde_json::to_string(&result).map_err(|_| AppError::Storage)?,
            &result.tracks,
        )?;
        Ok(result)
    }

    pub async fn playback(&self, id: &str) -> Result<String> {
        let track: PublicTrack = self.get(&format!("{API}/{id}"), &[]).await?;
        if track.id != id || !track.playable() {
            return Err(AppError::StreamUnavailable);
        }
        Ok(format!("{API}/{id}/stream"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn artwork_mirrors_do_not_prevent_parsing_and_gated_tracks_are_omitted() {
        let mut raw = json!({
            "id": "YZv07",
            "title": "Lofi",
            "user": { "name": "sorrydeath" },
            "duration": 45,
            "artwork": {
                "150x150": "https://val019.open-audio-validator.com/content/cover/150x150.jpg",
                "mirrors": ["https://v.monophonic.digital", "https://val019.open-audio-validator.com"]
            },
            "is_streamable": true,
            "is_stream_gated": false,
            "is_unlisted": false,
            "stream_conditions": null
        });
        let track: PublicTrack = serde_json::from_value(raw.clone()).unwrap();
        let track = track.normalize().unwrap();
        assert_eq!(track.id, "audius:YZv07");
        assert!(track.image.ends_with("/150x150.jpg"));

        raw["is_stream_gated"] = json!(true);
        let gated: PublicTrack = serde_json::from_value(raw).unwrap();
        assert!(gated.normalize().is_none());
    }
}
