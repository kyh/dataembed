//! The bridge's wire format, as `packages/contract/src/bridge/bridge-frames.ts` defines it: a body
//! is frames back to back, each a tunnel id (16 bytes), its sequence number (u32), its kind (u8)
//! and its payload (u32 length, then the bytes). And the check of what the bridge connects to.

use std::collections::BTreeMap;
use std::fmt;
use std::net::IpAddr;

const TUNNEL_BYTES: usize = 16;
const HEADER_BYTES: usize = TUNNEL_BYTES + 4 + 1 + 4;

/// A write larger than this goes as several frames.
pub const MAX_FRAME_PAYLOAD: usize = 64 * 1024;

/// A close at this number ends a tunnel whatever came before it.
const ABORT_SEQ: u32 = u32::MAX;

/// Out-of-order frames a tunnel holds before it takes one as lost.
const MAX_HELD_FRAMES: usize = 64;

pub type TunnelId = [u8; TUNNEL_BYTES];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FrameKind {
    Data,
    Open,
    Close,
}

impl FrameKind {
    fn byte(self) -> u8 {
        match self {
            Self::Data => 0,
            Self::Open => 1,
            Self::Close => 2,
        }
    }

    fn from_byte(byte: u8) -> Option<Self> {
        match byte {
            0 => Some(Self::Data),
            1 => Some(Self::Open),
            2 => Some(Self::Close),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame {
    pub tunnel: TunnelId,
    pub seq: u32,
    pub kind: FrameKind,
    pub payload: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct FrameError(String);

impl fmt::Display for FrameError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for FrameError {}

impl Frame {
    #[cfg(test)]
    pub fn open(tunnel: TunnelId, seq: u32) -> Self {
        Self {
            tunnel,
            seq,
            kind: FrameKind::Open,
            payload: Vec::new(),
        }
    }

    /// `reason`: a socket error code and its message, or none for a plain close.
    pub fn close(tunnel: TunnelId, seq: u32, reason: Option<(&str, &str)>) -> Self {
        Self {
            tunnel,
            seq,
            kind: FrameKind::Close,
            payload: reason
                .map(|(code, message)| format!("{code}\n{message}").into_bytes())
                .unwrap_or_default(),
        }
    }

    /// Ends a tunnel the sender can't number a frame of: one it no longer knows, or as it stops.
    pub fn abort(tunnel: TunnelId, code: &str, message: &str) -> Self {
        Self::close(tunnel, ABORT_SEQ, Some((code, message)))
    }
}

/// `bytes` as data frames of at most `MAX_FRAME_PAYLOAD`, numbered on from `seq`.
pub fn data_frames(tunnel: TunnelId, seq: u32, bytes: &[u8]) -> Vec<Frame> {
    bytes
        .chunks(MAX_FRAME_PAYLOAD)
        .zip(seq..)
        .map(|(chunk, seq)| Frame {
            tunnel,
            seq,
            kind: FrameKind::Data,
            payload: chunk.to_vec(),
        })
        .collect()
}

pub fn encode(frames: &[Frame]) -> Vec<u8> {
    let mut body = Vec::with_capacity(
        frames
            .iter()
            .map(|frame| HEADER_BYTES + frame.payload.len())
            .sum(),
    );
    for frame in frames {
        body.extend_from_slice(&frame.tunnel);
        body.extend_from_slice(&frame.seq.to_be_bytes());
        body.push(frame.kind.byte());
        let length = u32::try_from(frame.payload.len()).unwrap_or(u32::MAX);
        body.extend_from_slice(&length.to_be_bytes());
        body.extend_from_slice(&frame.payload);
    }
    body
}

fn u32_at(bytes: &[u8], offset: usize) -> u32 {
    let mut word = [0; 4];
    word.copy_from_slice(&bytes[offset..offset + 4]);
    u32::from_be_bytes(word)
}

/// Frames as a body streams in, in chunks cut anywhere.
#[derive(Default)]
pub struct FrameReader {
    pending: Vec<u8>,
}

impl FrameReader {
    /// The frames this chunk completes; the rest waits for the next.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Frame>, FrameError> {
        self.pending.extend_from_slice(chunk);
        let mut frames = Vec::new();
        let mut offset = 0;
        while self.pending.len() - offset >= HEADER_BYTES {
            let header = &self.pending[offset..];
            let length = usize::try_from(u32_at(header, TUNNEL_BYTES + 5)).unwrap_or(usize::MAX);
            if length > MAX_FRAME_PAYLOAD {
                return Err(FrameError("a frame's payload is over its limit".into()));
            }
            if header.len() - HEADER_BYTES < length {
                break;
            }
            let kind = FrameKind::from_byte(header[TUNNEL_BYTES + 4])
                .ok_or_else(|| FrameError("a frame is of no known kind".into()))?;
            let mut tunnel = [0; TUNNEL_BYTES];
            tunnel.copy_from_slice(&header[..TUNNEL_BYTES]);
            frames.push(Frame {
                tunnel,
                seq: u32_at(header, TUNNEL_BYTES),
                kind,
                payload: header[HEADER_BYTES..HEADER_BYTES + length].to_vec(),
            });
            offset += HEADER_BYTES + length;
        }
        self.pending.drain(..offset);
        Ok(frames)
    }
}

/// One tunnel's frames in order: a repeat is dropped, an abort comes through at once, and one that
/// never arrives fails the tunnel once too many wait behind it.
#[derive(Default)]
pub struct FrameOrder {
    next: u32,
    held: BTreeMap<u32, Frame>,
}

impl FrameOrder {
    pub fn accept(&mut self, frame: Frame) -> Result<Vec<Frame>, FrameError> {
        if frame.seq == ABORT_SEQ {
            return Ok(vec![frame]);
        }
        if frame.seq < self.next || self.held.contains_key(&frame.seq) {
            return Ok(Vec::new());
        }
        self.held.insert(frame.seq, frame);
        if self.held.len() > MAX_HELD_FRAMES {
            return Err(FrameError(format!("frame {} was lost", self.next)));
        }
        let mut ready = Vec::new();
        while let Some(found) = self.held.remove(&self.next) {
            ready.push(found);
            self.next += 1;
        }
        Ok(ready)
    }
}

/// Why the bridge won't connect to `address`, or none when it will: loopback (a tunnel's local port),
/// private ranges, Tailscale's `100.64.0.0/10` and `fd7a:115c:a1e0::/48`, and public addresses pass;
/// link-local (a cloud machine's metadata service), multicast, broadcast, unspecified and reserved
/// ranges never do. An IPv4-mapped IPv6 address is judged as its IPv4 address.
pub fn address_problem(address: IpAddr) -> Option<String> {
    let judged = match address {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(address, IpAddr::V4),
        IpAddr::V4(_) => address,
    };
    let refused = match judged {
        IpAddr::V4(v4) => {
            v4.is_unspecified()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_broadcast()
                || v4.octets()[0] >= 240
        }
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_unspecified() || v6.is_multicast() || (first & 0xffc0) == 0xfe80
        }
    };
    refused.then(|| format!("{address} is in a range the bridge never connects to."))
}

#[cfg(test)]
mod tests {
    use super::*;

    const TUNNEL: TunnelId = [
        0x1f, 0x0e, 0x2d, 0x3c, 0x4b, 0x5a, 0x49, 0x68, 0x87, 0x76, 0x65, 0x54, 0x43, 0x32, 0x21,
        0x10,
    ];

    fn data(seq: u32, text: &str) -> Frame {
        Frame {
            tunnel: TUNNEL,
            seq,
            kind: FrameKind::Data,
            payload: text.as_bytes().to_vec(),
        }
    }

    fn read_all(body: &[u8], cut: usize) -> Result<Vec<Frame>, FrameError> {
        let mut reader = FrameReader::default();
        let mut frames = Vec::new();
        for chunk in body.chunks(cut) {
            frames.extend(reader.push(chunk)?);
        }
        Ok(frames)
    }

    #[test]
    fn encodes_the_bytes_the_server_reads() {
        let body = encode(&[data(7, "hi")]);
        let mut expected = TUNNEL.to_vec();
        expected.extend_from_slice(&[0, 0, 0, 7, 0, 0, 0, 0, 2, b'h', b'i']);
        assert_eq!(body, expected);
    }

    #[test]
    fn decodes_what_it_encodes_however_the_chunks_are_cut() {
        let frames = vec![
            Frame::open(TUNNEL, 0),
            data(1, "SELECT 1"),
            Frame::close(TUNNEL, 2, Some(("ECONNREFUSED", "refused"))),
        ];
        let body = encode(&frames);
        for cut in [1, 3, 7, body.len()] {
            assert_eq!(read_all(&body, cut), Ok(frames.clone()), "cut {cut}");
        }
    }

    #[test]
    fn refuses_an_unknown_kind_or_an_oversized_payload() {
        let mut unknown = encode(&[data(0, "x")]);
        unknown[20] = 9;
        assert!(read_all(&unknown, unknown.len()).is_err());
        let mut oversized = encode(&[data(0, "x")]);
        let too_long = u32::try_from(MAX_FRAME_PAYLOAD + 1).unwrap_or(u32::MAX);
        oversized[21..25].copy_from_slice(&too_long.to_be_bytes());
        assert!(read_all(&oversized, oversized.len()).is_err());
    }

    #[test]
    fn splits_a_large_write_into_numbered_frames() {
        let frames = data_frames(TUNNEL, 5, &vec![0; MAX_FRAME_PAYLOAD * 2 + 1]);
        let shapes: Vec<_> = frames
            .iter()
            .map(|frame| (frame.seq, frame.payload.len()))
            .collect();
        assert_eq!(
            shapes,
            vec![(5, MAX_FRAME_PAYLOAD), (6, MAX_FRAME_PAYLOAD), (7, 1)]
        );
    }

    #[test]
    fn puts_frames_in_order_drops_repeats_and_lets_an_abort_through() -> Result<(), FrameError> {
        let mut order = FrameOrder::default();
        assert_eq!(order.accept(data(1, "b"))?, Vec::new());
        let ready: Vec<_> = order
            .accept(data(0, "a"))?
            .iter()
            .map(|frame| frame.seq)
            .collect();
        assert_eq!(ready, vec![0, 1]);
        assert_eq!(order.accept(data(1, "b"))?, Vec::new());
        let abort = Frame::abort(TUNNEL, "STOPPED", "The bridge stopped.");
        assert_eq!(order.accept(abort.clone())?, vec![abort]);
        Ok(())
    }

    #[test]
    fn fails_a_tunnel_once_too_many_frames_wait_on_a_lost_one() {
        let mut order = FrameOrder::default();
        let failed = (1..100)
            .map(|seq| order.accept(data(seq, "x")))
            .any(|accepted| accepted.is_err());
        assert!(failed);
    }

    #[test]
    fn passes_loopback_private_tailscale_and_public_addresses() {
        for address in [
            "127.0.0.1",
            "::1",
            "10.1.2.3",
            "192.168.1.20",
            "100.64.0.1",
            "100.101.102.103",
            "fd7a:115c:a1e0::1",
            "8.8.8.8",
            "::ffff:127.0.0.1",
        ] {
            let parsed: IpAddr = address.parse().unwrap_or(IpAddr::from([0, 0, 0, 0]));
            assert_eq!(address_problem(parsed), None, "{address}");
        }
    }

    #[test]
    fn refuses_link_local_multicast_broadcast_unspecified_and_reserved() {
        for address in [
            "169.254.169.254",
            "fe80::1",
            "224.0.0.1",
            "ff02::1",
            "255.255.255.255",
            "0.0.0.0",
            "::",
            "240.0.0.1",
            "::ffff:169.254.169.254",
        ] {
            let parsed: IpAddr = address.parse().unwrap_or(IpAddr::from([0, 0, 0, 0]));
            assert!(address_problem(parsed).is_some(), "{address}");
        }
    }
}
