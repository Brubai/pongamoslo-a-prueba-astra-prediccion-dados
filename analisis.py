"""Medición local de movimiento con cámara fija."""
import json
import subprocess

import cv2
import numpy as np


def media_output(*command):
    return subprocess.run(
        command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        check=True, timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout


def read_audio(path, rate):
    pcm = media_output(
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file",
        "-i", str(path), "-map", "0:a:0", "-t", "15", "-ac", "1",
        "-ar", str(rate), "-f", "s16le", "pipe:1",
    )
    return np.frombuffer(pcm, dtype="<i2") / 32768.0


def waveform(path):
    """Conservar los extremos por intervalo, en escala absoluta de audio."""
    result = {"status": "error", "duration": 0, "peaks": []}
    rate = 16000
    try:
        info = json.loads(media_output(
            "ffprobe", "-v", "error", "-protocol_whitelist", "file",
            "-show_entries", "format=duration:stream=codec_type,start_time",
            "-of", "json", str(path),
        ))
        streams = info.get("streams", [])
        duration = float(info.get("format", {}).get("duration", 0))
        if not np.isfinite(duration) or duration > 16:
            return result
        result["duration"] = max(0, duration)
        audio = next((s for s in streams if s["codec_type"] == "audio"), None)
        if not audio:
            if any(s["codec_type"] == "video" for s in streams):
                result["status"] = "missing"
            return result
        samples = read_audio(path, rate)
        if not samples.size:
            return result
        # Algunos WebM de MediaRecorder no declaran la duración del contenedor.
        start = min(16, max(0, float(audio.get("start_time", 0))))
        offset = round(start * rate)
        length = max(round(duration * rate), offset + samples.size)
        signal = np.zeros(length)
        signal[offset:offset + samples.size] = samples
        indices = np.linspace(0, length, min(600, length), endpoint=False, dtype=int)
        low = np.minimum.reduceat(signal, indices)
        high = np.maximum.reduceat(signal, indices)
        return {
            "status": "silent" if np.max(np.abs(samples)) < .001 else "ok",
            "duration": length / rate,
            "peaks": np.column_stack((low, high)).round(6).tolist(),
        }
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        return result


def audio_features(path):
    """Medir impulsos y energía por banda sin exigir una pista de audio."""
    rate = 16000
    try:
        samples = read_audio(path, rate)
    except (OSError, subprocess.SubprocessError):
        return None

    if len(samples) < rate // 2:
        return None
    samples -= samples.mean()
    # Ventanas de 20 ms. Descartar silencio y ruido residual de compresión.
    size = rate // 50
    windows = samples[:len(samples) // size * size].reshape(-1, size)
    rms = np.sqrt(np.mean(windows ** 2, axis=1))
    if rms.max() < .001:
        return None
    envelope = rms / rms.max()
    # Contar ataques marcados, no las variaciones pequeñas de un tono sostenido.
    attacks = np.diff(envelope) > .15
    peaks = np.count_nonzero(attacks & ~np.r_[False, attacks[:-1]])
    power = np.abs(np.fft.rfft(windows * np.hanning(size))) ** 2
    # Bandas de 0–500, 500–1500, 1500–4000 y 4000–8000 Hz.
    bands = np.add.reduceat(power, [0, 10, 30, 80], axis=1)
    fractions = bands.sum(axis=0) / max(bands.sum(), 1e-12)
    return [float(envelope.mean()), float(envelope.std()), peaks * 50 / len(rms),
            *fractions.tolist()]


def describe(trajectory, fps):
    velocity = np.asarray(trajectory) * fps
    speed = np.linalg.norm(velocity, axis=1)
    acceleration = np.diff(velocity, axis=0) * fps
    turns = np.sum(velocity[1:] * velocity[:-1], axis=1) < 0
    active = np.flatnonzero(speed > max(0.04, speed.max() * 0.12))
    if len(active) < 3:
        raise ValueError("No se detectó movimiento suficiente sobre la mesa.")
    stop = active[-1] + 1
    braking = velocity[max(0, stop - round(fps * .6)):stop]
    final_speed = np.linalg.norm(braking, axis=1)
    displacement = velocity.cumsum(axis=0) / fps
    return np.array([
        (stop - active[0]) / fps, speed.sum() / fps, speed.mean(), speed.max(),
        *np.ptp(displacement, axis=0), *np.std(acceleration, axis=0),
        turns.sum() / (len(speed) / fps),
        final_speed.max() - final_speed[-1], final_speed.std(),
        *braking.sum(axis=0) / fps,
        *np.std(np.diff(braking, axis=0), axis=0),
    ]).tolist()


def analyze(path):
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        if not cap.isOpened():
            raise ValueError("Video ilegible. Probá WebM o MP4 H.264.")
        # MediaRecorder puede informar 1000 fps en WebM. Usar marcas de tiempo.
        next_ms = 0
        timestamp = 0
        previous = None
        classic, trajectory = [], []
        count = 0
        while cap.grab():
            count += 1
            timestamp = cap.get(cv2.CAP_PROP_POS_MSEC)
            if count > 3840 or timestamp > 16000:
                raise ValueError("El video supera los 15 segundos.")
            if timestamp < next_ms:
                continue
            next_ms = (timestamp // 40 + 1) * 40
            ok, frame = cap.retrieve()
            if not ok:
                raise ValueError("No se pudo leer un cuadro del video.")
            small = cv2.resize(frame, (32, 24), interpolation=cv2.INTER_AREA)[:, :, 1]
            # Mesa y taza en la zona central inferior. Se descartan caras y bordes.
            gray = cv2.cvtColor(cv2.resize(frame, (240, 144)), cv2.COLOR_BGR2GRAY)
            table = gray[56:, 24:-24]
            if previous is not None:
                changes = cv2.absdiff(previous_small, small)
                classic.append(changes.reshape(2, 12, 2, 16).sum(axis=(1, 3)).flatten() / 192)
                # Estimar el movimiento dominante de la taza y la mano que la sostiene.
                flow = cv2.calcOpticalFlowFarneback(previous, table, None, .5, 3, 19, 3, 5, 1.2, 0)
                magnitude = cv2.magnitude(flow[:, :, 0], flow[:, :, 1])
                moving = flow[magnitude >= max(.25, np.percentile(magnitude, 85))]
                trajectory.append(np.median(moving, axis=0) / [240, 144] if len(moving) >= 40 else [0, 0])
            previous, previous_small = table, small
        if len(classic) < 20 or not 1900 <= timestamp <= 15100:
            raise ValueError("Usá un video de 2 a 15 segundos con al menos 21 cuadros.")
        values = np.asarray(classic)
        video = np.column_stack((values.mean(0), values.max(0), values.std(0)))
        return {
            "motion": describe(trajectory, len(classic) * 1000 / timestamp),
            "video": video.flatten().tolist(),
            "audio": audio_features(path),
        }
    finally:
        cap.release()
