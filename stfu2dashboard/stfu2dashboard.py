#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""stfu2dashboard: show STFU (BrandMeister Rewind) calls on the DVSwitch dashboard.

The stock DVSwitch dashboard (/dvswitch/) only parses
/var/log/mmdvm/MMDVM_Bridge-YYYY-MM-DD.log. In STFU mode traffic never passes
MMDVM_Bridge, so this service:

  1. follows /var/log/dvswitch/STFU.log for call start/end,
  2. passively reads STFU's Rewind packets from BrandMeister (raw socket,
     kernel-filtered to UDP source port 54006; never sends anything) and
     measures per call: packet loss (sequence gaps), BER (AMBE+2 Golay FEC,
     same method as MMDVMHost) and jitter (RFC 3550 style, vs 60 ms pacing),
  3. appends MMDVM_Bridge-format voice header / end lines (call sign from
     the DVSwitch subscriber list) so the dashboard lists the call.

Only writes while Analog_Bridge reports ambe_mode STFU (/tmp/ABInfo_*.json).
Per-call quality incl. jitter is printed to the journal:
    journalctl -u stfu2dashboard
Remove: systemctl disable --now stfu2dashboard
"""
import calendar
import ctypes
import functools
import glob
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time

STFU_LOG = "/var/log/dvswitch/STFU.log"
MMDVM_LOG = "/var/log/mmdvm/MMDVM_Bridge-{date}.log"
SUBSCRIBERS = "/var/lib/dvswitch/subscriber_ids.csv"
REWIND_PORT = 54006
SLOT = 2
FRAME_SEC = 0.06

BEGIN_RE = re.compile(
    r"^\w: (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d+) DMR, ODMR Begin Tx: "
    r"src = (\d+), dst = (\d+) \((GROUP|PRIVATE)\)")
END_RE = re.compile(
    r"^\w: (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d+) DMR, ODMR End Tx:"
    r"DMR frame count was (\d+) frames")


def log(msg):
    print(msg, flush=True)


# --------------------------------------------------------------------------
# AMBE+2 72-bit frame FEC error counting (A: Golay 24,12; B: Golay 23,12
# whitened by PRNG seeded from A's data; C: unprotected). 141 bits/burst.
# --------------------------------------------------------------------------
A_TABLE = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68,
           1, 5, 9, 13, 17, 21]
B_TABLE = [25, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69,
           2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42]
GOLAY_POLY = 0xC75
BITS_PER_BURST = 141


def _parity11(data12):
    reg = data12 << 11
    for bit in range(22, 10, -1):
        if reg & (1 << bit):
            reg ^= GOLAY_POLY << (bit - 11)
    return reg & 0x7FF


def _syndrome(word23):
    return (word23 & 0x7FF) ^ _parity11(word23 >> 11)


ENC23 = [(d << 11) | _parity11(d) for d in range(4096)]
SYN_TABLE = [0] * 2048
for _i in range(23):
    for _j in range(_i, 23):
        for _k in range(_j, 23):
            _e = (1 << _i) | (1 << _j) | (1 << _k)
            SYN_TABLE[_syndrome(_e)] = _e


def _prng(data12):
    pr, mask = 16 * data12, 0
    for _ in range(23):
        pr = (173 * pr + 13849) & 0xFFFF
        mask = (mask << 1) | (pr >> 15)
    return mask


PRNG = [_prng(d) for d in range(4096)]


def _pick(f, table):
    v = 0
    for pos in table:
        v = (v << 1) | ((f >> (71 - pos)) & 1)
    return v


def frame_errors(frame9):
    f = int.from_bytes(frame9, "big")
    a = _pick(f, A_TABLE)
    a23 = a >> 1
    data = (a23 ^ SYN_TABLE[_syndrome(a23)]) >> 11
    cw = ENC23[data]
    cw24 = (cw << 1) | (bin(cw).count("1") & 1)
    b = _pick(f, B_TABLE) ^ PRNG[data]
    return bin(cw24 ^ a).count("1") + bin(SYN_TABLE[_syndrome(b)]).count("1")


def burst_errors(payload27):
    return (frame_errors(payload27[0:9]) + frame_errors(payload27[9:18])
            + frame_errors(payload27[18:27]))


# --------------------------------------------------------------------------
# Passive Rewind sniffer
# --------------------------------------------------------------------------
class CallStats:
    def __init__(self, t):
        self.start = t
        self.last = t
        self.closed = False
        self.packets = 0
        self.missing = 0
        self.last_seq = None
        self.errors = 0
        self.bits = 0
        self.jitter = 0.0
        self.max_gap = 0.0
        self.prev_arrival = None

    def audio(self, t, seq, payload):
        if self.last_seq is not None:
            gap = (seq - self.last_seq - 1) & 0xFFFFFFFF
            if gap < 1000:
                self.missing += gap
        self.last_seq = seq
        self.packets += 1
        if len(payload) >= 27:
            self.errors += burst_errors(payload[:27])
            self.bits += BITS_PER_BURST
        if self.prev_arrival is not None:
            delta = t - self.prev_arrival
            self.max_gap = max(self.max_gap, delta)
            self.jitter += (abs(delta - FRAME_SEC) - self.jitter) / 16.0
        self.prev_arrival = t
        self.last = t

    def loss_pct(self):
        total = self.packets + self.missing
        return 100.0 * self.missing / total if total else 0.0

    def ber_pct(self):
        return 100.0 * self.errors / self.bits if self.bits else 0.0


def _bpf_src_udp_port(port):
    # Filter for SOCK_DGRAM/ETH_P_IP (offsets from IP header):
    # IPv4 UDP, not a fragment, source port == port.
    ins = [
        (0x30, 0, 0, 9),           # ldb [9]          protocol
        (0x15, 0, 5, 17),          # jeq #17          else drop
        (0x28, 0, 0, 6),           # ldh [6]          flags/frag
        (0x45, 3, 0, 0x1FFF),      # jset #0x1fff     fragment -> drop
        (0xB1, 0, 0, 0),           # ldxb 4*([0]&0xf) IP header length
        (0x48, 0, 0, 0),           # ldh [x+0]        UDP source port
        (0x15, 1, 0, port),        # jeq #port        -> accept
        (0x06, 0, 0, 0),           # ret #0           drop
        (0x06, 0, 0, 0x40000),     # ret #262144      accept
    ]
    raw = b"".join(struct.pack("HBBI", *i) for i in ins)
    buf = ctypes.create_string_buffer(raw)
    prog = struct.pack("@HP", len(ins), ctypes.addressof(buf))
    return buf, prog


class Sniffer(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.lock = threading.Lock()
        self.current = None
        self.finished = []  # recent closed calls
        self.ok = False

    def _close(self):
        if self.current:
            self.current.closed = True
            self.finished.append(self.current)
            self.finished = self.finished[-5:]
            self.current = None

    def run(self):
        while True:
            try:
                self._loop()
            except Exception as exc:  # keep the log translator alive regardless
                self.ok = False
                log(f"sniffer error: {exc!r}; retrying in 10 s")
                time.sleep(10)

    def _loop(self):
        s = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.ntohs(0x0800))
        self._bpf = _bpf_src_udp_port(REWIND_PORT)  # keep buffer alive
        s.setsockopt(socket.SOL_SOCKET, 26, self._bpf[1])  # SO_ATTACH_FILTER
        s.settimeout(1.0)
        self.ok = True
        log(f"sniffer: reading Rewind packets from UDP port {REWIND_PORT}")
        while True:
            try:
                pkt, addr = s.recvfrom(2048)
            except socket.timeout:
                pkt = None
            now = time.time()
            with self.lock:
                if self.current and now - self.current.last > 1.5:
                    self._close()
                if not pkt or addr[2] == socket.PACKET_OUTGOING:
                    continue
                ihl = (pkt[0] & 0x0F) * 4
                pl = pkt[ihl + 8:]
                if len(pl) < 18 or pl[:8] != b"REWIND01":
                    continue
                rtype, _flags, seq, length = struct.unpack("<HHIH", pl[8:18])
                if rtype == 0x0911:          # voice LC header: new call
                    self._close()
                    self.current = CallStats(now)
                elif rtype == 0x0920:        # DMR audio frame (3 AMBE)
                    if self.current is None:
                        self.current = CallStats(now)
                    self.current.audio(now, seq, pl[18:18 + length])
                elif rtype == 0x0912:        # terminator with LC
                    if self.current:
                        self.current.last = now
                    self._close()

    def take_call(self, end_epoch, duration):
        """Stats for the call STFU says ended at end_epoch after `duration` s.

        Matched by time overlap, so a caller who keys up right after the
        previous one ends doesn't get mixed up with that previous call.
        """
        lo, hi = end_epoch - duration - 1.0, end_epoch + 1.0
        with self.lock:
            cands = [c for c in self.finished if c.packets]
            if self.current and self.current.packets:
                cands.append(self.current)
            best, best_overlap = None, 0.0
            for c in cands:
                overlap = min(c.last, hi) - max(c.start, lo)
                if overlap > best_overlap:
                    best, best_overlap = c, overlap
            if best is None:
                return None
            if best is self.current:
                self._close()
            self.finished = [c for c in self.finished if c is not best]
            return best


# --------------------------------------------------------------------------
# Log translation
# --------------------------------------------------------------------------
@functools.lru_cache(maxsize=512)
def callsign(dmr_id):
    # Look up on demand instead of holding 300k+ entries in RAM.
    try:
        out = subprocess.run(["grep", "-m1", f"^{dmr_id},", SUBSCRIBERS],
                             capture_output=True, text=True, timeout=5).stdout
        parts = out.split(",")
        if len(parts) >= 2 and parts[1].strip():
            return parts[1].strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return dmr_id


def stfu_mode_active():
    for path in glob.glob("/tmp/ABInfo_*.json"):
        try:
            with open(path) as f:
                mode = json.load(f).get("tlv", {}).get("ambe_mode", "")
            if str(mode).upper() == "STFU":
                return True
        except (OSError, ValueError):
            continue
    return False


def emit(date, clock, text):
    line = f"M: {date} {clock[:12]} DMR Slot {SLOT}, {text}\n"
    fd = os.open(MMDVM_LOG.format(date=date),
                 os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    try:
        os.write(fd, line.encode())
    finally:
        os.close(fd)


def follow(path):
    """Yield new complete lines, surviving logrotate (rename or truncate)."""
    f, inode, pending, first = None, None, "", True
    while True:
        if f is None:
            try:
                f = open(path, encoding="utf-8", errors="replace")
                inode = os.fstat(f.fileno()).st_ino
                if first:
                    f.seek(0, os.SEEK_END)  # don't replay history on start
                    first = False
            except OSError:
                time.sleep(2)
                continue
            pending = ""
        line = f.readline()
        if line:
            pending += line
            if pending.endswith("\n"):
                yield pending
                pending = ""
            continue
        time.sleep(0.3)
        try:
            st = os.stat(path)
            if st.st_ino != inode or st.st_size < f.tell():
                f.close()
                f = None
        except OSError:
            f.close()
            f = None


def main():
    sniffer = Sniffer()
    sniffer.start()
    open_call = None  # (call, tg, src)
    for line in follow(STFU_LOG):
        m = BEGIN_RE.match(line)
        if m:
            date, clock, src, dst, _kind = m.groups()
            if not stfu_mode_active():
                open_call = None
                continue
            call = callsign(src)
            emit(date, clock, f"received network voice header from {call} to TG {dst}")
            open_call = (call, dst, src)
            continue
        m = END_RE.match(line)
        if m and open_call:
            date, clock, frames = m.groups()
            secs = int(frames) * FRAME_SEC
            time.sleep(0.2)  # let the sniffer see the terminator packet
            end_epoch = calendar.timegm(time.strptime(f"{date} {clock[:8]}", "%Y-%m-%d %H:%M:%S")) \
                + float("0" + clock[8:12])  # STFU logs UTC
            stats = sniffer.take_call(end_epoch, secs) if sniffer.ok else None
            if stats:
                loss = f"{stats.loss_pct():.0f}%"
                ber = f"{stats.ber_pct():.1f}%"
                log(f"{open_call[0]} ({open_call[2]}) TG {open_call[1]}: "
                    f"{secs:.1f}s, {stats.packets} pkts, lost {stats.missing} "
                    f"({loss}), BER {ber}, jitter {stats.jitter * 1000:.1f} ms, "
                    f"max gap {stats.max_gap * 1000:.0f} ms")
            else:
                loss, ber = "---%", "---"
            emit(date, clock, "received network end of voice transmission, "
                 f"{secs:.1f} seconds, {loss} packet loss, BER: {ber}")
            open_call = None


if __name__ == "__main__":
    sys.exit(main())
