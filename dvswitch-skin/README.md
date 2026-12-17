# dvswitch-skin

A modern dark/light theme for two stock node web pages:
- the **DVSwitch dashboard** (`/dvswitch/`, package `dvswitch-dashboard`)
- **AllScan** (`/allscan/`)

**No files of either app are modified.** Apache's `mod_substitute` adds a stylesheet and a script to the HTML as it's served. Package updates and AllScan's own updater keep working, and **Classic** in the page header switches back to the original look at any time.

The Light, Dark and Classic choice is shared between both pages on the same host and remembered in the browser. URL options, also remembered: `?theme=light`, `?theme=dark`, `?skin=classic`, `?skin=modern`.

## DVSwitch dashboard (`skin.css`, `skin.js`, `lookup.php`)
- **Big "On air now / Last heard" card**, built from the dashboard's own Last Heard table after each refresh:
  - call sign with a QRZ link, plus first name
  - talkgroup, mode and timeslot
  - live: pulsing border and a running timer
  - idle: "x ago", duration, loss, BER
  - recent-callers strip
- **RX Monitor fix:** the stock player opens `ws://<host>:8080`, which browsers block on an **https** page (mixed content), so you hear nothing. The skin routes it through the dashboard's existing Apache websocket proxy, `wss://<host>/dvswitch/ws/8080`. The button **blinks red** while audio is playing.
- **Phones:** adds a viewport tag. Last Heard and activity come first, the status panel after, and the wide table scrolls inside its card.
- `lookup.php?call=N0CALL` → `{"call":"N0CALL","name":"..."}`
  - It validates the input and greps `/var/lib/mmdvm/DMRIds.dat`.
  - The dashboard's own `DISPLAYNAME=YES` option re-reads the multi-MB ID file every 1.5 s, which is heavy on a Pi. This lookup avoids that.

## AllScan (`allscan.css`, `allscan.js`)
- Cards, cleaner tables and inputs.
- **Connect** is green, **Disconnect** is red, and **Monitor** / **Local Mon** are blue.
- **Node status banner**, following AllScan's live updates:
  - Idle / Receiving local radio (COS) / Transmitting (PTT) / Receiving from a link
  - link count and link chips, with keyed links highlighted
  - Nodes that aren't in the ASL database (for example a private DVSwitch node such as 1888) show their Favorites label.
- AllScan's live event stream (`text/event-stream`) isn't filtered. Only HTML pages get the skin.

## Node control panel (`ctl.php`, `control.js`, `presets.example.json`)
A "Node control" card above the On-air card (Modern skin only; collapsible):
- **Mode buttons:** DMR, BM STFU, YSF, NXDN, P25 and D-Star (asks for confirmation first)
- **Tune box** with autocomplete from DVSwitch's own TG/reflector lists. Accepts a number, a reflector, `host:port`, or a name ("tristate").
- **Disconnect:** tunes the mode's Unlink target (4000 on BrandMeister, `disconnect` on YSF, 9999 on NXDN/P25, `U` on D-Star)
- **Preset chips:**
  - the node-wide set comes from `/etc/dvswitch-skin/presets.json` (copy `presets.example.json` there)
  - "+" saves the current target as a per-browser preset
  - a `"mode":"BM"` preset works in DMR or STFU; any other mode switches first
- **Recent** tunes per mode, slot 1/2, mute, refresh status, reload databases

`ctl.php` runs only these allow-listed `dvswitch.sh` commands: `mode`, `tune`, `slot`, `mute`, `info`, `reloadDatabase`.
- It needs no root. It requires POST, the custom header and same-origin, which other websites can't trigger.
- Every argument is validated, and no shell is involved.
- Each command is logged: `journalctl -t dvswitch-skin`.

## Install
```sh
sudo install -d /usr/local/share/dvswitch-skin
sudo install -m644 skin.css skin.js lookup.php allscan.css allscan.js ctl.php control.js /usr/local/share/dvswitch-skin/
sudo install -D -m644 presets.example.json /etc/dvswitch-skin/presets.json
sudo install -m644 dvswitch-skin.conf /etc/apache2/conf-available/
sudo a2enmod substitute && sudo a2enconf dvswitch-skin && sudo systemctl reload apache2
```
- The skin files are served only to localhost and private/VPN address ranges (`Require ip` in the conf). Adjust that if needed.
- When you change a CSS or JS file, bump `?v=N` in `dvswitch-skin.conf` so browsers fetch the new copy.

**Remove:** `sudo a2disconf dvswitch-skin && sudo systemctl reload apache2`
