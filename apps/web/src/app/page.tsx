import { Hero } from "@/components/landing/Hero";
import { Capabilities, Evidence, ExampleRepos, Faq, HowItWorks, Languages, Privacy } from "@/components/landing/Sections";
import { Footer } from "@/components/site/Footer";
import { SiteNav } from "@/components/site/SiteNav";

export default function Home() {
  return (
    <>
      <SiteNav />
      <main id="main" className="flex-1 overflow-x-clip">
        <Hero />
        <HowItWorks />
        <Capabilities />
        <Evidence />
        <Languages />
        <ExampleRepos />
        <Privacy />
        <Faq />
      </main>
      <Footer />
    </>
  );
}
