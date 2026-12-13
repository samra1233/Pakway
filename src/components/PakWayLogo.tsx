import React, { useState } from 'react';

interface PakWayLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  showBadge?: string;
}

export const PakWayLogo: React.FC<PakWayLogoProps> = ({
  size = 'md',
  className = '',
  showBadge,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const dimensions = {
    sm: 'h-10 w-36',
    md: 'h-12 w-44',
    lg: 'h-14 w-52',
  }[size];

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {imgFailed ? (
        <div className="inline-flex items-center gap-2 px-1 py-1">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white font-display font-extrabold text-sm flex items-center justify-center shadow-xs">
            PW
          </span>
          <span className="font-display text-xl font-extrabold tracking-tight text-slate-900">
            Pak<span className="text-emerald-700">Way</span>
          </span>
        </div>
      ) : (
        <div className={`relative ${dimensions} overflow-hidden flex items-center justify-center shrink-0`}>
          <img
            src="/assets/aistudio/image_a9f48f2c.png"
            alt="PakWay Logo"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-center scale-[1.35] mix-blend-multiply pointer-events-none"
          />
        </div>
      )}
      {showBadge && (
        <>
          <span className="h-4 w-px bg-slate-300/80 shrink-0" />
          <span className="text-xs font-semibold text-slate-600 tracking-tight whitespace-nowrap">
            {showBadge}
          </span>
        </>
      )}
    </div>
  );
};
