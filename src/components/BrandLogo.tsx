import { useState } from 'react';
import defaultAmhLogo from '../assets/images/amh_brand_logo_1795129879869.jpg';

export const DEFAULT_BRAND_LOGO_URL = defaultAmhLogo;

interface BrandLogoProps {
  logoUrl?: string;
  companyName?: string;
  accentColor?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES = {
  sm: 'w-9 h-9',
  md: 'w-12 h-12',
  lg: 'w-16 h-16',
};

export function BrandLogo({
  logoUrl,
  companyName = 'AMH للمحاسبة',
  accentColor = '#0369A1',
  size = 'sm',
  className = '',
}: BrandLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const effectiveSrc = logoUrl && logoUrl.trim() ? logoUrl.trim() : DEFAULT_BRAND_LOGO_URL;

  if (effectiveSrc && !imgFailed) {
    return (
      <div
        className={`${SIZE_CLASSES[size]} rounded-lg border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0 p-0.5 ${className}`}
      >
        <img
          src={effectiveSrc}
          alt={companyName}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASSES[size]} rounded-lg overflow-hidden flex items-center justify-center shrink-0 ${className}`}
      style={{ backgroundColor: accentColor }}
      aria-label={companyName}
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full"
      >
        <rect width="64" height="64" rx="12" fill="currentColor" fillOpacity="0.06" />
        <path
          d="M14 44L25 18H31L42 44H36.2L33.7 37.8H22.3L19.8 44H14ZM24.2 33H31.8L28 23.4L24.2 33Z"
          fill="#FFFFFF"
        />
        <path d="M44 20H50V44H44V20Z" fill="#38BDF8" />
        <circle cx="47" cy="14" r="3" fill="#FFFFFF" />
      </svg>
    </div>
  );
}
