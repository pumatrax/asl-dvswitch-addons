# stfu2dashboard

DVSwitch's **STFU** mode connects to BrandMeister as a terminal over the **Rewind** protocol. That keeps a talkgroup flowing without a static subscription. The catch is that the traffic never passes MMDVM_Bridge, and the stock DVSwitch dashboard (`/dvswitch/`) only parses `/var/log/mmdvm/MMDVM_Bridge-<date>.log`, so STFU callers never appear.

This service closes that gap:

1. **Call start/end:** it follows `/var/log/dvswitch/STFU.log` (`ODMR Begin Tx` / `ODMR End Tx`).
2. **Call sign:** it looks up each DMR ID on demand in `/var/lib/dvswitch/subscriber_ids.csv`, with a small LRU cache instead of loading 300k+ rows.
3. **Quality:** it reads STFU's Rewind packets from BrandMeister **passively**.
   - It uses a raw socket with a kernel BPF filter for UDP source port 54006, and **never sends anything**.
   - **Packet loss:** gaps in the voice-packet sequence numbers (type `0x0920`). Keepalives use their own counter and are ignored.
   - **BER:** each 27-byte payload is 3 × 72-bit AMBE+2 frames. Golay(24,12) on A and Golay(23,12) on B (whitened by the PRNG seeded from A's data) give the corrected-bit count per 141 protected bits per burst, the same method as MMDVMHost's AMBEFEC.
     - Validated on live traffic: clean calls decode at 0 errors, and random data reads about 13%.
   - **Jitter:** RFC 3550-style smoothed deviation from the 60 ms burst pacing, plus the largest gap.
   - **Call boundaries:** `0x0911` voice LC header and `0x0912` terminator.
   - Calls are matched to log entries by **time overlap**, so back-to-back callers don't swap stats.
4. **Output:** it appends MMDVM_Bridge-format lines, so the dashboard lists the call:
   ```
   M: 2026-01-01 12:00:00.000 DMR Slot 2, received network voice header from N0CALL to TG 91
   M: 2026-01-01 12:00:16.700 DMR Slot 2, received network end of voice transmission, 16.7 seconds, 0% packet loss, BER: 0.0%
   ```
   - If the packet reader isn't available, loss and BER are written as `---` rather than made up.
   - Jitter isn't something the dashboard can show, so it goes to the journal:
     ```
     journalctl -u stfu2dashboard -f
     N0CALL (1234567) TG 91: 16.7s, 276 pkts, lost 0 (0%), BER 0.0%, jitter 18.9 ms, max gap 152 ms
     ```

It only writes while Analog_Bridge is in STFU mode (`/tmp/ABInfo_*.json` → `tlv.ambe_mode == "STFU"`), so DMR, YSF and the other modes are never doubled.

## What to expect
- **BER is almost always 0.0% on network calls.** Most hotspots and repeaters (MMDVMHost) correct and re-encode the AMBE FEC before sending to the network, so only systems that pass the raw frames through show BER. MMDVM_Bridge reports the same thing in normal DMR mode.
- **Loss** is usually 0%. Occasional non-zero calls are real.
- **Jitter / max gap** is the number that reflects *your* link, such as Wi-Fi. Repeated gaps of several hundred ms line up with choppy audio.
- RSSI doesn't exist for network calls in any mode.

## Install
```sh
sudo install -m755 stfu2dashboard.py /usr/local/bin/
sudo install -m644 stfu2dashboard.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now stfu2dashboard
```
- **Load:** about 1–2% of one Pi 3 core during calls and about 14 MB RAM.
- **Sandboxing:** the unit keeps CAP_NET_RAW only, runs on a read-only filesystem except `/var/log/mmdvm`, and has a 64 MB memory cap.
- **Config:** paths, the Rewind port (54006) and the slot are constants at the top of the script.

**Remove:** `sudo systemctl disable --now stfu2dashboard`

## Known limits
- The first call after a service restart may get partial stats.
- It assumes STFU's default log format and BrandMeister's Rewind port 54006.
