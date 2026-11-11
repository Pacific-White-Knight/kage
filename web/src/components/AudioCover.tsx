import { useState } from 'react';
import { artSized } from '../lib/art';

/**
 * A collection's cover in a square: the whole image (book covers are tall), over a blurred,
 * dimmed copy of itself filling the rest. Fills its (relative, overflow-hidden) parent.
 */
export const AudioCover = ({ src, width }: { src: string; width: number }) => {
  const sized = artSized(src, width);
  const [loaded, setLoaded] = useState(false);
  return (
    <>
      <img
        src={sized}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-xl"
      />
      <img
        src={sized}
        alt=""
        loading="lazy"
        decoding="async"
        className={`art-edge absolute inset-0 h-full w-full object-contain transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        onLoad={() => setLoaded(true)}
      />
    </>
  );
};
