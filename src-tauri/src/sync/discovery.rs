//! Zero-dependency UDP LAN peer discovery for Guitarist Tools P2P sync.
//!
//! While a device's LAN sync server is running, a lightweight UDP responder replies to local
//! discovery probes with ONLY non-sensitive identity metadata (`deviceId`, `deviceName`, TCP
//! `port`, `pairingActive`, `version`). Pairing PINs and Bearer tokens are never broadcast.

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::http::{detect_local_lan_ip, is_allowed_lan_ip};
use super::server::LanServerState;

/// Default UDP port used for local Wi-Fi peer discovery probes.
pub const DEFAULT_LAN_DISCOVERY_PORT: u16 = 47_833;
const DISCOVERY_PROBE_MAGIC: &[u8] = b"GT_SYNC_DISCOVER_V1";
const DISCOVERY_APP_ID: &str = "guitarist.tools";
const DEFAULT_DISCOVERY_WINDOW: Duration = Duration::from_millis(850);
const MAX_UDP_PACKET_BYTES: usize = 1_536;

/// Nearby Guitarist Tools device discovered on the local Wi-Fi network.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredLanPeer {
    pub device_id: String,
    pub device_name: String,
    pub host: String,
    pub pairing_active: bool,
    pub version: String,
    pub already_paired: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveryBeaconPayload {
    app: String,
    device_id: String,
    device_name: String,
    port: u16,
    pairing_active: bool,
    version: String,
}

/// Spawns a non-fatal UDP discovery responder bound to `DEFAULT_LAN_DISCOVERY_PORT`.
pub fn spawn_discovery_responder(
    state: Arc<Mutex<LanServerState>>,
    tcp_port: u16,
    stop_flag: Arc<AtomicBool>,
) -> Option<JoinHandle<()>> {
    spawn_discovery_responder_on_port(state, tcp_port, DEFAULT_LAN_DISCOVERY_PORT, stop_flag)
        .map(|(_, handle)| handle)
}

fn spawn_discovery_responder_on_port(
    state: Arc<Mutex<LanServerState>>,
    tcp_port: u16,
    udp_port: u16,
    stop_flag: Arc<AtomicBool>,
) -> Option<(u16, JoinHandle<()>)> {
    let socket = UdpSocket::bind(("0.0.0.0", udp_port)).ok()?;
    let bound_port = socket.local_addr().ok()?.port();
    let _ = socket.set_nonblocking(true);

    let handle = thread::spawn(move || {
        let mut buf = [0u8; MAX_UDP_PACKET_BYTES];
        while !stop_flag.load(Ordering::Relaxed) {
            match socket.recv_from(&mut buf) {
                Ok((len, src)) => {
                    if !is_allowed_lan_ip(src.ip()) {
                        continue;
                    }
                    let packet = buf.get(..len).unwrap_or_default();
                    if packet != DISCOVERY_PROBE_MAGIC {
                        continue;
                    }
                    if let Some(reply) = build_beacon_bytes(&state, tcp_port) {
                        let _ = socket.send_to(&reply, src);
                    }
                }
                Err(ref err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(45));
                }
                Err(_) => break,
            }
        }
    });

    Some((bound_port, handle))
}

fn build_beacon_bytes(state: &Mutex<LanServerState>, tcp_port: u16) -> Option<Vec<u8>> {
    let (device_id, device_name, pairing_active) = state.lock().ok().map(|guard| {
        let active = guard.active_pin.is_some()
            && guard
                .pin_expires_at
                .is_some_and(|exp| Instant::now() <= exp);
        (guard.device_id.clone(), guard.device_name.clone(), active)
    })?;
    let payload = DiscoveryBeaconPayload {
        app: DISCOVERY_APP_ID.to_string(),
        device_id,
        device_name,
        port: tcp_port,
        pairing_active,
        version: env!("CARGO_PKG_VERSION").to_string(),
    };
    serde_json::to_vec(&payload).ok()
}

/// Broadcasts a single LAN discovery probe and collects nearby Guitarist Tools peers.
pub fn discover_lan_peers(
    local_device_id: &str,
    known_peer_ids: &HashSet<String>,
    known_hosts: &HashSet<String>,
) -> Result<Vec<DiscoveredLanPeer>, String> {
    discover_lan_peers_on_port(
        DEFAULT_LAN_DISCOVERY_PORT,
        local_device_id,
        known_peer_ids,
        known_hosts,
        DEFAULT_DISCOVERY_WINDOW,
    )
}

fn discovery_targets(udp_port: u16) -> Vec<SocketAddr> {
    let mut targets = vec![
        SocketAddr::from((Ipv4Addr::BROADCAST, udp_port)),
        SocketAddr::from((Ipv4Addr::LOCALHOST, udp_port)),
    ];
    if let Ok(IpAddr::V4(local_v4)) = detect_local_lan_ip().parse::<IpAddr>()
        && !local_v4.is_loopback()
    {
        let octets = local_v4.octets();
        let subnet_broadcast = Ipv4Addr::new(octets[0], octets[1], octets[2], 255);
        let addr = SocketAddr::from((subnet_broadcast, udp_port));
        if !targets.contains(&addr) {
            targets.push(addr);
        }
    }
    targets
}

fn discover_lan_peers_on_port(
    udp_port: u16,
    local_device_id: &str,
    known_peer_ids: &HashSet<String>,
    known_hosts: &HashSet<String>,
    window: Duration,
) -> Result<Vec<DiscoveredLanPeer>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed opening LAN discovery socket: {e}"))?;
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(80)));

    for target in discovery_targets(udp_port) {
        let _ = socket.send_to(DISCOVERY_PROBE_MAGIC, target);
    }

    let deadline = Instant::now() + window;
    let mut found: HashMap<String, DiscoveredLanPeer> = HashMap::new();
    let mut buf = [0u8; MAX_UDP_PACKET_BYTES];

    while Instant::now() < deadline {
        match socket.recv_from(&mut buf) {
            Ok((len, src)) => {
                if !is_allowed_lan_ip(src.ip()) {
                    continue;
                }
                let raw = buf.get(..len).unwrap_or_default();
                let Ok(beacon) = serde_json::from_slice::<DiscoveryBeaconPayload>(raw) else {
                    continue;
                };
                if beacon.app != DISCOVERY_APP_ID
                    || beacon.port == 0
                    || beacon.device_id.trim().is_empty()
                    || beacon.device_id == local_device_id
                {
                    continue;
                }
                let host = format_peer_host(src.ip(), beacon.port);
                let already_paired =
                    known_peer_ids.contains(&beacon.device_id) || known_hosts.contains(&host);
                let peer = DiscoveredLanPeer {
                    device_id: beacon.device_id.clone(),
                    device_name: beacon.device_name,
                    host,
                    pairing_active: beacon.pairing_active,
                    version: beacon.version,
                    already_paired,
                };
                found.insert(beacon.device_id, peer);
            }
            Err(ref err)
                if matches!(
                    err.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => break,
        }
    }

    let mut peers: Vec<DiscoveredLanPeer> = found.into_values().collect();
    peers.sort_by(|a, b| {
        b.pairing_active.cmp(&a.pairing_active).then_with(|| {
            a.device_name
                .to_lowercase()
                .cmp(&b.device_name.to_lowercase())
        })
    });
    Ok(peers)
}

fn format_peer_host(ip: IpAddr, port: u16) -> String {
    match ip {
        IpAddr::V4(v4) => format!("{v4}:{port}"),
        IpAddr::V6(v6) => format!("[{v6}]:{port}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_active_lan_peer_and_filters_out_self() {
        let state = Arc::new(Mutex::new(LanServerState {
            device_id: "peer-device-123".to_string(),
            device_name: "Studio MacBook".to_string(),
            active_pin: Some("654321".to_string()),
            pin_expires_at: Some(Instant::now() + Duration::from_secs(60)),
            failed_pin_attempts: 0,
            authorized_tokens: Vec::new(),
            paired_clients: Vec::new(),
            last_sync_iso: None,
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let (udp_port, handle) =
            spawn_discovery_responder_on_port(Arc::clone(&state), 47_832, 0, Arc::clone(&stop))
                .expect("spawn responder");

        let peers = discover_lan_peers_on_port(
            udp_port,
            "different-client-id",
            &HashSet::new(),
            &HashSet::new(),
            Duration::from_millis(250),
        )
        .expect("discover");
        assert_eq!(peers.len(), 1);
        assert_eq!(peers[0].device_id, "peer-device-123");
        assert_eq!(peers[0].device_name, "Studio MacBook");
        assert!(peers[0].pairing_active);
        assert!(peers[0].host.ends_with(":47832"));
        assert!(!peers[0].already_paired);

        // Self-discovery must filter out matching device_id
        let self_peers = discover_lan_peers_on_port(
            udp_port,
            "peer-device-123",
            &HashSet::new(),
            &HashSet::new(),
            Duration::from_millis(160),
        )
        .expect("discover self");
        assert_eq!(self_peers, Vec::new());

        stop.store(true, Ordering::Relaxed);
        let _ = handle.join();
    }
}
