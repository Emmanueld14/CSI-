#!/usr/bin/env python3
"""Train a CSI activity model and stream ESP-CSI frames to CSI Vision.

The WebSocket payload matches the dashboard:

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
        "Waving": 0.04,
        "Walking": 0.92,
        "Sitting/Standing": 0.01
      }
    }
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import math
import re
import socket
import sys
import threading
import time
from collections import deque
from pathlib import Path

import joblib
import numpy as np
import websockets
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

DASHBOARD_LABELS = [
    "Empty Room",
    "Breathing",
    "Waving",
    "Walking",
    "Sitting/Standing",
]

_LABEL_ALIASES = {
    "empty": "Empty Room",
    "empty_room": "Empty Room",
    "emptyroom": "Empty Room",
    "none": "Empty Room",
    "no_motion": "Empty Room",
    "nomotion": "Empty Room",
    "still": "Empty Room",
    "breathing": "Breathing",
    "breath": "Breathing",
    "breathing_still": "Breathing",
    "waving": "Waving",
    "wave": "Waving",
    "walking": "Walking",
    "walk": "Walking",
    "sitting": "Sitting/Standing",
    "standing": "Sitting/Standing",
    "sit": "Sitting/Standing",
    "sit_stand": "Sitting/Standing",
    "sitting_standing": "Sitting/Standing",
}

_AMP_PREFIXES = ("sc", "subcarrier", "amp")
_MAX_IQ = 4096


def canonical_label(raw: str) -> str | None:
    key = re.sub(r"[()]+", "", raw.strip().lower())
    key = re.sub(r"[\s/\\-]+", "_", key)
    key = re.sub(r"_+", "_", key).strip("_")
    return _LABEL_ALIASES.get(key)


def fit_length(amplitudes: np.ndarray, subcarriers: int) -> np.ndarray:
    values = np.asarray(amplitudes, dtype=np.float64).reshape(-1)
    if subcarriers < 1:
        raise ValueError("subcarriers must be positive")
    if values.size == subcarriers:
        return values
    if values.size == 0:
        return np.zeros(subcarriers, dtype=np.float64)
    if values.size == 1:
        return np.full(subcarriers, float(values[0]), dtype=np.float64)
    source = np.linspace(0.0, 1.0, values.size)
    target = np.linspace(0.0, 1.0, subcarriers)
    return np.interp(target, source, values)


def window_features(frames: np.ndarray) -> np.ndarray:
    """Features for one (window, subcarriers) block.

    Per subcarrier: mean, std, mean absolute frame-to-frame difference.
    Then five scalars: global mean, global std, variance of the per-frame
    mean, max-min of that mean, and the mean absolute temporal difference.
    """
    matrix = np.asarray(frames, dtype=np.float64)
    if matrix.ndim != 2 or matrix.shape[0] < 1:
        raise ValueError("expected a non-empty window matrix")
    means = matrix.mean(axis=0)
    stds = matrix.std(axis=0)
    if matrix.shape[0] > 1:
        diffs = np.abs(np.diff(matrix, axis=0))
        mean_abs_diff = diffs.mean(axis=0)
        mean_temporal = float(diffs.mean())
    else:
        mean_abs_diff = np.zeros(matrix.shape[1], dtype=np.float64)
        mean_temporal = 0.0
    frame_means = matrix.mean(axis=1)
    scalars = np.array(
        [
            float(matrix.mean()),
            float(matrix.std()),
            float(frame_means.var()),
            float(frame_means.max() - frame_means.min()),
            mean_temporal,
        ],
        dtype=np.float64,
    )
    return np.concatenate([means, stds, mean_abs_diff, scalars])


def motion_stats(frames: np.ndarray) -> tuple[float, float]:
    """Mean per-subcarrier temporal variance, and mean absolute temporal diff."""
    matrix = np.asarray(frames, dtype=np.float64)
    variance = float(matrix.var(axis=0).mean()) if matrix.size else 0.0
    if matrix.shape[0] > 1:
        temporal = float(np.abs(np.diff(matrix, axis=0)).mean())
    else:
        temporal = 0.0
    return variance, temporal


def heuristic_classification(
    variance: float,
    temporal: float,
    threshold: float,
) -> tuple[str, float, dict[str, float]]:
    """Fallback labels from variance and temporal energy when no model is loaded."""
    limit = max(float(threshold), 1e-9)
    jitter = temporal / (math.sqrt(max(variance, 0.0)) + 1e-6)
    scores = {label: 0.01 for label in DASHBOARD_LABELS}

    if variance < limit * 0.08 and temporal < 0.45:
        scores["Empty Room"] = 0.92
    elif variance < limit * 0.45 and jitter < 0.9:
        scores["Breathing"] = 0.78
        scores["Empty Room"] = 0.1
        scores["Sitting/Standing"] = 0.08
    elif variance < limit:
        scores["Sitting/Standing"] = 0.74
        scores["Breathing"] = 0.12
        scores["Waving"] = 0.08
    elif variance < limit * 4 and temporal < 8:
        scores["Waving"] = 0.76
        scores["Walking"] = 0.14
        scores["Sitting/Standing"] = 0.06
    else:
        scores["Walking"] = 0.84
        scores["Waving"] = 0.1
        scores["Sitting/Standing"] = 0.03

    total = sum(scores.values())
    probabilities = {label: scores[label] / total for label in DASHBOARD_LABELS}
    action = max(probabilities, key=probabilities.get)
    return action, probabilities[action], probabilities


def amplitude_columns(fieldnames: list[str]) -> list[str]:
    grouped: dict[str, list[tuple[int, str]]] = {prefix: [] for prefix in _AMP_PREFIXES}
    for name in fieldnames:
        match = re.fullmatch(r"(sc|subcarrier|amp)_(\d+)", name.strip(), flags=re.IGNORECASE)
        if not match:
            continue
        grouped[match.group(1).lower()].append((int(match.group(2)), name))
    for prefix in _AMP_PREFIXES:
        if grouped[prefix]:
            return [name for _, name in sorted(grouped[prefix])]
    raise SystemExit(
        "CSV has no amplitude columns. Expected sc_*, subcarrier_*, or amp_* "
        "(CSI Vision exports sc_0, sc_1, ...)."
    )


def train_model_from_csv(
    csv_path: str,
    out_path: str = "models/csi_rf.joblib",
    subcarriers: int = 52,
    window: int = 20,
) -> str:
    """Fit a scaled random forest on windowed CSI frames and save it with joblib."""
    path = Path(csv_path)
    if window < 2:
        raise SystemExit("--window must be at least 2")
    if subcarriers < 1:
        raise SystemExit("--subcarriers must be positive")

    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames:
            raise SystemExit(f"{csv_path} has no header row")
        label_key = next((name for name in reader.fieldnames if name.strip().lower() == "label"), None)
        if label_key is None:
            raise SystemExit(f"{csv_path} has no label column")
        columns = amplitude_columns(list(reader.fieldnames))
        raw_frames: list[np.ndarray] = []
        raw_labels: list[str] = []
        for row in reader:
            label = (row.get(label_key) or "").strip()
            if not label:
                continue
            try:
                values = [float(row[name]) for name in columns]
            except (TypeError, ValueError):
                continue
            if not all(math.isfinite(value) for value in values):
                continue
            raw_frames.append(fit_length(np.asarray(values, dtype=np.float64), subcarriers))
            raw_labels.append(label)

    if len(raw_frames) < window:
        raise SystemExit(f"Need at least {window} labeled frames, found {len(raw_frames)}")

    features: list[np.ndarray] = []
    labels: list[str] = []
    matrix = np.stack(raw_frames, axis=0)
    for end in range(window, len(raw_labels) + 1):
        chunk = raw_labels[end - window : end]
        if len(set(chunk)) != 1:
            continue
        features.append(window_features(matrix[end - window : end]))
        labels.append(chunk[-1])

    if len(features) < 4:
        raise SystemExit(
            f"Only {len(features)} same-label windows of {window}. Record a longer clip for each class."
        )

    counts: dict[str, int] = {}
    for label in labels:
        counts[label] = counts.get(label, 0) + 1
    rare = [label for label, count in counts.items() if count < 2]
    if rare:
        raise SystemExit(
            "Each class needs at least 2 windows for a stratified split. "
            f"Too few: {', '.join(f'{label} ({counts[label]})' for label in rare)}"
        )

    x_train, x_test, y_train, y_test = train_test_split(
        np.stack(features),
        np.asarray(labels),
        test_size=0.2,
        random_state=0,
        stratify=np.asarray(labels),
    )
    model = Pipeline(
        [
            ("scaler", StandardScaler()),
            (
                "clf",
                RandomForestClassifier(
                    n_estimators=200,
                    random_state=0,
                    class_weight="balanced",
                    n_jobs=-1,
                ),
            ),
        ]
    )
    model.fit(x_train, y_train)
    predicted = model.predict(x_test)
    print(classification_report(y_test, predicted, zero_division=0))

    destination = Path(out_path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(
        {"model": model, "target_len": int(subcarriers), "window_size": int(window)},
        destination,
    )
    print(f"Saved {destination} ({len(labels)} windows, {len(counts)} classes, {subcarriers} subcarriers)")
    return str(destination)


def parse_csi_line(line: str) -> tuple[np.ndarray, int | None] | None:
    """Parse one esp-csi CSI_DATA line. Boot logs and truncated frames return None."""
    marker = line.find("CSI_DATA")
    if marker < 0:
        return None
    body = line[marker:]
    open_at = body.find("[")
    close_at = body.find("]", open_at + 1)
    if open_at < 0 or close_at < 0:
        return None
    inside = body[open_at + 1 : close_at].strip()
    if not inside:
        return None
    tokens = [token.strip() for token in inside.split(",")]
    if len(tokens) < 2 or len(tokens) > _MAX_IQ:
        return None
    try:
        values = [float(token) for token in tokens]
    except ValueError:
        return None
    if not all(math.isfinite(value) for value in values):
        return None

    header = body[:open_at]
    fields = [field.strip().strip('"') for field in header.split(",")]
    if fields and fields[-1] == "":
        fields = fields[:-1]
    declared = _declared_length(fields)
    if declared is not None and declared != len(values):
        return None

    pair_count = len(values) // 2
    if pair_count < 1:
        return None
    amplitudes = np.empty(pair_count, dtype=np.float64)
    for index in range(pair_count):
        imag = values[index * 2]
        real = values[index * 2 + 1]
        amplitudes[index] = math.hypot(real, imag)
    return amplitudes, _read_rssi(fields)


def parse_udp_payload(payload: bytes) -> list[tuple[np.ndarray, int | None]]:
    text = payload.decode("utf-8", errors="ignore").strip()
    if not text:
        return []
    if text[0] in "{[":
        try:
            message = json.loads(text)
        except json.JSONDecodeError:
            message = None
        if isinstance(message, dict) and isinstance(message.get("amplitudes"), list):
            try:
                amplitudes = np.asarray(message["amplitudes"], dtype=np.float64)
            except (TypeError, ValueError):
                return []
            if amplitudes.size == 0 or not np.isfinite(amplitudes).all():
                return []
            return [(amplitudes, _coerce_rssi(message.get("rssi")))]
    frames: list[tuple[np.ndarray, int | None]] = []
    for line in text.splitlines():
        parsed = parse_csi_line(line)
        if parsed is not None:
            frames.append(parsed)
    return frames


def _declared_length(fields: list[str]) -> int | None:
    meaningful = [field for field in fields if field != ""]
    if len(meaningful) < 6:
        return None
    token = meaningful[-2]
    if not re.fullmatch(r"-?\d+", token):
        return None
    length = int(token)
    if length < 2 or length > _MAX_IQ:
        return None
    return length


def _read_rssi(fields: list[str]) -> int | None:
    type_index = next((index for index, field in enumerate(fields) if field == "CSI_DATA"), -1)
    if type_index >= 0 and type_index + 3 < len(fields):
        rssi = _coerce_rssi(fields[type_index + 3])
        if rssi is not None:
            return rssi
    for field in fields:
        rssi = _coerce_rssi(field)
        if rssi is not None and rssi < 0:
            return rssi
    return None


def _coerce_rssi(value: object) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    elif isinstance(value, str) and re.fullmatch(r"-?\d+", value.strip()):
        number = float(value.strip())
    else:
        return None
    if not math.isfinite(number) or not number.is_integer():
        return None
    rssi = int(number)
    if -120 <= rssi <= 0:
        return rssi
    return None


def _predict(model_blob: dict, features: np.ndarray) -> tuple[str, float, dict[str, float]]:
    model = model_blob["model"]
    probabilities = model.predict_proba(features.reshape(1, -1))[0]
    classes = [str(label) for label in model.classes_]
    buckets = {label: 0.0 for label in DASHBOARD_LABELS}
    best_index = int(np.argmax(probabilities))
    for name, probability in zip(classes, probabilities):
        canonical = canonical_label(name)
        if canonical:
            buckets[canonical] += float(probability)
    raw_action = classes[best_index]
    action = canonical_label(raw_action) or raw_action
    confidence = float(probabilities[best_index])
    return action, confidence, buckets


def _load_model(path: str | None) -> dict | None:
    if not path:
        return None
    blob = joblib.load(path)
    if not isinstance(blob, dict) or "model" not in blob:
        raise SystemExit(f"{path} is not a CSI Vision model file")
    return blob


async def _stream(args: argparse.Namespace) -> None:
    model_blob = _load_model(args.model)
    subcarriers = args.subcarriers
    window = args.window
    if model_blob is not None:
        subcarriers = int(model_blob.get("target_len", subcarriers))
        window = int(model_blob.get("window_size", window))
        if subcarriers != args.subcarriers or window != args.window:
            print(f"Model geometry: {subcarriers} subcarriers, window {window}", flush=True)

    clients: set[websockets.ServerConnection] = set()
    frames: asyncio.Queue[tuple[np.ndarray, int | None]] = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def enqueue(item: tuple[np.ndarray, int | None]) -> None:
        loop.call_soon_threadsafe(frames.put_nowait, item)

    if args.source == "serial":
        thread = threading.Thread(target=_serial_loop, args=(args, enqueue), name="csi-serial", daemon=True)
    else:
        thread = threading.Thread(target=_udp_loop, args=(args, enqueue), name="csi-udp", daemon=True)
    thread.start()

    async def handler(websocket: websockets.ServerConnection) -> None:
        clients.add(websocket)
        peer = getattr(websocket, "remote_address", None)
        print(f"Dashboard connected {peer}", flush=True)
        try:
            await websocket.wait_closed()
        finally:
            clients.discard(websocket)
            print(f"Dashboard disconnected {peer}", flush=True)

    async def broadcast() -> None:
        history: deque[np.ndarray] = deque(maxlen=window)
        last_print = 0.0
        last_action = ""
        while True:
            amplitudes, rssi = await frames.get()
            history.append(fit_length(amplitudes, subcarriers))
            if len(history) < window:
                continue
            matrix = np.stack(history, axis=0)
            variance, temporal = motion_stats(matrix)
            if model_blob is not None:
                action, confidence, probabilities = _predict(model_blob, window_features(matrix))
            else:
                action, confidence, probabilities = heuristic_classification(variance, temporal, args.threshold)
            payload = {
                "timestamp": int(time.time() * 1000),
                "amplitudes": [round(float(value), 4) for value in history[-1]],
                "variance": round(variance, 4),
                "rssi": rssi,
                "action": action,
                "confidence": round(float(confidence), 4),
                "probabilities": {label: round(float(probabilities.get(label, 0.0)), 4) for label in DASHBOARD_LABELS},
            }
            message = json.dumps(payload)
            stale: list[websockets.ServerConnection] = []
            for client in clients:
                try:
                    await client.send(message)
                except websockets.ConnectionClosed:
                    stale.append(client)
            for client in stale:
                clients.discard(client)
            now = time.monotonic()
            if action != last_action or now - last_print >= 1.0:
                rssi_text = "—" if rssi is None else f"{rssi} dBm"
                print(
                    f"{action} {confidence:.0%}  var={variance:.2f}  temporal={temporal:.2f}  rssi={rssi_text}",
                    flush=True,
                )
                last_action = action
                last_print = now

    print(f"WebSocket ws://{args.ws_host}:{args.ws_port}", flush=True)
    if args.source == "serial":
        print(f"Serial {args.port} @ {args.baud}", flush=True)
    else:
        print(f"UDP {args.udp_host}:{args.udp_port}", flush=True)
    async with websockets.serve(handler, args.ws_host, args.ws_port):
        await broadcast()


def _serial_loop(args: argparse.Namespace, enqueue) -> None:
    import serial

    try:
        port = serial.Serial(args.port, args.baud, timeout=1)
    except serial.SerialException as exc:
        print(f"Could not open {args.port}: {exc}", file=sys.stderr, flush=True)
        return
    buffer = ""
    print(f"Reading CSI_DATA from {args.port}", flush=True)
    try:
        while True:
            chunk = port.read(port.in_waiting or 1).decode("utf-8", errors="ignore")
            if not chunk:
                continue
            buffer += chunk
            if len(buffer) > 1_000_000:
                buffer = buffer[-200_000:]
            while "\n" in buffer:
                line, buffer = buffer.split("\n", 1)
                parsed = parse_csi_line(line)
                if parsed is not None:
                    enqueue(parsed)
    except serial.SerialException as exc:
        print(f"Serial read failed: {exc}", file=sys.stderr, flush=True)
    finally:
        port.close()


def _udp_loop(args: argparse.Namespace, enqueue) -> None:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.bind((args.udp_host, args.udp_port))
    except OSError as exc:
        print(f"Could not bind UDP {args.udp_host}:{args.udp_port}: {exc}", file=sys.stderr, flush=True)
        return
    print(f"Listening for CSI datagrams on {args.udp_host}:{args.udp_port}", flush=True)
    try:
        while True:
            payload, _addr = sock.recvfrom(65535)
            for frame in parse_udp_payload(payload):
                enqueue(frame)
    finally:
        sock.close()


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Train a CSI model or stream frames to CSI Vision.")
    commands = parser.add_subparsers(dest="command", required=True)

    train = commands.add_parser("train", help="Fit a random forest on an exported CSI Vision CSV")
    train.add_argument("--csv", required=True, help="Labeled CSV from the dashboard export")
    train.add_argument("--out", default="models/csi_rf.joblib", help="joblib path for the pipeline")
    train.add_argument("--subcarriers", type=int, default=52, help="Amplitude length after np.interp")
    train.add_argument("--window", type=int, default=20, help="Frames per feature window")

    stream = commands.add_parser("stream", help="Read CSI and broadcast classifications over WebSocket")
    stream.add_argument("--source", choices=("serial", "udp"), default="serial")
    stream.add_argument("--port", default="/dev/tty.usbserial-0001", help="Serial device")
    stream.add_argument("--baud", type=int, default=115200)
    stream.add_argument("--udp-host", default="0.0.0.0")
    stream.add_argument("--udp-port", type=int, default=5005)
    stream.add_argument("--ws-host", default="localhost")
    stream.add_argument("--ws-port", type=int, default=8765)
    stream.add_argument("--model", default=None, help="Optional joblib from train. Omit to use the heuristic.")
    stream.add_argument("--subcarriers", type=int, default=52)
    stream.add_argument("--window", type=int, default=20)
    stream.add_argument("--threshold", type=float, default=12.0, help="Heuristic motion-variance threshold")
    return parser


def main(argv: list[str] | None = None) -> None:
    args = _build_parser().parse_args(argv)
    if args.command == "train":
        train_model_from_csv(args.csv, args.out, args.subcarriers, args.window)
        return
    try:
        asyncio.run(_stream(args))
    except KeyboardInterrupt:
        print("\nStopped.", flush=True)


if __name__ == "__main__":
    main()
