import { Container } from '@/components/Container';
import { SectionHeader } from '@/components/SectionHeader';
import { Reveal } from '@/components/Reveal';
import { TourChapters, TourPoster } from '@/components/TourPlayer';

export function TourSection() {
  return (
    <section className="py-24">
      <Container>
        <Reveal
          y={0}
          margin="-80px"
          className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-16"
        >
          <div className="lg:col-span-4">
            <SectionHeader
              title="See it running"
              description="A two-minute tour of the wall and the editor, recorded from the real app. No sound."
              descriptionClassName="mt-4 text-neutral-400"
            />
            <TourChapters />
          </div>
          {/* The poster leads on a phone, where the columns stack. */}
          <div className="order-first lg:order-none lg:col-span-8">
            <TourPoster />
          </div>
        </Reveal>
      </Container>
    </section>
  );
}
