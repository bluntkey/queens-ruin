import React from 'react';
import { Cpu, Gamepad2, Hand, KeyRound, Play, ScanFace, Sparkles, Wifi, WifiOff } from 'lucide-react';
import { ControlMode, EngineMode, GestureSubMode } from '../types/game';
import { FixedGestureKeymap } from './FixedGestureKeymap';

interface TitleScreenProps {
  loadingAssets: boolean;
  loadProgress: number;
  loadLabel: string;
  controlMode: ControlMode;
  gestureSubMode: GestureSubMode;
  engineMode: EngineMode;
  wsConnected: boolean;
  startingCamera: boolean;
  errorMsg: string | null;
  onSelectControlMode: (m: ControlMode) => void;
  onSelectGestureSubMode: (s: GestureSubMode) => void;
  onSelectEngineMode: (e: EngineMode) => void;
  onPlay: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({
  loadingAssets,
  loadProgress,
  loadLabel,
  controlMode,
  gestureSubMode,
  engineMode,
  wsConnected,
  startingCamera,
  errorMsg,
  onSelectControlMode,
  onSelectGestureSubMode,
  onSelectEngineMode,
  onPlay,
}) => {
  return (
    <div className="modal-center title-backdrop">
      <div className={`retro-card ${controlMode === 'accessibility' ? 'title-card-wide' : 'title-card'}`}>
        <div className="retro-badge">
          <Sparkles size={12} />
          <span>FOUR SEALS COURTYARD · 4 BOSS ARENAS</span>
        </div>

        <h1 className="queens-title">QUEEN&apos;S RUIN</h1>
        <p className="queens-sub">
          PS1 Retro-Fantasy Action-RPG · Defeat the 4 Wardens &amp; Unseal the Sanctum
        </p>

        {loadingAssets ? (
          <div className="loader-box">
            <div className="loader-text">
              Loading CC0 3D Ruins &amp; Bosses ({loadProgress}%) — {loadLabel}
            </div>
            <div className="bar-track">
              <div className="bar-fill cyan" style={{ width: `${loadProgress}%` }} />
            </div>
          </div>
        ) : (
          <>
            {/* Two-Mode Selector */}
            <div className="mode-pair">
              <button
                type="button"
                className={`mode-btn ${controlMode === 'keyboard' ? 'active' : ''}`}
                onClick={() => onSelectControlMode('keyboard')}
              >
                <Gamepad2 size={18} />
                <div>
                  <div className="m-name">Normal Keyboard Mode</div>
                  <div className="m-desc">Zero-Camera · Max 60+ FPS</div>
                </div>
              </button>

              <button
                type="button"
                className={`mode-btn ${controlMode === 'accessibility' ? 'active' : ''}`}
                onClick={() => onSelectControlMode('accessibility')}
              >
                <ScanFace size={18} />
                <div>
                  <div className="m-name">Accessibility Mode</div>
                  <div className="m-desc">Finger &amp; Face Gestures (Instant)</div>
                </div>
              </button>
            </div>

            {controlMode === 'keyboard' ? (
              <div className="controls-preview">
                <div>
                  <KeyRound size={13} /> <b>West:</b> Ember Acolyte · <b>East:</b> Iron Warden · <b>South:</b> Astral Magister · <b>NE:</b> Twin Nailmasters
                </div>
                <div>
                  <b>WASD</b> Move | <b>O K L ;</b> Look | <b>I</b> Slash (Hold Heavy) | <b>P</b> Dodge | <b>E</b> Interact
                </div>
              </div>
            ) : (
              <div className="access-panel">
                <div className="sub-row">
                  <button
                    type="button"
                    className={`sub-pill ${gestureSubMode === 'hand' ? 'active' : ''}`}
                    onClick={() => onSelectGestureSubMode('hand')}
                  >
                    <Hand size={13} /> Two-Handed (Left=Move, Right=Action)
                  </button>
                  <button
                    type="button"
                    className={`sub-pill ${gestureSubMode === 'head' ? 'active' : ''}`}
                    onClick={() => onSelectGestureSubMode('head')}
                  >
                    <ScanFace size={13} /> Face / Head Only (Fallback)
                  </button>
                </div>

                <div className="sub-row">
                  <button
                    type="button"
                    className={`sub-pill ${engineMode === 'browser' ? 'active' : ''}`}
                    onClick={() => onSelectEngineMode('browser')}
                  >
                    <Cpu size={13} /> Browser MediaPipe (Round 1)
                  </button>
                  <button
                    type="button"
                    className={`sub-pill ${engineMode === 'openvino' ? 'active' : ''}`}
                    onClick={() => onSelectEngineMode('openvino')}
                  >
                    {wsConnected ? <Wifi size={13} /> : <WifiOff size={13} />} Intel OpenVINO (ws://8765)
                  </button>
                </div>

                <FixedGestureKeymap subMode={gestureSubMode} />
              </div>
            )}

            {errorMsg && <div className="err-strip">{errorMsg}</div>}

            <button
              type="button"
              className="retro-primary-btn"
              disabled={startingCamera}
              onClick={onPlay}
            >
              <Play size={17} fill="currentColor" />
              <span>{startingCamera ? 'STARTING VISION ENGINE...' : 'ENTER THE COURTYARD'}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
