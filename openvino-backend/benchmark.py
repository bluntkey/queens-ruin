"""
Intel OpenVINO Hardware Benchmark CLI for Queen's Ruin.

Compares Standard ONNX Runtime (CPUExecutionProvider) against Intel OpenVINO
(FP32 and FP16) across all detected Intel devices (CPU, GPU / Arc iGPU, NPU).

Usage:
    python benchmark.py
"""

from __future__ import annotations

import statistics
import time
import numpy as np
import onnxruntime as ort
import openvino as ov

from model_utils import FEATURE_DIM, ensure_openvino_models

WARMUP_ITERS = 60
BENCH_ITERS = 600


def summarize(name: str, device: str, latencies_ms: list[float]) -> dict[str, object]:
    latencies_sorted = sorted(latencies_ms)
    avg = statistics.mean(latencies_sorted)
    p95 = latencies_sorted[int(0.95 * (len(latencies_sorted) - 1))]
    p50 = statistics.median(latencies_sorted)
    fps = 1000.0 / avg if avg > 0 else 0.0
    return {
        "runtime": name,
        "device": device,
        "avg_ms": avg,
        "p50_ms": p50,
        "p95_ms": p95,
        "fps": fps,
    }


def bench_onnx_cpu(onnx_path: str, sample: np.ndarray) -> dict[str, object]:
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(
        onnx_path,
        sess_options=opts,
        providers=["CPUExecutionProvider"],
    )
    input_name = sess.get_inputs()[0].name

    for _ in range(WARMUP_ITERS):
        sess.run(None, {input_name: sample})

    latencies: list[float] = []
    for _ in range(BENCH_ITERS):
        t0 = time.perf_counter()
        sess.run(None, {input_name: sample})
        latencies.append((time.perf_counter() - t0) * 1000.0)

    return summarize("ONNX Runtime (Baseline)", "CPU", latencies)


def bench_openvino(
    core: ov.Core,
    xml_path: str,
    precision: str,
    device: str,
    sample: np.ndarray,
) -> dict[str, object]:
    model = core.read_model(xml_path)
    compiled = core.compile_model(
        model,
        device,
        {"PERFORMANCE_HINT": "LATENCY"},
    )
    req = compiled.create_infer_request()

    for _ in range(WARMUP_ITERS):
        req.infer({0: sample})

    latencies: list[float] = []
    for _ in range(BENCH_ITERS):
        t0 = time.perf_counter()
        req.infer({0: sample})
        latencies.append((time.perf_counter() - t0) * 1000.0)

    try:
        full_name = core.get_property(device, "FULL_DEVICE_NAME")
    except Exception:
        full_name = device

    return summarize(f"Intel OpenVINO ({precision})", f"{device} ({full_name})", latencies)


def main() -> None:
    onnx_path, fp32_path, fp16_path = ensure_openvino_models()
    core = ov.Core()
    rng = np.random.default_rng(42)
    sample = rng.standard_normal((1, FEATURE_DIM)).astype(np.float32)

    print("\n=== Queen's Ruin Intel OpenVINO Benchmark ===")
    print(f"Detected OpenVINO devices: {core.available_devices}")
    print(f"Iterations: {BENCH_ITERS} (after {WARMUP_ITERS} warmup)\n")

    results: list[dict[str, object]] = []
    results.append(bench_onnx_cpu(str(onnx_path), sample))

    for dev in core.available_devices:
        for prec, path in (("FP32", fp32_path), ("FP16", fp16_path)):
            try:
                results.append(bench_openvino(core, str(path), prec, dev, sample))
            except Exception as exc:
                print(f"[Skip] {dev} {prec}: {exc}")

    baseline_avg = float(results[0]["avg_ms"])
    header = f"{'Runtime':<28} | {'Device':<34} | {'Avg (ms)':>8} | {'P95 (ms)':>8} | {'FPS':>9} | {'Speedup':>7}"
    print(header)
    print("-" * len(header))
    for r in results:
        avg_ms = float(r["avg_ms"])
        speedup = baseline_avg / avg_ms if avg_ms > 0 else 1.0
        dev_str = str(r["device"])[:34]
        print(
            f"{str(r['runtime']):<28} | {dev_str:<34} | {avg_ms:8.3f} | {float(r['p95_ms']):8.3f} | {float(r['fps']):9.1f} | {speedup:6.2f}x"
        )
    print()


if __name__ == "__main__":
    main()
