'use client';

import type { ModuleStyle, PictureFrame } from '@/types/config';
import type { PictureBox } from '@/lib/media-paths';
import { fitTiltedPrint, printShadowRoom } from '@/lib/picture-frame';
import { useElementBox } from '@/hooks/useElementBox';
import ModuleWrapper from '../ModuleWrapper';
import FramedPicture from './FramedPicture';

interface PrintCardProps {
  style: ModuleStyle;
  frame: PictureFrame;
  tilt: number;
  caption?: string;
  /** The card's size in canvas pixels, used until the card has measured itself. */
  boxSize?: PictureBox;
  /** The size assumed when neither is known (the module's default size). */
  fallbackBox: PictureBox;
  /** The picture, given the size of the window it is drawn in. */
  children: (window: PictureBox) => React.ReactNode;
}

/**
 * A picture card drawn as a print: framed, turned, or both. The card's own
 * background, border, blur and shadow step aside (a card-shaped rectangle
 * behind a tilted Polaroid reads as a mistake), its title strip stays, and
 * the print is sized to stay whole inside what is left of the box, because
 * the wall and the editor both cut a module off at its box.
 */
export default function PrintCard({ style, frame, tilt, caption, boxSize, fallbackBox, children }: PrintCardProps) {
  const [roomRef, measured] = useElementBox();
  const room = measured.width > 0 && measured.height > 0
    ? { w: measured.width, h: measured.height }
    : boxSize ?? fallbackBox;
  const print = fitTiltedPrint(room, tilt, printShadowRoom(room));
  const bare: ModuleStyle = { ...style, padding: 0, backgroundColor: 'transparent', backdropBlur: 0, borderWidth: 0, borderRadius: 0, shadowSize: 0 };
  // The window the picture gets, for asking the library for a copy that size.
  const pictureBox = { w: Math.max(1, Math.round(print.width)), h: Math.max(1, Math.round(print.height)) };
  return (
    <ModuleWrapper style={bare}>
      <div ref={roomRef} className="relative w-full h-full">
        <FramedPicture
          left={Math.round(print.left)}
          top={Math.round(print.top)}
          width={pictureBox.w}
          height={pictureBox.h}
          frame={frame}
          tilt={tilt}
          caption={caption}
          radius={style.borderRadius}
          testId="print-card"
        >
          {children(pictureBox)}
        </FramedPicture>
      </div>
    </ModuleWrapper>
  );
}
