import React from 'react';
import { ChevronDown, ChevronUp, Cpu, Gauge, Play } from 'lucide-react';
import { BenchmarkResult, DungeonTelemetry } from '../types/game';

interface TelemetryDrawerProps {
  open: boolean;
  onToggle: () => void;
  telemetry: DungeonTelemetry;
  benchmarkRunning: boolean;
  benchmarkResult: BenchmarkResult | null;
  onRunBenchmark: () => void;
}

export const TelemetryDrawer: React.FC<TelemetryDrawerProps> = ({
  open,
  onToggle,
  telemetry,
  benchmarkRunning,
  benchmarkResult,
  onRunBenchmark,
}) => {
  return (
    <div className="telem-drawer">
      <button type="button" className="telem-toggle" onClick={onToggle}>
        <Cpu size={14} />
        <span>Intel AI Telemetry</span>
        <span className="telem-fps-tag">{telemetry.renderFps} FPS</span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {open && (
        <div className="telem-body">
          <div className="t-kv">
            <span>Engine</span>
            <strong className="cyan">{telemetry.activeEngine}</strong>
          </div>
          <div className="t-kv">
            <span>Device</span>
            <strong>{telemetry.deviceLabel}</strong>
          </div>
          <div className="t-kv">
            <span>Inference</span>
            <strong>{telemetry.inferenceMs.toFixed(2)} ms ({telemetry.visionHz} Hz)</strong>
          </div>
          <div className="t-kv">
            <span>Gesture</span>
            <strong className="gold">{telemetry.activeGesture}</strong>
          </div>

          <button
            type="button"
            className="bench-btn"
            disabled={benchmarkRunning}
            onClick={onRunBenchmark}
          >
            {benchmarkRunning ? (
              <>
                <Gauge size={13} />
                <span>Benchmarking (5s)...</span>
              </>
            ) : (
              <>
                <Play size={13} />
                <span>Run 5s Benchmark</span>
              </>
            )}
          </button>

          {benchmarkResult && (
            <div className="bench-box">
              <div>
                Avg <b>{benchmarkResult.avgLatencyMs.toFixed(2)} ms</b> · P95{' '}
                <b>{benchmarkResult.p95LatencyMs.toFixed(2)} ms</b>
              </div>
              <div>
                Thru <b>{benchmarkResult.throughputFps.toFixed(1)} FPS</b> ({benchmarkResult.samples} samples)
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
