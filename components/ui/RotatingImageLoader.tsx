"use client";

import React, { useState } from 'react';
import { useLeague } from '@/lib/LeagueContext';

const DEFAULT_LOADER_IMAGE = '/images/Poker-Chip-Isloated-Blue.png';

interface RotatingImageLoaderProps {
  alt?: string;
  size?: 'small' | 'default' | 'medium' | 'large';
  className?: string;
}

/**
 * Spinning loader for league pages. Shows the league's own image, or the poker
 * chip when the league has none or its image fails to load.
 */
const RotatingImageLoader: React.FC<RotatingImageLoaderProps> = ({
  alt = 'Loading...',
  size = 'default',
  className = ''
}) => {
  const { leagueImageUrl } = useLeague();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const showLeagueImage = Boolean(leagueImageUrl) && leagueImageUrl !== failedUrl;
  const src = showLeagueImage ? leagueImageUrl! : DEFAULT_LOADER_IMAGE;

  // Map size prop to actual dimensions
  const sizeClasses = {
    small: 'w-12 h-12',
    default: 'w-20 h-20',
    medium: 'w-[194px] h-[200px]', // the chip's natural size, as this size has always rendered
    large: 'w-32 h-32'
  };

  return (
    <div className={`flex items-center justify-center ${className}`}>
      <img
        // An image can fail before React attaches onError, so also check on mount
        ref={(img) => {
          if (showLeagueImage && img?.complete && img.naturalWidth === 0) setFailedUrl(src);
        }}
        src={src}
        alt={alt}
        onError={() => {
          if (showLeagueImage) setFailedUrl(src);
        }}
        className={`${sizeClasses[size]} ${showLeagueImage ? 'object-contain' : ''} animate-spin`}
        style={{
          animationDuration: '1s',
          animationTimingFunction: 'linear',
          animationIterationCount: 'infinite'
        }}
      />
    </div>
  );
};

export default RotatingImageLoader;
