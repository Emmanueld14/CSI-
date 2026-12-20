# CSI Vision

Real-time single-page monitor for ESP32 CSI (channel state information). It plots subcarrier amplitude, a motion heatmap, and a small on-page activity classifier. Simulation mode is on by default, so you can use the whole interface with no radio hardware.

## Run

Requires Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually `http://127.0.0.1:5173`).

Production build:

```bash
npm run build
npm run preview
```

`npm run selftest` checks the serial parser and that each simulated scenario is classified as itself.

## Test simulation mode

1. Leave the source on **Simulation**. The badge reads **Simulating** and the packet rate sits near 25 pkt/s.
2. Click the scenario buttons: **Empty Room**, **Walking**, **Waving**, **Sitting / Standing**, **Breathing (Still)**.
3. Empty Room stays dark blue on the heatmap, with a flat waveform and variance under the threshold. The state reads `EMPTY`.
4. Walking fills the heatmap (cyan through red) and raises the variance meter above the threshold. The state reads `WALKING`.
5. Waving shows a bright band on a subset of subcarriers and a periodic waveform. Breathing is a slow, small swell with the heatmap staying calm.
6. Drag the motion threshold. The marker on the meter is the threshold; the classifier uses that same value.
7. Turn on **Raw amplitude** to overlay the unfiltered spatial mean on the 5-packet mean trace.
8. Under Data collection, pick a label, press **Start recording**, then **Export CSV**. Times in the activity log and the `timestamp_nairobi` column are Africa/Nairobi (EAT, UTC+3).

The classifier looks at the last 20 packets (variance, smoothness, spatial focus, and zero-crossing rate). It does not read the scenario button — the button only changes the synthetic signal.

## Web Serial

Chrome or Edge on desktop, over `http://localhost` or HTTPS. Safari and Firefox do not implement `navigator.serial`; the Web Serial control shows a tooltip and the page keeps running.

Default baud is **115200**. The Espressif [esp-csi](https://github.com/espressif/esp-csi) get-started firmware usually prints at **921600** — set the baud field to match the firmware before connecting.

### Exact `CSI_DATA` line

The parser accepts the CSV line printed by ESP-IDF `esp-csi` (classic ESP32 and ESP32-C5/C6). A line must contain `CSI_DATA` and one bracketed I/Q array. Other serial logs are ignored. A line whose declared `len` does not match the array is dropped.

Classic ESP32 fields:

```text
type,id,mac,rssi,rate,sig_mode,mcs,bandwidth,smoothing,not_sounding,aggregation,stbc,fec_coding,sgi,noise_floor,ampdu_cnt,channel,secondary_channel,local_timestamp,ant,sig_len,rx_state,len,first_word,data
```

ESP32-C5 / C6 fields:

```text
type,seq,mac,rssi,rate,noise_floor,fft_gain,agc_gain,channel,local_timestamp,sig_len,rx_state,len,first_word,data
```

Example (classic, array shortened and `len` set to 6):

```text
CSI_DATA,0,94:d9:b3:80:8c:81,-30,11,1,6,1,0,1,0,1,0,0,-93,0,13,2,2751923,0,67,0,6,1,"[67,48,4,0,0,0]"
```

RSSI is the fourth field in both layouts (`-30` above). The bracketed payload is interleaved **imaginary, real** pairs for each subcarrier, as in the Espressif CSI guide:

```text
[imag0, real0, imag1, real1, ...]
```

Amplitude for subcarrier `k` is `sqrt(imag^2 + real^2)`. A 20 MHz frame is often 64 complex bins, of which about 52 carry energy (guards and DC are near zero). Those active bins are what the waveform averages.

## WebSocket

Choose **WebSocket**, keep or edit `ws://localhost:8765`, and press **Connect**. Each text frame is JSON:

```json
{
  "timestamp": 1710000000000,
  "amplitudes": [1.2, 3.4],
  "variance": 0.8,
  "rssi": -62,
  "action": "Walking",
  "confidence": 0.92,
  "probabilities": {
    "Empty Room": 0.01,
    "Breathing": 0.02,
    "Waving": 0.03,
    "Walking": 0.92,
    "Sitting/Standing": 0.02
  }
}
```

`amplitudes` is required. When `action` is present, the current state, confidence, probability bars, and RSSI come from that packet. The in-page heuristic does not mix in or replace them. `confidence` is `0–1` (values above 1 are treated as a percent). Known action names include `Empty Room`, `Breathing`, `Waving`, `Walking`, and `Sitting/Standing`.

## Python bridge

`csi_bridge.py` reads CSI from serial or UDP and broadcasts the JSON above. It can also train a random forest on a CSV exported from the dashboard (`label` plus `sc_*`, `subcarrier_*`, or `amp_*`).

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Train on an export (80/20 stratified split, report printed, model saved):

```bash
python csi_bridge.py train --csv csi-vision-export.csv --out models/csi_rf.joblib
```

Stream from a USB serial radio. The default port is `/dev/tty.usbserial-0001`. Match `--baud` to the firmware (115200 here, often 921600 for esp-csi get-started):

```bash
python csi_bridge.py stream --source serial --port /dev/ttyUSB0 --baud 115200 --model models/csi_rf.joblib
```

Or listen for UDP datagrams (raw `CSI_DATA` lines, or JSON `{"amplitudes": [...], "rssi": -62}`):

```bash
python csi_bridge.py stream --source udp --udp-host 0.0.0.0 --udp-port 5005 --model models/csi_rf.joblib
```

Omit `--model` to use the variance / temporal-energy heuristic instead (`--threshold` defaults to 12).

In the dashboard, select **WebSocket**, leave the URL at `ws://localhost:8765`, and press **Connect**. The badge should read **Connected**, and the action card should say **Backend label**.

## Exported CSV

One row per recorded frame:

```text
timestamp_utc,timestamp_nairobi,label,rssi_dbm,motion_variance,mean_amplitude,n_subcarriers,sc_0,sc_1,...
```

`sc_*` columns are subcarrier amplitudes, ready to load with pandas or PyTorch. Labels are Empty, Walking, Waving, Sitting, or a custom string. Recording stops at 50,000 frames.
