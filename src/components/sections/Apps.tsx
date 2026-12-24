import Image from 'next/image';
import { ArrowUpRight } from 'lucide-react';
import SectionWrapper from '@/components/ui/SectionWrapper';
import Reveal from '@/components/ui/Reveal';
import { apps, type AppItem } from '@/lib/apps';

function AppCard({ app }: { app: AppItem }) {
  return (
    <div className="bg-white rounded-2xl border border-blue-100 overflow-hidden flex flex-col transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_4px_24px_rgba(30,58,138,0.1)] hover:border-blue-200">
      <div className="relative aspect-[4/3] bg-[#faf7f2]">
        <Image
          src={app.image}
          alt={`${app.name}の画面`}
          fill
          sizes="(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw"
          className="object-contain"
        />
      </div>
      <div className="p-6 flex flex-col flex-1">
        <div className="flex items-start justify-between gap-3 mb-3">
          <h3 className="text-base font-bold text-[#0F172A]">{app.name}</h3>
          <span className="shrink-0 text-xs font-semibold px-3 py-1 rounded-full border bg-blue-50 text-blue-700 border-blue-200">
            {app.status}
          </span>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed mb-2">{app.tagline}</p>
        <p className="text-xs text-slate-500 leading-relaxed mb-5">{app.forWho}</p>
        <a
          href={app.url}
          className="mt-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm font-semibold bg-[#1E3A8A] hover:bg-[#1E40AF] text-white rounded-lg transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          開いてみる
          <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

export default function Apps() {
  return (
    <SectionWrapper id="apps" className="py-24 md:py-32 bg-slate-50">
      <div className="mx-auto max-w-7xl px-6">
        <Reveal className="text-center mb-6">
          <span className="text-xs font-semibold tracking-[0.25em] uppercase text-blue-600 mb-3 block">
            Apps
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold text-[#0F172A] mb-5">
            作ったアプリ
          </h2>
          <div className="mx-auto w-16 h-0.5 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full" />
        </Reveal>

        <Reveal as="p" className="text-center text-slate-600 mb-16 max-w-xl mx-auto">
          小さく作って、誰でもすぐ開けるアプリです。登録やログインはいりません。
        </Reveal>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5 max-w-5xl mx-auto">
          {apps.map((app, i) => (
            <Reveal key={app.slug} delay={i * 0.08}>
              <AppCard app={app} />
            </Reveal>
          ))}
        </div>
      </div>
    </SectionWrapper>
  );
}
