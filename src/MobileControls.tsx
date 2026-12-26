import React, { useEffect, useRef, useState } from 'react';

const triggerKey = (key: string, code: string, type: 'keydown' | 'keyup') => {
  window.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true }));
};

interface TouchBtnProps {
  label: string;
  k: string;
  code: string;
  className: string;
  oneShot?: boolean;
}

const TouchBtn: React.FC<TouchBtnProps> = ({ label, k, code, className, oneShot = false }) => {
  const [active, setActive] = useState(false);

  const handleStart = (e: React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setActive(true);
    triggerKey(k, code, 'keydown');
    if (oneShot) {
      setTimeout(() => {
        setActive(false);
        triggerKey(k, code, 'keyup');
      }, 100);
    }
  };

  const handleEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!oneShot) {
      setActive(false);
      triggerKey(k, code, 'keyup');
    }
  };

  return (
    <button
      type="button"
      onTouchStart={handleStart}
      onTouchEnd={handleEnd}
      onTouchCancel={handleEnd}
      className={`select-none touch-none rounded-2xl border-2 border-white/40 font-bold text-white backdrop-blur-sm transition-transform ${
        active ? 'scale-95 bg-orange-500/75' : 'bg-black/45'
      } ${className}`}
    >
      {label}
    </button>
  );
};

export const MobileControls: React.FC = () => {
  const [isTouch, setIsTouch] = useState(false);
  const [gyroOn, setGyroOn] = useState(false);
  const dragTouchId = useRef<number | null>(null);
  const currentSteer = useRef<'left' | 'right' | null>(null);

  useEffect(() => {
    setIsTouch('ontouchstart' in window || navigator.maxTouchPoints > 0);
  }, []);

  // Gyroscope tilt steering (maps landscape phone tilt to A and D keys)
  useEffect(() => {
    if (!gyroOn) {
      if (currentSteer.current === 'left') triggerKey('a', 'KeyA', 'keyup');
      if (currentSteer.current === 'right') triggerKey('d', 'KeyD', 'keyup');
      currentSteer.current = null;
      return;
    }

    const handleOrientation = (e: DeviceOrientationEvent) => {
      // In landscape mode, beta controls left/right steering tilt
      const isLandscape = window.innerWidth > window.innerHeight;
      const tilt = isLandscape ? (e.beta ?? 0) : (e.gamma ?? 0);
      const deadzone = 8; // degrees of neutral flat hold

      if (tilt < -deadzone) {
        if (currentSteer.current !== 'left') {
          if (currentSteer.current === 'right') triggerKey('d', 'KeyD', 'keyup');
          triggerKey('a', 'KeyA', 'keydown');
          currentSteer.current = 'left';
        }
      } else if (tilt > deadzone) {
        if (currentSteer.current !== 'right') {
          if (currentSteer.current === 'left') triggerKey('a', 'KeyA', 'keyup');
          triggerKey('d', 'KeyD', 'keydown');
          currentSteer.current = 'right';
        }
      } else if (currentSteer.current !== null) {
        if (currentSteer.current === 'left') triggerKey('a', 'KeyA', 'keyup');
        if (currentSteer.current === 'right') triggerKey('d', 'KeyD', 'keyup');
        currentSteer.current = null;
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation);
      if (currentSteer.current === 'left') triggerKey('a', 'KeyA', 'keyup');
      if (currentSteer.current === 'right') triggerKey('d', 'KeyD', 'keyup');
      currentSteer.current = null;
    };
  }, [gyroOn]);

  const toggleGyro = async (e: React.TouchEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!gyroOn && typeof (DeviceOrientationEvent as any)?.requestPermission === 'function') {
      try {
        const res = await (DeviceOrientationEvent as any).requestPermission();
        if (res !== 'granted') return;
      } catch {
        return;
      }
    }
    setGyroOn((prev) => !prev);
  };

  // Touch-drag anywhere on the open screen orbits the camera around the car
  const handleCameraTouchStart = (e: React.TouchEvent) => {
    if (dragTouchId.current !== null) return;
    const touch = e.changedTouches[0];
    dragTouchId.current = touch.identifier;
    window.dispatchEvent(
      new MouseEvent('mousedown', {
        button: 0,
        buttons: 1,
        clientX: touch.clientX,
        clientY: touch.clientY,
        bubbles: true,
      })
    );
  };

  const handleCameraTouchMove = (e: React.TouchEvent) => {
    if (dragTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (touch.identifier === dragTouchId.current) {
        window.dispatchEvent(
          new MouseEvent('mousemove', {
            button: 0,
            buttons: 1,
            clientX: touch.clientX,
            clientY: touch.clientY,
            bubbles: true,
          })
        );
        break;
      }
    }
  };

  const handleCameraTouchEnd = (e: React.TouchEvent) => {
    if (dragTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (touch.identifier === dragTouchId.current) {
        dragTouchId.current = null;
        window.dispatchEvent(
          new MouseEvent('mouseup', {
            button: 0,
            buttons: 0,
            clientX: touch.clientX,
            clientY: touch.clientY,
            bubbles: true,
          })
        );
        break;
      }
    }
  };

  if (!isTouch) return null;

  return (
    <div
      onTouchStart={handleCameraTouchStart}
      onTouchMove={handleCameraTouchMove}
      onTouchEnd={handleCameraTouchEnd}
      onTouchCancel={handleCameraTouchEnd}
      style={{ touchAction: 'none', userSelect: 'none' }}
      className="fixed inset-0 z-40 flex flex-col justify-between p-4"
    >
      {/* Top Bar: Gyro Toggle, Camera POV (C), and Pause (Escape) */}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onTouchStart={toggleGyro}
          className={`select-none touch-none rounded-2xl border-2 px-3 h-11 text-xs font-bold text-white backdrop-blur-sm ${
            gyroOn ? 'border-emerald-400 bg-emerald-600/70' : 'border-white/40 bg-black/45'
          }`}
        >
          GYRO: {gyroOn ? 'ON' : 'OFF'}
        </button>
        <TouchBtn label="CAM" k="c" code="KeyC" oneShot className="h-11 px-4 text-xs tracking-wider" />
        <TouchBtn label="❚❚" k="Escape" code="Escape" oneShot className="h-11 w-11 text-sm" />
      </div>

      {/* Bottom Controls: Steering on Left (or Gyro hint), Pedals + Boost + Handbrake on Right */}
      <div className="flex items-end justify-between">
        <div className="flex gap-3">
          {!gyroOn ? (
            <>
              <TouchBtn label="◀" k="a" code="KeyA" className="h-16 w-16 text-2xl" />
              <TouchBtn label="▶" k="d" code="KeyD" className="h-16 w-16 text-2xl" />
            </>
          ) : (
            <div className="rounded-xl border border-white/25 bg-black/40 px-3 py-2 text-xs font-semibold text-white/80 backdrop-blur-sm">
              TILT PHONE TO STEER
            </div>
          )}
        </div>

        <div className="flex flex-col items-end gap-2">
          <div className="flex gap-2">
            <TouchBtn label="BOOST" k="f" code="KeyF" className="h-12 w-20 text-xs border-orange-400/70" />
            <TouchBtn label="DRIFT" k=" " code="Space" className="h-12 w-20 text-xs border-red-400/70" />
          </div>
          <div className="flex items-end gap-3">
            <TouchBtn label="BRAKE" k="s" code="KeyS" className="h-16 w-16 text-xs" />
            <TouchBtn label="GAS" k="w" code="KeyW" className="h-20 w-20 text-base border-emerald-400/70" />
          </div>
        </div>
      </div>
    </div>
  );
};
