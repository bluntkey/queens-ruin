import React, { useEffect, useRef } from 'react';
import { GestureSubMode, Point3D } from '../types/game';

interface LandmarkPreviewProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  landmarks: Point3D[];
  leftHandLandmarks: Point3D[];
  rightHandLandmarks: Point3D[];
  leftStickX: number;
  leftStickY: number;
  turnYaw: number;
  turnPitch: number;
  leftActive: boolean;
  subMode: GestureSubMode;
  detected: boolean;
}

const HAND_EDGES: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const FACE_KEY = [1, 10, 152, 33, 263, 13, 14, 159, 145, 386, 374];

export const LandmarkPreview: React.FC<LandmarkPreviewProps> = ({
  videoRef,
  landmarks,
  leftHandLandmarks,
  rightHandLandmarks,
  leftStickX,
  leftStickY,
  turnYaw,
  turnPitch,
  leftActive,
  subMode,
  detected,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const video = videoRef.current;
    if (video && video.readyState >= 2) {
      ctx.save();
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, w, h);
      ctx.restore();
    } else {
      ctx.fillStyle = '#070b16';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.fillStyle = 'rgba(5, 8, 18, 0.38)';
    ctx.fillRect(0, 0, w, h);

    const mx = (x: number) => (1 - x) * w;
    const my = (y: number) => y * h;

    const drawHandSkeleton = (pts: Point3D[], boneColor: string, tipColor: string) => {
      if (pts.length < 21) return;
      ctx.strokeStyle = boneColor;
      ctx.lineWidth = 1.6;
      for (const [a, b] of HAND_EDGES) {
        const pa = pts[a];
        const pb = pts[b];
        if (!pa || !pb) continue;
        ctx.beginPath();
        ctx.moveTo(mx(pa.x), my(pa.y));
        ctx.lineTo(mx(pb.x), my(pb.y));
        ctx.stroke();
      }
      for (let i = 0; i < 21; i++) {
        const p = pts[i];
        ctx.fillStyle = i === 4 || i === 8 ? tipColor : '#f1f5f9';
        ctx.beginPath();
        ctx.arc(mx(p.x), my(p.y), 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    if (subMode === 'hand') {
      // Midline separator between Left Hand (Move) & Right Hand (Action)
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 4);
      ctx.lineTo(w * 0.5, h - 4);
      ctx.stroke();
      ctx.setLineDash([]);

      if (leftHandLandmarks.length >= 21) {
        drawHandSkeleton(leftHandLandmarks, '#38bdf8', '#7dd3fc');
      }
      if (rightHandLandmarks.length >= 21) {
        drawHandSkeleton(rightHandLandmarks, '#f59e0b', '#fde68a');
      }
      if (!leftActive && rightHandLandmarks.length === 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 9.5px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Show Left (Move) & Right (Action)', w * 0.5, h * 0.44);
      }

      // Left-Hand Virtual Joystick reticle in bottom-left corner
      const jx = 26;
      const jy = h - 26;
      const jr = 18;
      ctx.strokeStyle = leftActive ? 'rgba(56, 189, 248, 0.78)' : 'rgba(148, 163, 184, 0.4)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(jx, jy, jr, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.beginPath();
      ctx.arc(jx, jy, 4.5, 0, Math.PI * 2);
      ctx.stroke();

      const dotX = jx + leftStickX * (jr - 4);
      const dotY = jy + leftStickY * (jr - 4);
      ctx.fillStyle = leftActive ? '#38bdf8' : '#64748b';
      ctx.beginPath();
      ctx.arc(dotX, dotY, 4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (!detected || landmarks.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Center face in view...', w * 0.5, h * 0.5);
      return;
    }

    ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
    for (let i = 0; i < landmarks.length; i += 8) {
      const p = landmarks[i];
      ctx.beginPath();
      ctx.arc(mx(p.x), my(p.y), 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const idx of FACE_KEY) {
      const p = landmarks[idx];
      if (!p) continue;
      ctx.fillStyle = idx === 1 ? '#fbbf24' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(mx(p.x), my(p.y), 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Clear Face Directional Polarity Indicators
    const fwdActive = leftStickY < -0.15 || turnPitch > 0.15;
    const backActive = leftStickY > 0.15 || turnPitch < -0.15;
    const leftDirActive = leftStickX < -0.15 || turnYaw > 0.15;
    const rightDirActive = leftStickX > 0.15 || turnYaw < -0.15;

    ctx.font = '700 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = fwdActive ? '#fbbf24' : 'rgba(148, 163, 184, 0.65)';
    ctx.fillText('↑ W', w * 0.5, 13);
    ctx.fillStyle = backActive ? '#fbbf24' : 'rgba(148, 163, 184, 0.65)';
    ctx.fillText('↓ S', w * 0.5, h - 7);

    ctx.textAlign = 'left';
    ctx.fillStyle = leftDirActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.65)';
    ctx.fillText('← L', 7, h * 0.5 + 3);
    ctx.textAlign = 'right';
    ctx.fillStyle = rightDirActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.65)';
    ctx.fillText('R →', w - 7, h * 0.5 + 3);
  }, [
    videoRef,
    landmarks,
    leftHandLandmarks,
    rightHandLandmarks,
    leftStickX,
    leftStickY,
    turnYaw,
    turnPitch,
    leftActive,
    subMode,
    detected,
  ]);

  return <canvas ref={canvasRef} width={190} height={126} className="pip-cam-canvas" />;
};
