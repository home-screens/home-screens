import type { Metadata } from 'next';
import { MODULE_COUNT } from '@/lib/stats';
import { Header } from '@/components/Header';
import { Hero } from '@/components/Hero';
import { FeaturesBento } from '@/components/FeaturesBento';
import { ModuleShowcase } from '@/components/ModuleShowcase';
import { FeaturedPlugin } from '@/components/FeaturedPlugin';
import { FitnessPlugins } from '@/components/FitnessPlugins';
import { EditorExperience } from '@/components/EditorExperience';
import { TourSection } from '@/components/TourSection';
import { TourDialog } from '@/components/TourPlayer';
import { JsonLd } from '@/components/JsonLd';
import { TOUR } from '@/lib/tour';
import { RemoteShowcase } from '@/components/RemoteShowcase';
import { TemplatesGallery } from '@/components/TemplatesGallery';
import { getGalleryTemplates } from '@/lib/templates';
import { getLatestStableVersion } from '@/lib/changelog';
import { HowItWorks } from '@/components/HowItWorks';
import { OpenSourceCTA } from '@/components/OpenSourceCTA';
import { Footer } from '@/components/Footer';

export const metadata: Metadata = {
  openGraph: {
    title: 'Home Screens · Smart Display for Your Home',
    description: `An open-source smart display system for Raspberry Pi. ${MODULE_COUNT} built-in modules, drag-and-drop editor, plugin system. Free forever.`,
    url: 'https://homescreens.dev',
  },
  twitter: {
    title: 'Home Screens · Smart Display for Your Home',
    description: `An open-source smart display for Raspberry Pi. ${MODULE_COUNT} modules, drag-and-drop editor, plugin system. Free, self-hosted alternative to MagicMirror and Dakboard.`,
  },
  alternates: {
    canonical: 'https://homescreens.dev',
  },
};

export default function Home() {
  const version = getLatestStableVersion();
  return (
    <>
      <Header />
      <main>
        <Hero version={version} />
        <FeaturesBento />
        <ModuleShowcase />
        <FeaturedPlugin />
        <FitnessPlugins />
        <TourSection />
        <EditorExperience />
        <RemoteShowcase />
        <TemplatesGallery templates={getGalleryTemplates()} />
        <HowItWorks />
        <OpenSourceCTA version={version} />
      </main>
      <TourDialog />
      <JsonLd
        schema={{
          '@context': 'https://schema.org',
          '@type': 'VideoObject',
          name: 'Home Screens tour',
          description: 'A two-minute tour of Home Screens: full-screen weather, the calendar, chores, news and the editor.',
          thumbnailUrl: `https://homescreens.dev${TOUR.poster}`,
          contentUrl: `https://homescreens.dev${TOUR.src}`,
          uploadDate: '2026-12-15T12:00:00-06:00',
          duration: TOUR.duration,
        }}
      />
      <Footer />
    </>
  );
}
