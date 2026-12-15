import React from 'react';
import { GestureSubMode } from '../types/game';

interface FixedGestureKeymapProps {
  subMode: GestureSubMode;
  compact?: boolean;
}

const TWO_HAND_LEFT: Array<{ gesture: string; action: string }> = [
  { gesture: 'Move Hand Up / Down / L / R', action: 'Walk (W A S D)' },
  { gesture: 'Thumb + Index Pinch', action: 'Toggle / Switch Lock-On (Auto in Arenas)' },
];

const TWO_HAND_RIGHT: Array<{ gesture: string; action: string }> = [
  { gesture: 'Open Palm (5 Fingers)', action: 'Ready / Neutral' },
  { gesture: 'Index Finger (1 Finger)', action: 'Normal Slash (I)' },
  { gesture: 'Closed Fist (Hold 0.35s)', action: 'Heavy Attack' },
  { gesture: 'Peace Sign (2 Fingers)', action: 'Dodge (P)' },
  { gesture: 'Thumbs Up', action: 'Interact (E)' },
  { gesture: 'Hold Open Palm (1s) / [C]', action: 'Center View' },
];

const FACE_FALLBACK_ROWS: Array<{ gesture: string; action: string }> = [
  { gesture: 'Head Tilt Fwd/Back · Roll L/R', action: 'Walk (WASD)' },
  { gesture: 'Head Yaw L/R · Pitch Up/Dn', action: 'Camera Look (OKL;)' },
  { gesture: 'Quick Mouth Open / Jaw Tap', action: 'Normal Slash (I)' },
  { gesture: 'Wide Mouth Open (>350ms)', action: 'Heavy Attack' },
  { gesture: 'Quick Eyebrow Raise / Nod', action: 'Dodge (P)' },
  { gesture: '1.2s Eye Blink Hold', action: 'Interact (E)' },
  { gesture: 'Hold Neutral (1s) / [C]', action: 'Center View' },
];

export const FixedGestureKeymap: React.FC<FixedGestureKeymapProps> = ({
  subMode,
  compact = false,
}) => {
  if (subMode === 'head') {
    if (compact) {
      return (
        <div className="keymap-compact">
          <div className="keymap-title">FACE / HEAD ONLY (FALLBACK)</div>
          {FACE_FALLBACK_ROWS.map((r) => (
            <div key={r.action} className="km-compact-row">
              <span className="km-act">{r.action}</span>
              <span className="km-desc">{r.gesture}</span>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="keymap-card">
        <div className="keymap-twohand-col">
          <div className="keymap-col-title cyan">FACE / HEAD ONLY (ONE-HAND / HANDS-FREE FALLBACK)</div>
          {FACE_FALLBACK_ROWS.map((r) => (
            <div key={r.action} className="keymap-pair-row">
              <span className="km-gesture">{r.gesture}</span>
              <span className="km-act">{r.action}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="keymap-compact">
        <div className="keymap-title">LEFT HAND · MOVE &amp; LOCK-ON</div>
        {TWO_HAND_LEFT.map((r) => (
          <div key={r.action} className="km-compact-row">
            <span className="km-act">{r.action.split('(')[0].trim()}</span>
            <span className="km-desc">{r.gesture}</span>
          </div>
        ))}
        <div className="keymap-title" style={{ marginTop: 6 }}>
          RIGHT HAND · COMBAT ACTIONS
        </div>
        {TWO_HAND_RIGHT.map((r) => (
          <div key={r.action} className="km-compact-row">
            <span className="km-act">{r.action}</span>
            <span className="km-desc">{r.gesture}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="keymap-card two-hand-grid">
      <div className="keymap-twohand-col">
        <div className="keymap-col-title cyan">LEFT HAND (NAVIGATION &amp; LOCK-ON)</div>
        {TWO_HAND_LEFT.map((r) => (
          <div key={r.action} className="keymap-pair-row">
            <span className="km-gesture">{r.gesture}</span>
            <span className="km-act">{r.action}</span>
          </div>
        ))}
      </div>

      <div className="keymap-twohand-col">
        <div className="keymap-col-title gold">RIGHT HAND (COMBAT &amp; ACTIONS)</div>
        {TWO_HAND_RIGHT.map((r) => (
          <div key={r.action} className="keymap-pair-row">
            <span className="km-gesture">{r.gesture}</span>
            <span className="km-act">{r.action}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
