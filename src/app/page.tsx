import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import Hero from '@/components/sections/Hero';
import About from '@/components/sections/About';
import CeoGreeting from '@/components/sections/CeoGreeting';
import EngineerGreeting from '@/components/sections/EngineerGreeting';
import Projects from '@/components/sections/Projects';
import Apps from '@/components/sections/Apps';
import Contact from '@/components/sections/Contact';

export default function Home() {
  return (
    <>
      <Navbar />
      <main>
        <Hero />
        <About />
        <CeoGreeting />
        <EngineerGreeting />
        <Projects />
        <Apps />
        <Contact />
      </main>
      <Footer />
    </>
  );
}
