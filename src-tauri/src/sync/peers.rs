//! Multi-peer credential storage, legacy migration, and lookup helpers for P2P LAN sync.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{PersistedSyncConfig, generate_hex_token};

/// Persisted credentials and sync metadata for one paired peer device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedPeer {
    pub id: String,
    pub device_name: String,
    pub host: String,
    pub token: String,
    #[serde(default)]
    pub last_sync_iso: Option<String>,
    #[serde(default)]
    pub instrument_sync_base: Option<Value>,
}

/// Safe public peer metadata sent to the frontend (never includes the Bearer token).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedPeerSummary {
    pub id: String,
    pub device_name: String,
    pub host: String,
    pub last_sync_iso: Option<String>,
}

impl From<&PairedPeer> for PairedPeerSummary {
    fn from(peer: &PairedPeer) -> Self {
        Self {
            id: peer.id.clone(),
            device_name: peer.device_name.clone(),
            host: peer.host.clone(),
            last_sync_iso: peer.last_sync_iso.clone(),
        }
    }
}

/// Ensures the device has a stable random device identifier persisted in `sync-config.json`.
pub fn ensure_device_id(cfg: &mut PersistedSyncConfig) -> Result<String, String> {
    if let Some(existing) = cfg
        .device_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        return Ok(existing.to_string());
    }
    let full = generate_hex_token()?;
    let id: String = full.chars().take(32).collect();
    cfg.device_id = Some(id.clone());
    Ok(id)
}

/// Normalizes legacy single-peer fields and `paired_peers` so both stay consistent.
pub fn normalize_peers(cfg: &mut PersistedSyncConfig) {
    cfg.paired_peers
        .retain(|p| !p.host.trim().is_empty() && !p.token.trim().is_empty());

    if let (Some(host), Some(token)) = (
        cfg.paired_host
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
        cfg.paired_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    ) {
        let already_present = cfg
            .paired_peers
            .iter()
            .any(|p| p.host == host || p.token == token);
        if !already_present {
            let name = cfg
                .paired_device_name
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Paired Device".to_string());
            cfg.paired_peers.insert(
                0,
                PairedPeer {
                    id: host.to_string(),
                    device_name: name,
                    host: host.to_string(),
                    token: token.to_string(),
                    last_sync_iso: cfg.last_sync_iso.clone(),
                    instrument_sync_base: cfg.instrument_sync_base.clone(),
                },
            );
        }
    }

    sync_legacy_fields_from_primary(cfg);
}

/// Mirrors the primary peer into legacy single-peer fields for backwards compatibility.
pub fn sync_legacy_fields_from_primary(cfg: &mut PersistedSyncConfig) {
    if let Some(primary) = cfg.paired_peers.first() {
        cfg.paired_host = Some(primary.host.clone());
        cfg.paired_device_name = Some(primary.device_name.clone());
        cfg.paired_token = Some(primary.token.clone());
        cfg.instrument_sync_base
            .clone_from(&primary.instrument_sync_base);
    } else {
        cfg.paired_host = None;
        cfg.paired_device_name = None;
        cfg.paired_token = None;
        cfg.instrument_sync_base = None;
    }
}

/// Resolves a specific peer by `peer_id`, or returns the primary peer when `peer_id` is omitted.
pub fn resolve_peer<'a>(
    cfg: &'a PersistedSyncConfig,
    peer_id: Option<&str>,
) -> Result<&'a PairedPeer, String> {
    if let Some(id) = peer_id.map(str::trim).filter(|s| !s.is_empty()) {
        return cfg
            .paired_peers
            .iter()
            .find(|p| p.id == id || p.host == id)
            .ok_or_else(|| "Paired device not found. Pair with it again.".to_string());
    }
    cfg.paired_peers
        .first()
        .ok_or_else(|| "Pair with another device first.".to_string())
}

/// Inserts or updates a paired peer, deduplicating by stable `id` or `host`.
pub fn upsert_peer(cfg: &mut PersistedSyncConfig, peer: PairedPeer) {
    normalize_peers(cfg);
    if let Some(existing) = cfg
        .paired_peers
        .iter_mut()
        .find(|p| p.id == peer.id || p.host == peer.host)
    {
        existing.id = peer.id;
        existing.device_name = peer.device_name;
        existing.host = peer.host;
        existing.token = peer.token;
        existing.instrument_sync_base = None;
    } else {
        cfg.paired_peers.push(peer);
    }
    sync_legacy_fields_from_primary(cfg);
}

/// Removes one peer by `peer_id`, or clears all paired outbound peers when `peer_id` is `None`.
pub fn remove_peer(cfg: &mut PersistedSyncConfig, peer_id: Option<&str>) {
    normalize_peers(cfg);
    if let Some(id) = peer_id.map(str::trim).filter(|s| !s.is_empty()) {
        cfg.paired_peers.retain(|p| p.id != id && p.host != id);
    } else {
        cfg.paired_peers.clear();
    }
    sync_legacy_fields_from_primary(cfg);
}

/// Clears stored instrument-sync baselines across all paired peers (called when toggling opt-in).
pub fn clear_all_instrument_baselines(cfg: &mut PersistedSyncConfig) {
    cfg.instrument_sync_base = None;
    for peer in &mut cfg.paired_peers {
        peer.instrument_sync_base = None;
    }
}

/// Builds the safe frontend summary list from a normalized config.
pub fn peer_summaries(cfg: &PersistedSyncConfig) -> Vec<PairedPeerSummary> {
    cfg.paired_peers
        .iter()
        .map(PairedPeerSummary::from)
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn migrates_legacy_single_peer_fields_and_preserves_multi_peer_operations() {
        let mut cfg = PersistedSyncConfig {
            paired_host: Some("192.168.1.10:47832".to_string()),
            paired_device_name: Some("Studio Mac".to_string()),
            paired_token: Some("tok-mac".to_string()),
            last_sync_iso: Some("2026-12-20T12:00:00Z".to_string()),
            instrument_sync_base: Some(json!({"id": "sess-1"})),
            ..Default::default()
        };

        normalize_peers(&mut cfg);
        assert_eq!(cfg.paired_peers.len(), 1);
        assert_eq!(cfg.paired_peers[0].id, "192.168.1.10:47832");
        assert_eq!(cfg.paired_peers[0].device_name, "Studio Mac");
        assert_eq!(
            cfg.paired_peers[0].instrument_sync_base,
            Some(json!({"id": "sess-1"}))
        );

        // Add a second peer (Linux laptop)
        upsert_peer(
            &mut cfg,
            PairedPeer {
                id: "dev-linux".to_string(),
                device_name: "ThinkPad".to_string(),
                host: "192.168.1.25:47832".to_string(),
                token: "tok-linux".to_string(),
                last_sync_iso: None,
                instrument_sync_base: None,
            },
        );
        assert_eq!(cfg.paired_peers.len(), 2);
        assert_eq!(
            resolve_peer(&cfg, None).expect("primary").device_name,
            "Studio Mac"
        );
        assert_eq!(
            resolve_peer(&cfg, Some("dev-linux"))
                .expect("secondary")
                .host,
            "192.168.1.25:47832"
        );

        // Re-pairing ThinkPad on a new DHCP IP deduplicates by device id
        upsert_peer(
            &mut cfg,
            PairedPeer {
                id: "dev-linux".to_string(),
                device_name: "ThinkPad".to_string(),
                host: "192.168.1.99:47832".to_string(),
                token: "tok-linux-2".to_string(),
                last_sync_iso: None,
                instrument_sync_base: None,
            },
        );
        assert_eq!(cfg.paired_peers.len(), 2);
        assert_eq!(
            resolve_peer(&cfg, Some("dev-linux")).expect("updated").host,
            "192.168.1.99:47832"
        );

        // Removing primary peer promotes secondary peer into legacy fields
        remove_peer(&mut cfg, Some("192.168.1.10:47832"));
        assert_eq!(cfg.paired_peers.len(), 1);
        assert_eq!(cfg.paired_host.as_deref(), Some("192.168.1.99:47832"));
        assert_eq!(cfg.paired_device_name.as_deref(), Some("ThinkPad"));
        assert_eq!(cfg.paired_token.as_deref(), Some("tok-linux-2"));

        // Removing all peers clears everything
        remove_peer(&mut cfg, None);
        assert_eq!(cfg.paired_peers, Vec::new());
        assert!(cfg.paired_host.is_none());
        assert!(cfg.paired_token.is_none());
    }
}
