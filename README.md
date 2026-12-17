# asl-dvswitch-addons

Unofficial add-ons for **AllStarLink 3 + DVSwitch** nodes:

| Add-on | What it does |
|---|---|
| [`stfu2dashboard/`](stfu2dashboard/) | Shows **STFU-mode** BrandMeister calls on the stock DVSwitch dashboard, with **packet loss, BER and jitter** measured from the live Rewind stream |
| [`dvswitch-skin/`](dvswitch-skin/) | Modern dark/light theme for the stock **DVSwitch dashboard** and **AllScan**: a big "On air now / Last heard" card, a node status banner, a phone layout, a fix for the **RX Monitor** being silent over https, and a **node control panel** (mode, tune, disconnect, presets) |

Neither add-on modifies the files of DVSwitch, its dashboard package, or AllScan. Package and AllScan updates keep working, and each add-on can be removed with one command.

> Not affiliated with or endorsed by the AllStarLink, DVSwitch, BrandMeister or AllScan projects.

## Screenshots
*Call signs, IDs and addresses are replaced with placeholders.*

| DVSwitch dashboard (dark) | DVSwitch dashboard (light) |
|---|---|
| ![dark](docs/screenshots/dvswitch-dark.png) | ![light](docs/screenshots/dvswitch-light.png) |
| **Tune box: one-line search by TG or name** | **Phone layout** |
| ![tune](docs/screenshots/tune-dropdown.png) | <img src="docs/screenshots/phone.png" width="300"> |

**AllScan:** node status banner and themed tables

![allscan](docs/screenshots/allscan-dark.png)

## Tested with
- Raspberry Pi 3B, Debian 13 "trixie", ASL3 (Asterisk 22 / app_rpt)
- `dvswitch-server` with STFU, Analog_Bridge 1.6.4, `dvswitch-dashboard` 1.6.1
- AllScan v1.06
- Apache 2.4 with PHP 8

## Why
- **STFU** keeps a BrandMeister talkgroup flowing without a static subscription. But its traffic bypasses MMDVM_Bridge, so the DVSwitch dashboard never lists the callers, and nothing reports call quality. `stfu2dashboard` fills both gaps.
- **The stock dashboards** date from the Pi-Star era. The skins give them a current look without forking them.

## Install
See each folder's README. In short:
```sh
# stfu2dashboard (systemd service)
sudo install -m755 stfu2dashboard/stfu2dashboard.py /usr/local/bin/
sudo install -m644 stfu2dashboard/stfu2dashboard.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now stfu2dashboard

# skins (Apache)
sudo install -d /usr/local/share/dvswitch-skin
sudo install -m644 dvswitch-skin/{skin.css,skin.js,lookup.php,allscan.css,allscan.js,ctl.php,control.js} /usr/local/share/dvswitch-skin/
sudo install -m644 dvswitch-skin/dvswitch-skin.conf /etc/apache2/conf-available/
sudo a2enmod substitute && sudo a2enconf dvswitch-skin && sudo systemctl reload apache2
```

## License
GPL-3.0-or-later. See [LICENSE](LICENSE).
