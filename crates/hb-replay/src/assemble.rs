//! Reconstruction of engine input from raw packets, in arrival order.
//!
//! One [`assemble`] call handles one stream: Classic EEG (one packet per electrode, 12 samples),
//! Classic PPG (one packet per optical channel, 6 samples), motion (an accelerometer and a
//! gyroscope packet with the same counter, 3 samples each), and the Athena streams (one packet
//! holding every channel). A stream has `n_ch` packet channels; each packet carries `width`
//! interleaved columns (1 for a Classic electrode, 3 for an IMU axis triple, every electrode for
//! Athena). A frame for counter k is complete once every packet channel's packet for k has
//! arrived.
//!
//! Rules (they mirror what a live reader can do, and are documented in README.md):
//! - Counters are unwrapped per segment: the unwrapped value chosen is the one closest to the
//!   largest seen so far plus the packets the arrival time says have passed (this also unwraps an
//!   8-bit Athena counter across a gap of more than 256 packets).
//! - Frames are emitted in counter order, at the arrival of the packet that completes them. A
//!   frame whose packets have not all arrived once a packet for a counter 3 or more later has
//!   arrived (`DROP_AFTER`) is dropped: the engine sees a gap and repairs or gates it itself.
//!   A packet for a counter already emitted or dropped is late and discarded.
//! - A `ble` reconnect starts a new segment (counters restart). The new segment's indices
//!   continue from the arrival-time estimate:
//!   `base = prev_end + round(elapsed_s * rate / n) * n - n` (never below `prev_end`), where
//!   `elapsed_s` is the time between the last frame of the old segment and the first frame of the
//!   new one, both stamped at arrival of their last sample. (The `- n` is there because both
//!   arrivals mark the end of a packet.)

use crate::jsonl::Packet;
use std::collections::BTreeMap;

/// A frame is dropped once a packet this many counters later has arrived.
pub const DROP_AFTER: i64 = 3;

#[derive(Clone, Debug)]
pub struct StreamSpec {
    /// Packet channels that make a complete frame.
    pub n_ch: usize,
    /// Interleaved columns in each packet's data.
    pub width: usize,
    /// Sample rate, Hz.
    pub rate: f64,
    /// Counter modulus: 65536 (Classic) or 256 (Athena).
    pub modulus: u32,
}

/// One complete frame: `n` samples of every column, interleaved channel-major per sample in
/// packet-channel order, then column order.
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub segment: usize,
    /// Unwrapped counter within its segment.
    pub k: i64,
    pub first_index: u64,
    pub n: usize,
    /// Arrival of the packet that completed the frame (the clock offset uses this).
    pub arrival_ms: f64,
    /// Arrival of the packet at which the frame could be emitted in counter order (a frame held
    /// behind an incomplete earlier one is pushed when that one is dropped). Replay pushes here.
    pub emit_ms: f64,
    pub data: Vec<f64>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChannelStats {
    pub packets: u64,
    /// Sum over segments of (last counter - first counter + 1).
    pub expected: u64,
    pub duplicates: u64,
    pub late: u64,
    /// Largest time between consecutive packets of this channel within a segment, ms.
    pub max_gap_ms: f64,
    /// Every inter-arrival time within a segment, ms.
    pub inter_arrival_ms: Vec<f64>,
    pub first_ms: Option<f64>,
    pub last_ms: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Assembled {
    pub frames: Vec<Frame>,
    pub channels: Vec<ChannelStats>,
    /// Frames dropped because a packet channel never delivered them.
    pub dropped_incomplete: u64,
    /// Counters no packet channel delivered (whole-frame losses seen as index jumps).
    pub missing_whole: u64,
    pub segments: usize,
    /// Samples per packet (per column).
    pub per_packet: usize,
}

struct Slot {
    parts: Vec<Option<Vec<f64>>>,
    arrival_ms: f64,
}

struct Seg {
    ref_k: Option<i64>,
    ref_ms: f64,
    max_k: i64,
    next_emit: Option<i64>,
    k0: Option<i64>,
    base: u64,
    pending: BTreeMap<i64, Slot>,
    ch_first: Vec<Option<i64>>,
    ch_last: Vec<Option<i64>>,
    ch_last_ms: Vec<Option<f64>>,
    last_emitted: Option<i64>,
}

impl Seg {
    fn new(n_ch: usize) -> Seg {
        Seg { ref_k: None, ref_ms: 0.0, max_k: i64::MIN, next_emit: None, k0: None, base: 0, pending: BTreeMap::new(), ch_first: vec![None; n_ch], ch_last: vec![None; n_ch], ch_last_ms: vec![None; n_ch], last_emitted: None }
    }
}

fn unwrap(seg: &Seg, raw: u32, t_ms: f64, spec: &StreamSpec, per_packet: usize) -> i64 {
    let m = spec.modulus as i64;
    let Some(r) = seg.ref_k else { return raw as i64 };
    let adv = ((t_ms - seg.ref_ms).max(0.0) / 1000.0) * spec.rate / per_packet as f64;
    let target = r as f64 + adv;
    // Candidate raw + j m closest to target.
    let j = libm::round((target - raw as f64) / m as f64) as i64;
    let mut best = raw as i64 + j * m;
    for c in [best - m, best + m] {
        if (c as f64 - target).abs() < (best as f64 - target).abs() {
            best = c;
        }
    }
    best
}

/// Assemble one stream. `breaks_ms`: arrival times of `ble` reconnect events, ascending.
pub fn assemble(packets: &[Packet], spec: &StreamSpec, breaks_ms: &[f64]) -> Assembled {
    let mut out = Assembled { channels: vec![ChannelStats::default(); spec.n_ch], segments: 0, ..Default::default() };
    let Some(first) = packets.iter().find(|p| p.ch < spec.n_ch && !p.data.is_empty()) else {
        return out;
    };
    let per_packet = (first.data.len() / spec.width.max(1)).max(1);
    out.per_packet = per_packet;
    let mut seg = Seg::new(spec.n_ch);
    let mut seg_id = 0usize;
    let mut next_break = 0usize;
    let mut prev_end: Option<(u64, f64)> = None; // (end index, arrival ms) of the last emitted frame
    let mut started = false;
    let mut last_ms = 0.0f64;

    let finish = |seg: &mut Seg, out: &mut Assembled, prev_end: &mut Option<(u64, f64)>, seg_id: usize, flush: bool, now_ms: f64| {
        // Emit in counter order; drop incomplete heads that are out of reach (or all, on flush).
        while let Some((&k, slot)) = seg.pending.iter().next() {
            let complete = slot.parts.iter().all(Option::is_some);
            if complete {
                let slot = seg.pending.remove(&k).expect("head");
                if seg.k0.is_none() {
                    seg.k0 = Some(k);
                    seg.base = match *prev_end {
                        None => 0,
                        Some((end, t_end)) => {
                            let elapsed = (slot.arrival_ms - t_end) / 1000.0;
                            let pp = per_packet as f64;
                            let est = end as f64 + libm::round(elapsed * spec.rate / pp) * pp - pp;
                            (est.max(end as f64)) as u64
                        }
                    };
                }
                if let Some(le) = seg.last_emitted {
                    out.missing_whole += (k - le - 1).max(0) as u64;
                }
                let first_index = seg.base + ((k - seg.k0.expect("k0")) as u64) * per_packet as u64;
                let parts: Vec<Vec<f64>> = slot.parts.into_iter().map(|p| p.expect("complete")).collect();
                let n = parts.iter().map(|p| p.len() / spec.width.max(1)).min().unwrap_or(0);
                let mut data = Vec::with_capacity(n * spec.n_ch * spec.width);
                for i in 0..n {
                    for p in &parts {
                        data.extend_from_slice(&p[i * spec.width..(i + 1) * spec.width]);
                    }
                }
                *prev_end = Some((first_index + per_packet as u64, slot.arrival_ms));
                out.frames.push(Frame { segment: seg_id, k, first_index, n, arrival_ms: slot.arrival_ms, emit_ms: now_ms.max(slot.arrival_ms), data });
                seg.next_emit = Some(k + 1);
                seg.last_emitted = Some(k);
            } else if flush || k <= seg.max_k - DROP_AFTER {
                seg.pending.remove(&k);
                out.dropped_incomplete += 1;
                seg.next_emit = Some(k + 1);
                if let Some(le) = seg.last_emitted {
                    out.missing_whole += (k - le - 1).max(0) as u64;
                }
                seg.last_emitted = Some(k);
            } else {
                break;
            }
        }
    };

    let close_seg = |seg: &Seg, out: &mut Assembled| {
        for c in 0..spec.n_ch {
            if let (Some(a), Some(b)) = (seg.ch_first[c], seg.ch_last[c]) {
                out.channels[c].expected += (b - a + 1).max(0) as u64;
            }
        }
    };

    for p in packets {
        if p.ch >= spec.n_ch || p.data.is_empty() {
            continue;
        }
        // A reconnect between the previous packet and this one starts a new segment.
        let mut broke = false;
        while next_break < breaks_ms.len() && breaks_ms[next_break] <= p.t_ms {
            next_break += 1;
            broke = true;
        }
        if broke && started {
            finish(&mut seg, &mut out, &mut prev_end, seg_id, true, last_ms);
            close_seg(&seg, &mut out);
            seg = Seg::new(spec.n_ch);
            seg_id += 1;
        }
        started = true;
        last_ms = p.t_ms;
        let k = unwrap(&seg, p.seq, p.t_ms, spec, per_packet);
        if seg.ref_k.is_none_or(|r| k > r) {
            seg.ref_k = Some(k);
            seg.ref_ms = p.t_ms;
        }
        let st = &mut out.channels[p.ch];
        st.packets += 1;
        st.first_ms.get_or_insert(p.t_ms);
        st.last_ms = Some(p.t_ms);
        if let Some(prev) = seg.ch_last_ms[p.ch] {
            let d = p.t_ms - prev;
            st.inter_arrival_ms.push(d);
            if d > st.max_gap_ms {
                st.max_gap_ms = d;
            }
        }
        seg.ch_last_ms[p.ch] = Some(p.t_ms);
        seg.ch_first[p.ch] = Some(seg.ch_first[p.ch].map_or(k, |a| a.min(k)));
        seg.ch_last[p.ch] = Some(seg.ch_last[p.ch].map_or(k, |a| a.max(k)));
        if seg.next_emit.is_some_and(|ne| k < ne) {
            st.late += 1;
            continue;
        }
        let slot = seg.pending.entry(k).or_insert_with(|| Slot { parts: vec![None; spec.n_ch], arrival_ms: p.t_ms });
        if slot.parts[p.ch].is_some() {
            out.channels[p.ch].duplicates += 1;
            continue;
        }
        slot.parts[p.ch] = Some(p.data.clone());
        slot.arrival_ms = p.t_ms;
        seg.max_k = seg.max_k.max(k);
        finish(&mut seg, &mut out, &mut prev_end, seg_id, false, p.t_ms);
    }
    if started {
        finish(&mut seg, &mut out, &mut prev_end, seg_id, true, last_ms);
        close_seg(&seg, &mut out);
        out.segments = seg_id + 1;
    }
    out
}

/// Offline clock offset: min over frames of (arrival_s - end_index / rate), the minimum-latency
/// estimate. A sample with index i was taken at host time `offset + i / rate`.
pub fn offset_s(frames: &[Frame], rate: f64) -> Option<f64> {
    frames.iter().map(|f| f.arrival_ms / 1000.0 - (f.first_index + f.n as u64) as f64 / rate).reduce(f64::min)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pk(t_ms: f64, seq: u32, ch: usize, v: f64) -> Packet {
        Packet { t_ms, seq, ch, data: vec![v; 12] }
    }

    fn eeg() -> StreamSpec {
        StreamSpec { n_ch: 4, width: 1, rate: 256.0, modulus: 65536 }
    }

    /// Packets for counters `seqs`, every channel, 46.875 ms apart.
    fn run(seqs: &[u32], skip: &[(u32, usize)]) -> Vec<Packet> {
        let mut v = Vec::new();
        for (i, &s) in seqs.iter().enumerate() {
            for ch in 0..4 {
                if !skip.contains(&(s, ch)) {
                    v.push(pk(i as f64 * 46.875 + ch as f64 * 0.1, s, ch, s as f64));
                }
            }
        }
        v
    }

    #[test]
    fn unwraps_16_bit_counter() {
        let seqs: Vec<u32> = (65530..65536).chain(0..6).collect();
        let a = assemble(&run(&seqs, &[]), &eeg(), &[]);
        assert_eq!(a.frames.len(), 12);
        let idx: Vec<u64> = a.frames.iter().map(|f| f.first_index).collect();
        assert_eq!(idx, (0..12).map(|i| i * 12).collect::<Vec<_>>());
        assert_eq!(a.channels[0].expected, 12);
        assert_eq!(a.dropped_incomplete, 0);
    }

    #[test]
    fn frame_interleaves_channels() {
        let a = assemble(&run(&[5], &[]), &eeg(), &[]);
        assert_eq!(a.frames[0].data.len(), 48);
        assert_eq!(&a.frames[0].data[0..4], &[5.0, 5.0, 5.0, 5.0]);
        assert_eq!(a.frames[0].n, 12);
    }

    #[test]
    fn drops_incomplete_after_three_later_counters() {
        // Channel 2's packet for counter 12 never arrives.
        let a = assemble(&run(&(10..20).collect::<Vec<_>>(), &[(12, 2)]), &eeg(), &[]);
        assert_eq!(a.dropped_incomplete, 1);
        let ks: Vec<i64> = a.frames.iter().map(|f| f.k).collect();
        assert!(!ks.contains(&12));
        // Indices keep their place: the frame after the gap is at (13 - 10) * 12.
        let f13 = a.frames.iter().find(|f| f.k == 13).unwrap();
        assert_eq!(f13.first_index, 36);
        // Counter 12's frame was dropped only after counter 15 arrived, so 13 is emitted then.
        assert!(f13.emit_ms >= 5.0 * 46.875);
        assert!(f13.arrival_ms < 5.0 * 46.875);
    }

    #[test]
    fn whole_frame_loss_is_an_index_jump() {
        let a = assemble(&run(&[1, 2, 3, 6, 7], &[]), &eeg(), &[]);
        assert_eq!(a.frames.len(), 5);
        assert_eq!(a.frames[3].first_index, 60);
        assert_eq!(a.missing_whole, 2);
        assert_eq!(a.channels[0].expected, 7);
    }

    #[test]
    fn late_and_duplicate_packets_are_discarded() {
        let mut p = run(&[1, 2, 3, 4, 5, 6], &[]);
        p.push(pk(400.0, 2, 0, 0.0)); // late: counter 2 is long emitted
        let a = assemble(&p, &eeg(), &[]);
        assert_eq!(a.channels[0].late, 1);
        let mut q = run(&[1], &[(1, 3)]);
        q.push(pk(1.0, 1, 0, 9.0)); // duplicate of channel 0
        q.push(pk(2.0, 1, 3, 9.0));
        let b = assemble(&q, &eeg(), &[]);
        assert_eq!(b.channels[0].duplicates, 1);
        assert_eq!(b.frames.len(), 1);
    }

    #[test]
    fn reconnect_starts_segment_from_arrival_estimate() {
        let mut p = run(&[100, 101, 102, 103], &[]);
        // 2 s later the counters restart at 0.
        let t_last = 3.0 * 46.875 + 0.3;
        for (i, s) in (0..4u32).enumerate() {
            for ch in 0..4 {
                p.push(pk(t_last + 2000.0 + i as f64 * 46.875 + ch as f64 * 0.1, s, ch, 0.0));
            }
        }
        let a = assemble(&p, &eeg(), &[t_last + 1500.0]);
        assert_eq!(a.segments, 2);
        assert_eq!(a.frames.len(), 8);
        let f = &a.frames[4];
        assert_eq!(f.segment, 1);
        // prev end 48; elapsed 2.0 s -> 512 samples = 42.67 packets -> 43 * 12 - 12 = 504.
        assert_eq!(f.first_index, 48 + 504);
        assert_eq!(a.frames[5].first_index, 48 + 504 + 12);
        let off = offset_s(&a.frames, 256.0).unwrap();
        assert!(off.abs() < 0.1, "offset {off}");
    }

    #[test]
    fn athena_8_bit_counter_unwraps_across_long_gap() {
        // One packet per frame, 4 channels x 4 samples interleaved; 8-bit counter.
        let spec = StreamSpec { n_ch: 1, width: 4, rate: 256.0, modulus: 256 };
        let dt = 4.0 / 256.0 * 1000.0;
        let mut p = Vec::new();
        for i in 0..10u32 {
            p.push(Packet { t_ms: i as f64 * dt, seq: i % 256, ch: 0, data: vec![0.0; 16] });
        }
        // 300 packets lost (more than one wrap), then the counter continues.
        for i in 310..315u32 {
            p.push(Packet { t_ms: i as f64 * dt, seq: i % 256, ch: 0, data: vec![0.0; 16] });
        }
        let a = assemble(&p, &spec, &[]);
        assert_eq!(a.per_packet, 4);
        assert_eq!(a.frames.last().unwrap().first_index, 314 * 4);
    }
}
