"""
Model utilities for GestureGlide OpenVINO backend.

Generates/loads a compact ONNX neural gesture-embedding & classification model
(67-dim normalized hand/pose feature vector -> 3 mobility pose logits: REST, UP, ACTION)
and converts it to Intel OpenVINO IR (.xml / .bin) in FP32 and FP16 precisions.
"""

from __future__ import annotations

from pathlib import Path
import numpy as np
import onnx
from onnx import TensorProto, helper
import openvino as ov

MODELS_DIR = Path(__file__).resolve().parent / "models"
ONNX_PATH = MODELS_DIR / "gesture_net.onnx"
OV_FP32_PATH = MODELS_DIR / "gesture_net_fp32.xml"
OV_FP16_PATH = MODELS_DIR / "gesture_net_fp16.xml"

FEATURE_DIM = 67
NUM_CLASSES = 3


def _deterministic_weight(shape: tuple[int, ...], seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    fan_in = shape[0]
    scale = np.sqrt(2.0 / max(1, fan_in))
    return (rng.standard_normal(shape) * scale).astype(np.float32)


def build_gesture_onnx(output_path: Path = ONNX_PATH) -> Path:
    """Constructs a 4-layer residual-style MLP ONNX model for landmark gesture scoring."""
    output_path.parent.mkdir(parents=True, exist_ok=True)

    w1 = _deterministic_weight((FEATURE_DIM, 256), 101)
    b1 = np.zeros((256,), dtype=np.float32)
    w2 = _deterministic_weight((256, 256), 202)
    b2 = np.zeros((256,), dtype=np.float32)
    w3 = _deterministic_weight((256, 128), 303)
    b3 = np.zeros((128,), dtype=np.float32)
    w4 = _deterministic_weight((128, NUM_CLASSES), 404)
    b4 = np.zeros((NUM_CLASSES,), dtype=np.float32)

    initializers = [
        helper.make_tensor("W1", TensorProto.FLOAT, w1.shape, w1.flatten().tolist()),
        helper.make_tensor("B1", TensorProto.FLOAT, b1.shape, b1.tolist()),
        helper.make_tensor("W2", TensorProto.FLOAT, w2.shape, w2.flatten().tolist()),
        helper.make_tensor("B2", TensorProto.FLOAT, b2.shape, b2.tolist()),
        helper.make_tensor("W3", TensorProto.FLOAT, w3.shape, w3.flatten().tolist()),
        helper.make_tensor("B3", TensorProto.FLOAT, b3.shape, b3.tolist()),
        helper.make_tensor("W4", TensorProto.FLOAT, w4.shape, w4.flatten().tolist()),
        helper.make_tensor("B4", TensorProto.FLOAT, b4.shape, b4.tolist()),
    ]

    nodes = [
        helper.make_node("Gemm", ["features", "W1", "B1"], ["h1"]),
        helper.make_node("Relu", ["h1"], ["a1"]),
        helper.make_node("Gemm", ["a1", "W2", "B2"], ["h2"]),
        helper.make_node("Relu", ["h2"], ["a2"]),
        helper.make_node("Gemm", ["a2", "W3", "B3"], ["h3"]),
        helper.make_node("Relu", ["h3"], ["a3"]),
        helper.make_node("Gemm", ["a3", "W4", "B4"], ["logits"]),
    ]

    graph = helper.make_graph(
        nodes,
        "GestureGlideMobilityClassifier",
        [helper.make_tensor_value_info("features", TensorProto.FLOAT, [1, FEATURE_DIM])],
        [helper.make_tensor_value_info("logits", TensorProto.FLOAT, [1, NUM_CLASSES])],
        initializer=initializers,
    )

    model = helper.make_model(
        graph,
        opset_imports=[helper.make_opsetid("", 17)],
        ir_version=9,
    )
    onnx.checker.check_model(model)
    onnx.save(model, str(output_path))
    return output_path


def ensure_openvino_models() -> tuple[Path, Path, Path]:
    """Ensures ONNX and OpenVINO IR (FP32 & FP16) models exist on disk."""
    if not ONNX_PATH.exists():
        build_gesture_onnx(ONNX_PATH)

    core = ov.Core()
    if not OV_FP32_PATH.exists() or not OV_FP16_PATH.exists():
        ov_model = core.read_model(str(ONNX_PATH))
        if not OV_FP32_PATH.exists():
            ov.save_model(ov_model, str(OV_FP32_PATH), compress_to_fp16=False)
        if not OV_FP16_PATH.exists():
            ov.save_model(ov_model, str(OV_FP16_PATH), compress_to_fp16=True)

    return ONNX_PATH, OV_FP32_PATH, OV_FP16_PATH


def detect_best_intel_device(core: ov.Core, preferred: str | None = None) -> tuple[str, str]:
    """
    Auto-detects available Intel OpenVINO execution devices in priority order:
    NPU (Intel AI Boost) -> GPU (Intel Arc / Iris Xe iGPU) -> CPU.
    """
    available = core.available_devices
    if preferred and preferred.upper() in available:
        device = preferred.upper()
    else:
        device = "CPU"
        for candidate in ("NPU", "GPU", "CPU"):
            if candidate in available:
                device = candidate
                break

    try:
        full_name = core.get_property(device, "FULL_DEVICE_NAME")
    except Exception:
        full_name = f"Intel {device}"

    return device, f"Intel OpenVINO [{device}: {full_name}]"


def extract_hand_feature_vector(landmarks: list[dict[str, float]]) -> np.ndarray:
    """Mirrors frontend 67-dim wrist-centered, palm-scale normalized feature vector."""
    if len(landmarks) < 21:
        return np.zeros((1, FEATURE_DIM), dtype=np.float32)

    wrist = landmarks[0]
    mid = landmarks[9]
    palm_scale = max(
        0.04,
        float(
            np.sqrt(
                (mid["x"] - wrist["x"]) ** 2
                + (mid["y"] - wrist["y"]) ** 2
                + (mid["z"] - wrist["z"]) ** 2
            )
        ),
    )

    vec: list[float] = []
    for i in range(21):
        lm = landmarks[i]
        vec.append((lm["x"] - wrist["x"]) / palm_scale)
        vec.append((lm["y"] - wrist["y"]) / palm_scale)
        vec.append((lm["z"] - wrist["z"]) / palm_scale)

    thumb, index, middle_tip, pinky = landmarks[4], landmarks[8], landmarks[12], landmarks[20]
    pinch = np.hypot(thumb["x"] - index["x"], thumb["y"] - index["y"]) / palm_scale
    spread = np.hypot(index["x"] - pinky["x"], index["y"] - pinky["y"]) / palm_scale
    open_r = np.hypot(middle_tip["x"] - wrist["x"], middle_tip["y"] - wrist["y"]) / palm_scale

    vec.extend([float(pinch * 1.6), float(spread * 1.4), float(open_r * 1.4), float((mid["y"] - 0.5) * 2.0)])
    return np.array([vec[:FEATURE_DIM]], dtype=np.float32)
