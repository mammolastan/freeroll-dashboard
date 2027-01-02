'use client';

import { MouseEvent, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { X } from 'lucide-react';

const MAX_HEIGHT = 500;

interface PostImageProps {
  src: string;
  alt: string;
  size?: { width: number; height: number };
}

/** A picture in a post, at most 500px tall. Tap it to see it larger. */
export default function PostImage({ src, alt, size }: PostImageProps) {
  const [isOpen, setIsOpen] = useState(false);
  // A width, not a max-height: the space is then right before the picture loads
  const width = size && Math.round(Math.min(size.width, (MAX_HEIGHT * size.width) / size.height));

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={`View larger: ${alt || 'picture'}`}
        className="mx-auto block max-w-full cursor-zoom-in rounded-[10px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-400"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          {...size}
          style={width ? { width } : { maxHeight: MAX_HEIGHT }}
          loading="lazy"
          className="!my-0 h-auto max-w-full rounded-[10px] border border-slate-700"
        />
      </button>
      {isOpen && createPortal(<Popup src={src} alt={alt} onClose={() => setIsOpen(false)} />, document.body)}
    </>
  );
}

/** Fits the picture to the screen. Tapping it zooms in, which a wide screenshot needs on a phone. */
function Popup({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [isZoomed, setIsZoomed] = useState(false);

  useEffect(() => {
    const page = document.documentElement;
    const before = page.style.overflow;
    page.style.overflow = 'hidden';
    const box = dialog.current;
    if (box && !box.open) box.showModal();
    return () => {
      page.style.overflow = before;
    };
  }, []);

  const toggleZoom = (event: MouseEvent<HTMLImageElement>) => {
    event.stopPropagation();
    const picture = event.currentTarget;
    const box = picture.getBoundingClientRect();
    if (!isZoomed && picture.naturalWidth <= box.width + 1) return; // Already at its full size
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    flushSync(() => setIsZoomed(!isZoomed));
    // Keep the tapped spot in the middle
    dialog.current?.scrollTo(
      picture.offsetLeft + x * picture.offsetWidth - window.innerWidth / 2,
      picture.offsetTop + y * picture.offsetHeight - window.innerHeight / 2,
    );
  };

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={() => dialog.current?.close()}
      aria-label={alt || 'Picture'}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-auto bg-[#0b1120]/95 p-0 backdrop:bg-transparent"
    >
      <button
        type="button"
        aria-label="Close"
        className="fixed right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
      >
        <X size={20} aria-hidden />
      </button>
      <div className="flex min-h-full w-max min-w-full items-center justify-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          onClick={toggleZoom}
          className={
            isZoomed
              ? 'h-auto w-[250vw] max-w-none cursor-zoom-out sm:w-auto'
              : 'h-auto max-h-[calc(100dvh-8rem)] w-auto max-w-[calc(100vw-1rem)] cursor-zoom-in rounded-[10px] sm:max-w-[calc(100vw-4rem)]'
          }
        />
      </div>
    </dialog>
  );
}
