'use client';

import type { PictureFrame } from '@/types/config';
import { FRAME_CAPTION_INK, FRAME_PAPER, framePaper, printShadow } from '@/lib/picture-frame';
import { resolveFontStack } from '@/lib/font-registry';

interface FramedPictureProps {
  /** The print's box, before it is turned, in the pixels of whatever it sits in. */
  left: number;
  top: number;
  width: number;
  height: number;
  frame: PictureFrame;
  /** Degrees turned about the print's middle. */
  tilt: number;
  /** Written on a Polaroid's foot. */
  caption?: string;
  /** Rounded corners for a picture with no paper round it (the card's own radius). */
  radius?: number;
  zIndex?: number;
  /** Extra style for the print as a whole (a fade as it arrives or leaves). */
  style?: React.CSSProperties;
  testId?: string;
  /** The picture, which fills the window in the paper. */
  children: React.ReactNode;
}

/**
 * A picture as a print: the paper round it (none, a white border, or a
 * Polaroid with its wide foot), turned, with its shadow. The one piece the
 * Image card, the Photo Slideshow card and the collage all draw a print
 * with. Sizes are plain pixels and plain sides, as an old wall browser needs.
 */
export default function FramedPicture({ left, top, width, height, frame, tilt, caption, radius = 0, zIndex, style, testId, children }: FramedPictureProps) {
  const paper = framePaper(frame, width, height);
  const papered = frame !== 'none';
  return (
    <div
      data-testid={testId}
      data-picture-frame={frame}
      style={{
        position: 'absolute',
        left,
        top,
        width,
        height,
        zIndex,
        transform: tilt ? `rotate(${tilt}deg)` : undefined,
        backgroundColor: papered ? FRAME_PAPER : undefined,
        boxShadow: printShadow(width),
        borderRadius: papered ? 0 : radius,
        ...style,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: paper.edge,
          top: paper.edge,
          right: paper.edge,
          bottom: paper.foot,
          overflow: 'hidden',
          borderRadius: papered ? 0 : radius,
        }}
      >
        {children}
      </div>
      {frame === 'polaroid' && caption ? (
        <div
          data-testid="picture-caption"
          style={{
            position: 'absolute',
            left: paper.edge,
            right: paper.edge,
            bottom: 0,
            height: paper.foot,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: FRAME_CAPTION_INK,
            fontFamily: resolveFontStack('caveat'),
            fontSize: Math.max(10, Math.round(paper.foot * 0.56)),
            lineHeight: 1,
          }}
        >
          {/* The words are their own box: a flex row never cuts its text with an ellipsis, it only clips both ends. */}
          <span style={{ minWidth: 0, maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingTop: '0.1em', paddingBottom: '0.1em' }}>
            {caption}
          </span>
        </div>
      ) : null}
    </div>
  );
}
