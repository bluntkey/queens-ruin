"""
Queen's Ruin Local Intel OpenVINO Inference Server (WebSocket + Health API).

Runs on ws://localhost:8765 and auto-selects Intel NPU -> GPU -> CPU via OpenVINO.
Run:
    python server.py
or specify a target device:
    OPENVINO_DEVICE=GPU python server.py
"""

from __future__ import annotations

import base64
import json
import os
import time
from typing import Any

import cv2
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import mediapipe as mp
import numpy as np
import openvino as ov
import uvicorn

from model_utils import (
    FEATURE_DIM,
    detect_best_intel_device,
    ensure_openvino_models,
    extract_hand_feature_vector,
)

app = FastAPI(title="Queen's Ruin Intel OpenVINO Server", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize OpenVINO Core & compile FP16/FP32 gesture model on best Intel hardware
core = ov.Core()
_, ov_fp32_path, ov_fp16_path = ensure_openvino_models()
preferred_device = os.environ.get("OPENVINO_DEVICE")
ACTIVE_DEVICE, DEVICE_LABEL = detect_best_intel_device(core, preferred_device)

model_path = ov_fp16_path if ACTIVE_DEVICE in ("GPU", "NPU") else ov_fp32_path
ov_model = core.read_model(str(model_path))
compiled_model = core.compile_model(
    ov_model,
    ACTIVE_DEVICE,
    {"PERFORMANCE_HINT": "LATENCY"},
)
infer_request = compiled_model.create_infer_request()

# Initialize MediaPipe landmark extractors
mp_hands = mp.solutions.hands.Hands(
    static_image_mode=False,
    max_num_hands=1,
    min_detection_confidence=0.45,
    min_tracking_confidence=0.45,
)
mp_face = mp.solutions.face_mesh.FaceMesh(
    static_image_mode=False,
    max_num_faces=1,
    refine_landmarks=False,
    min_detection_confidence=0.45,
    min_tracking_confidence=0.45,
)


def decode_base64_frame(data_url: str) -> np.ndarray | None:
    if "," in data_url:
        _, encoded = data_url.split(",", 1)
    else:
        encoded = data_url
    raw = base64.b64decode(encoded)
    arr = np.frombuffer(raw, dtype=np.uint8)
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "active_device": ACTIVE_DEVICE,
        "device_label": DEVICE_LABEL,
        "available_devices": core.available_devices,
        "model_path": str(model_path.name),
    }


@app.websocket("/")
async def inference_ws(websocket: WebSocket) -> None:
    await websocket.accept()
    await websocket.send_text(
        json.dumps(
            {
                "type": "hello",
                "device": DEVICE_LABEL,
                "available_devices": core.available_devices,
            }
        )
    )

    try:
        while True:
            raw_msg = await websocket.receive_text()
            payload = json.loads(raw_msg)
            mode = payload.get("mode", "hand")
            frame_b64 = payload.get("frame", "")

            if not frame_b64:
                continue

            bgr = decode_base64_frame(frame_b64)
            if bgr is None:
                continue

            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            t0 = time.perf_counter()

            landmarks_out: list[dict[str, float]] = []
            detected = False

            if mode == "head":
                res = mp_face.process(rgb)
                if res.multi_face_landmarks:
                    detected = True
                    landmarks_out = [
                        {"x": float(p.x), "y": float(p.y), "z": float(p.z)}
                        for p in res.multi_face_landmarks[0].landmark
                    ]
                    # Build compact vector padded to FEATURE_DIM for OpenVINO scoring
                    nose = landmarks_out[1]
                    feat = np.zeros((1, FEATURE_DIM), dtype=np.float32)
                    feat[0, 0] = nose["x"] - 0.5
                    feat[0, 1] = nose["y"] - 0.5
                else:
                    feat = np.zeros((1, FEATURE_DIM), dtype=np.float32)
            else:
                res = mp_hands.process(rgb)
                if res.multi_hand_landmarks:
                    detected = True
                    landmarks_out = [
                        {"x": float(p.x), "y": float(p.y), "z": float(p.z)}
                        for p in res.multi_hand_landmarks[0].landmark
                    ]
                    feat = extract_hand_feature_vector(landmarks_out)
                else:
                    feat = np.zeros((1, FEATURE_DIM), dtype=np.float32)

            # Execute Intel OpenVINO compiled inference
            ov_out = infer_request.infer({0: feat})
            logits = list(ov_out.values())[0][0].tolist()
            elapsed_ms = (time.perf_counter() - t0) * 1000.0

            await websocket.send_text(
                json.dumps(
                    {
                        "type": "detection",
                        "mode": mode,
                        "detected": detected,
                        "landmarks": landmarks_out,
                        "ov_logits": logits,
                        "inference_ms": round(elapsed_ms, 2),
                        "device": DEVICE_LABEL,
                    }
                )
            )
    except WebSocketDisconnect:
        pass


if __name__ == "__main__":
    print("[Queen's Ruin] Starting Intel OpenVINO Server on ws://localhost:8765")
    print(f"[Queen's Ruin] Available OpenVINO devices: {core.available_devices}")
    print(f"[Queen's Ruin] Active hardware: {DEVICE_LABEL}")
    uvicorn.run(app, host="0.0.0.0", port=8765, log_level="warning")
