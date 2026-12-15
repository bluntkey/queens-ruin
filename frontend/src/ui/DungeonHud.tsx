import React from 'react';
import {
  BookOpen,
  Gamepad2,
  KeyRound,
  LockOpen,
  Pause,
  RotateCcw,
  ScanFace,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ControlMode, DungeonHudState } from '../types/game';
import { FixedGestureKeymap } from './FixedGestureKeymap';

interface DungeonHudProps {
  hud: DungeonHudState;
  muted: boolean;
  showKeymapBadge: boolean;
  onToggleKeymapBadge: () => void;
  onToggleAutoInteract: () => void;
  onToggleMute: () => void;
  onPause: () => void;
  onSwitchMode: (nextMode: ControlMode) => void;
  onRevive: () => void;
  onRestart: () => void;
}

export const DungeonHud: React.FC<DungeonHudProps> = ({
  hud,
  muted,
  showKeymapBadge,
  onToggleKeymapBadge,
  onToggleAutoInteract,
  onToggleMute,
  onPause,
  onSwitchMode,
  onRevive,
  onRestart,
}) => {
  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const stamPct = Math.max(0, Math.min(100, (hud.stamina / hud.maxStamina) * 100));

  return (
    <>
      {/* Top-Left Vitality, Stamina & 4 Arena Keys */}
      <div className="hud-topleft">
        <div className="vital-bars">
          <div className="vital-row">
            <span className="vital-lbl">HP</span>
            <div className="vital-track">
              <div className="vital-fill hp" style={{ width: `${hpPct}%` }} />
            </div>
            <span className="vital-val">{hud.hp}</span>
          </div>

          <div className="vital-row">
            <span className="vital-lbl">STM</span>
            <div className="vital-track">
              <div className="vital-fill stam" style={{ width: `${stamPct}%` }} />
            </div>
            <span className="vital-val">{hud.stamina}</span>
          </div>

          <div className="hud-chips-row">
            <span className={`hud-chip ${hud.keys.ember ? 'gold' : ''}`}>
              <KeyRound size={11} /> Ember
            </span>
            <span className={`hud-chip ${hud.keys.iron ? 'gold' : ''}`}>
              <KeyRound size={11} /> Iron
            </span>
            <span className={`hud-chip ${hud.keys.astral ? 'gold' : ''}`}>
              <KeyRound size={11} /> Astral
            </span>
            <span className={`hud-chip ${hud.keys.twins ? 'gold' : ''}`}>
              <KeyRound size={11} /> Twins
            </span>
            {hud.gateOpen && (
              <span className="hud-chip cyan">
                <LockOpen size={11} /> Sanctum Open
              </span>
            )}
            {hud.swordChargePct > 15 && (
              <span className="hud-chip gold">Charge {hud.swordChargePct}%</span>
            )}
          </div>

          <div className="chamber-name">
            {hud.zoneTitle} · Keys {hud.keys.count}/4
          </div>
        </div>

        <div className="hud-btns">
          <button
            type="button"
            className="retro-icon-btn"
            onClick={() =>
              onSwitchMode(hud.controlMode === 'keyboard' ? 'accessibility' : 'keyboard')
            }
            title={
              hud.controlMode === 'keyboard'
                ? 'Switch to Accessibility Gesture Mode'
                : 'Switch to Normal Keyboard Mode'
            }
          >
            {hud.controlMode === 'keyboard' ? <ScanFace size={14} /> : <Gamepad2 size={14} />}
          </button>
          {hud.controlMode === 'accessibility' && (
            <button
              type="button"
              className="retro-icon-btn"
              onClick={onToggleKeymapBadge}
              title="Toggle Fixed Gesture Keymap"
            >
              <BookOpen size={14} />
            </button>
          )}
          <button type="button" className="retro-icon-btn" onClick={onToggleMute} title="Mute / Unmute">
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          <button type="button" className="retro-icon-btn" onClick={onPause} title="Pause (Esc)">
            <Pause size={14} />
          </button>
          <button type="button" className="retro-icon-btn" onClick={onRestart} title="New Run">
            <RotateCcw size={14} />
          </button>
        </div>
      </div>

      {/* Toggleable Fixed Gesture Keymap Badge in Accessibility Mode */}
      {hud.controlMode === 'accessibility' && showKeymapBadge && (
        <div className="keymap-badge-panel">
          <FixedGestureKeymap subMode={hud.gestureSubMode} compact />
          <button
            type="button"
            className="bench-btn"
            style={{ width: '100%', marginTop: 6, padding: '4px 6px', fontSize: '0.67rem' }}
            onClick={onToggleAutoInteract}
          >
            Auto-Interact Assist: {hud.autoInteractAssist ? 'ON' : 'OFF'}
          </button>
        </div>
      )}

      {/* Top-Center Active Boss Nameplate & Health Bar */}
      {hud.activeBoss && (
        <div className="top-boss-bar">
          <div className="boss-header">
            <span className="boss-name-title">{hud.activeBoss.name}</span>
            <span className={`boss-sub-tag ${hud.activeBoss.staggered ? 'stagger' : ''}`}>
              {hud.activeBoss.subtitle}
            </span>
          </div>
          <div className="boss-track">
            <div
              className={`boss-fill ${hud.activeBoss.staggered ? 'stagger' : ''}`}
              style={{
                width: `${Math.max(0, (hud.activeBoss.hp / hud.activeBoss.maxHp) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Pixel Reticle + Heavy Charge Ring */}
      <div className={`pixel-crosshair ${hud.interactPrompt ? 'targeted' : ''}`} />
      {hud.swordChargePct > 5 && (
        <div
          className="crosshair-charge-ring"
          style={{ '--charge-pct': `${hud.swordChargePct}%` } as React.CSSProperties}
        />
      )}

      {/* Live Two-Handed / Face Accessibility Feedback Pills */}
      {hud.controlMode === 'accessibility' && (
        <div className="gesture-feedback-bar">
          <span className="gf-pill left">
            {hud.gestureSubMode === 'head' ? 'FACE' : 'LEFT'}: <b>{hud.leftBadge}</b>
            {hud.lockedBossName ? ` [LOCKED ON: ${hud.lockedBossName}]` : ''}
          </span>
          <span className="gf-pill right">
            {hud.gestureSubMode === 'head' ? 'ACTION' : 'RIGHT'}: <b>{hud.rightBadge}</b>
          </span>
        </div>
      )}

      {/* Discovery / Key Banner */}
      {hud.statusBanner && (
        <div className="area-banner">
          <Sparkles size={13} />
          <span>{hud.statusBanner}</span>
        </div>
      )}

      {/* Reticle Interact Prompt */}
      {hud.interactPrompt && (
        <div className="interact-prompt">{hud.interactPrompt}</div>
      )}

      {/* Minimal Bottom Controls Legend */}
      <div className="controls-bar">
        <span>
          {hud.controlMode === 'accessibility'
            ? `ACCESSIBILITY (${hud.gestureSubMode === 'head' ? 'FACE/HEAD FALLBACK' : 'TWO-HANDED'}) · `
            : !hud.pointerLocked
              ? 'Click Viewport for Mouse Look | '
              : ''}
          <b>WASD</b> Move | <b>O K L ;</b> Look | <b>I</b> Slash (Hold Heavy) |{' '}
          <b>P</b> Dodge | <b>E</b> Interact
          {hud.controlMode === 'accessibility' && (
            <>
              {' '}
              | <b>[C]</b> Center View
            </>
          )}
        </span>
      </div>

      {/* Pause / Defeat / Victory Modals */}
      {(hud.phase === 'paused' || hud.phase === 'defeat' || hud.phase === 'victory') && (
        <div className="modal-center">
          <div className="retro-card end-card">
            <h2>
              {hud.phase === 'victory'
                ? 'DEMO COMPLETE — SANCTUM UNSEALED'
                : hud.phase === 'defeat'
                  ? 'SLAIN IN THE ARENA'
                  : 'EXPEDITION PAUSED'}
            </h2>
            <p>
              {hud.phase === 'victory'
                ? 'All four Wardens defeated and all 4 keys claimed. The Sanctum stands open before you!'
                : hud.phase === 'defeat'
                  ? `You fell with ${hud.keys.count}/4 Arena Keys. Revive at the Hub Crystal with your defeated bosses cleared, or start a fresh run.`
                  : `Active Control: ${
                      hud.controlMode === 'keyboard'
                        ? 'Normal Keyboard Mode'
                        : `Accessibility Mode (${hud.gestureSubMode})`
                    }`}
            </p>
            <div className="end-btns">
              {hud.phase === 'paused' && (
                <>
                  <button type="button" className="retro-primary-btn" onClick={onPause}>
                    RESUME
                  </button>
                  <button
                    type="button"
                    className="retro-secondary-btn"
                    onClick={() =>
                      onSwitchMode(hud.controlMode === 'keyboard' ? 'accessibility' : 'keyboard')
                    }
                  >
                    {hud.controlMode === 'keyboard' ? 'Use Gesture Mode' : 'Use Keyboard Mode'}
                  </button>
                </>
              )}
              {hud.phase === 'defeat' && (
                <button type="button" className="retro-primary-btn" onClick={onRevive}>
                  REVIVE AT HUB
                </button>
              )}
              <button
                type="button"
                className={hud.phase === 'victory' ? 'retro-primary-btn' : 'retro-secondary-btn'}
                onClick={onRestart}
              >
                {hud.phase === 'victory' ? 'PLAY AGAIN' : 'NEW RUN'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
