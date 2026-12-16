'use client';

import { useEffect, useRef } from 'react';

interface RadarEvent {
  id: string;
  lat: number;
  lng: number;
  level: 'critical' | 'warning' | 'info';
}

interface MotionTrackerProps {
  events: RadarEvent[];
  mapCenter: { lat: number; lng: number };
  zoom: number;
}

export function MotionTracker({ events, mapCenter, zoom }: MotionTrackerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const fpsGate = useRef(0);
  const eventsRef = useRef<RadarEvent[]>(events);
  const centerRef = useRef(mapCenter);

  useEffect(() => {
    eventsRef.current = events;
    centerRef.current = mapCenter;
  }, [events, mapCenter]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 160;
    const center = size / 2;
    const radius = center - 10;

    const draw = (time: number) => {
      if (time - fpsGate.current < 33) {
        rafRef.current = requestAnimationFrame(draw);
        return;
      }
      fpsGate.current = time;

      ctx.clearRect(0, 0, size, size);

      ctx.beginPath();
      ctx.arc(center, center, radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(10, 10, 10, 0.8)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      [0.33, 0.66].forEach((fraction) => {
        ctx.beginPath();
        ctx.arc(center, center, radius * fraction, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.08)';
        ctx.stroke();
      });

      ctx.strokeStyle = 'rgba(52, 211, 153, 0.1)';
      ctx.beginPath();
      ctx.moveTo(center, center - radius);
      ctx.lineTo(center, center + radius);
      ctx.moveTo(center - radius, center);
      ctx.lineTo(center + radius, center);
      ctx.stroke();

      const sweepAngle = (Date.now() / 3000) % (Math.PI * 2);
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.lineTo(center + Math.cos(sweepAngle) * radius, center + Math.sin(sweepAngle) * radius);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const gradient = ctx.createConicGradient(sweepAngle, center, center);
      gradient.addColorStop(0, 'rgba(52, 211, 153, 0.15)');
      gradient.addColorStop(0.15, 'rgba(52, 211, 153, 0)');
      gradient.addColorStop(1, 'rgba(52, 211, 153, 0)');
      ctx.beginPath();
      ctx.arc(center, center, radius, 0, Math.PI * 2);
      ctx.fillStyle = gradient;
      ctx.fill();

      for (const event of eventsRef.current) {
        const dx = (event.lng - centerRef.current.lng) / 180;
        const dy = -(event.lat - centerRef.current.lat) / 90;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 1) continue;

        const px = center + dx * radius;
        const py = center + dy * radius;

        ctx.beginPath();
        ctx.arc(px, py, 2.5, 0, Math.PI * 2);
        if (event.level === 'critical') {
          ctx.fillStyle = '#ef4444';
        } else if (event.level === 'warning') {
          ctx.fillStyle = '#f59e0b';
        } else {
          ctx.fillStyle = '#34d399';
        }
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(center, center, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#22c55e';
      ctx.fill();

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const visible = zoom >= 8;

  return (
    <canvas
      ref={canvasRef}
      width={160}
      height={160}
      className={`motion-tracker tactical-desktop-only ${visible ? 'is-visible' : 'is-hidden'}`}
    />
  );
}
