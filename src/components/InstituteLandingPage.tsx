import { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, BookOpen, Check, HeartPulse, Menu, Microscope, Stethoscope, X } from 'lucide-react';

const campusImage = 'https://srisriinstituteofnursing.org/wp-content/uploads/2024/03/1710478692102.jpeg';
const nursingImage = 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1800&q=85';

const programs = [
  {
    title: 'B.Sc. Nursing',
    detail: 'A four-year undergraduate program combining nursing foundations, clinical learning, and professional development.',
    icon: <BookOpen size={22} aria-hidden="true" />,
  },
];

const learningAreas = ['Nursing foundation', 'Medical-surgical nursing', 'Child health nursing', 'Mental health nursing', 'Community health nursing', 'Obstetrics & gynaecology'];

export default function InstituteLandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    document.title = 'Sri Sri Institute of Nursing Sciences & Research Center';
  }, []);

  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#193b37] selection:bg-[#f4b49c] selection:text-[#193b37]">
      <header className="relative z-20 border-b border-[#dfe6dc] bg-[#fbfcf9]">
        <div className="mx-auto flex min-h-[76px] max-w-7xl items-center justify-between gap-5 px-5 sm:px-8">
          <a href="/" className="flex min-w-0 items-center gap-3" aria-label="Sri Sri Institute of Nursing home">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[#1d554a] text-[#f7d69e]"><HeartPulse size={23} aria-hidden="true" /></span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-bold tracking-wide sm:text-base">Sri Sri Institute of Nursing</span>
              <span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#617770] sm:text-[11px]">Sciences &amp; Research Center</span>
            </span>
          </a>
          <nav aria-label="Main navigation" className={`${menuOpen ? 'absolute inset-x-0 top-full flex flex-col border-b border-[#dfe6dc] bg-[#fbfcf9] px-5 py-4 shadow-lg' : 'hidden'} gap-1 md:static md:flex md:flex-row md:items-center md:gap-7 md:border-0 md:bg-transparent md:p-0 md:shadow-none`}>
            <a onClick={() => setMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-medium text-[#4b625d] hover:text-[#1d554a]" href="#about">About</a>
            <a onClick={() => setMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-medium text-[#4b625d] hover:text-[#1d554a]" href="#programs">Programs</a>
            <a onClick={() => setMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-medium text-[#4b625d] hover:text-[#1d554a]" href="#campus">Campus</a>
            <a onClick={() => setMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-medium text-[#4b625d] hover:text-[#1d554a]" href="#contact">Contact</a>
            <a onClick={() => setMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-semibold text-[#9a7941] hover:text-[#183d32]" href="/wisdom-studio">Wisdom Studio</a>
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <a href="/attendance-portal" className="hidden min-h-11 items-center gap-2 rounded-md bg-[#1d554a] px-4 text-sm font-semibold text-white transition hover:bg-[#153f37] sm:inline-flex"><Stethoscope size={17} aria-hidden="true" />Attendance Portal Login</a>
            <button type="button" aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)} className="grid size-11 place-items-center rounded-md border border-[#dfe6dc] text-[#1d554a] sm:size-10 md:hidden">{menuOpen ? <X size={20} /> : <Menu size={20} />}</button>
          </div>
        </div>
        <div className="border-t border-[#e9ede6] px-5 py-2 sm:hidden">
          <a href="/attendance-portal" className="flex min-h-10 items-center justify-center gap-2 rounded-md bg-[#1d554a] px-4 text-sm font-semibold text-white"><Stethoscope size={16} aria-hidden="true" />Attendance Portal Login</a>
        </div>
      </header>

      <section className="relative overflow-hidden bg-[#e9f0e9]">
        <div className="mx-auto grid max-w-7xl items-center gap-9 px-5 py-12 sm:px-8 sm:py-16 lg:min-h-[610px] lg:grid-cols-[0.92fr_1.08fr] lg:gap-14 lg:py-20">
          <div className="relative z-10 max-w-2xl">
            <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[#a2553f]"><span className="h-px w-7 bg-[#a2553f]" />Sri Sri Institute of Nursing Sciences &amp; Research Center</p>
            <h1 className="mt-6 max-w-xl font-serif text-4xl leading-[1.1] text-[#173e38] sm:text-5xl lg:text-[3.7rem]">Care begins with knowledge. It grows with compassion.</h1>
            <p className="mt-6 max-w-lg text-base leading-7 text-[#506a63] sm:text-lg sm:leading-8">Preparing skilled, compassionate nursing professionals through learning, clinical practice, and a spirit of service.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href="#programs" className="inline-flex min-h-12 items-center gap-2 rounded-md bg-[#1d554a] px-5 text-sm font-semibold text-white transition hover:bg-[#153f37]">Explore the program <ArrowRight size={17} aria-hidden="true" /></a>
              <a href="#about" className="inline-flex min-h-12 items-center gap-2 rounded-md border border-[#b8c9bd] bg-white/60 px-5 text-sm font-semibold text-[#31584e] transition hover:bg-white">Discover SSION <ArrowDown size={16} aria-hidden="true" /></a>
            </div>
            <div className="mt-9 flex items-center gap-3 text-sm text-[#506a63]"><span className="grid size-9 place-items-center rounded-full bg-[#f8d8bc] text-[#8b4d39]"><Check size={18} aria-hidden="true" /></span>Hands-on clinical learning and professional development</div>
          </div>
          <div className="relative min-h-[300px] overflow-hidden rounded-md sm:min-h-[420px] lg:min-h-[475px]">
            <img src={nursingImage} alt="Nursing professional in a clinical setting" className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#143c35]/60 via-transparent to-transparent" />
            <div className="absolute bottom-5 left-5 max-w-xs border-l-2 border-[#f2c58b] pl-4 text-white sm:bottom-8 sm:left-8">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#f7d69e]">Learning with purpose</p>
              <p className="mt-2 font-serif text-2xl leading-tight sm:text-3xl">Knowledge in service of care.</p>
            </div>
          </div>
        </div>
        <div aria-hidden="true" className="absolute -bottom-14 -left-14 hidden size-40 rounded-full border border-[#cbd8ca] lg:block" />
      </section>

      <section id="about" className="scroll-mt-10 bg-[#fbfcf9] px-5 py-16 sm:px-8 sm:py-20">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.45fr_0.55fr] lg:gap-20">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#a2553f]">About the institute</p>
            <h2 className="mt-4 max-w-md font-serif text-3xl leading-tight text-[#173e38] sm:text-4xl">Education shaped by skill and service.</h2>
          </div>
          <div className="max-w-3xl">
            <p className="text-base leading-8 text-[#506a63]">Sri Sri Institute of Nursing Sciences &amp; Research Center aims to develop nursing graduates with strong clinical abilities, professional integrity, and compassion. Its approach brings together nursing education, practical experience, and the growth of the whole person.</p>
            <p className="mt-5 text-base leading-8 text-[#506a63]">The institute is located at the SSRVM Educational Campus on Kanakapura Road in Udayapura, Bengaluru.</p>
            <div className="mt-8 flex flex-wrap gap-x-8 gap-y-3 border-t border-[#e2e8df] pt-5 text-sm font-semibold text-[#31584e]">
              <span className="inline-flex items-center gap-2"><Check size={16} className="text-[#a2553f]" aria-hidden="true" />Clinical practice</span>
              <span className="inline-flex items-center gap-2"><Check size={16} className="text-[#a2553f]" aria-hidden="true" />Nursing research</span>
              <span className="inline-flex items-center gap-2"><Check size={16} className="text-[#a2553f]" aria-hidden="true" />Compassionate care</span>
            </div>
          </div>
        </div>
      </section>

      <section id="programs" className="scroll-mt-10 border-y border-[#e3e8df] bg-[#f1f4ed] px-5 py-16 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#a2553f]">Programs</p><h2 className="mt-3 font-serif text-3xl text-[#173e38] sm:text-4xl">A foundation for a life in care.</h2></div>
            <a href="https://srisriinstituteofnursing.org/b-sc-nursing/" target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-[#31584e] underline decoration-[#a9b9ac] underline-offset-4 hover:text-[#a2553f]">Official program details <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
          <div className="mt-9 grid gap-8 lg:grid-cols-[0.8fr_1.2fr]">
            {programs.map((program) => <article key={program.title} className="border-l-4 border-[#c87055] bg-white p-6 sm:p-8">
              <span className="grid size-11 place-items-center rounded-md bg-[#e6efe6] text-[#1d554a]">{program.icon}</span>
              <h3 className="mt-5 text-xl font-bold text-[#173e38]">{program.title}</h3>
              <p className="mt-3 max-w-lg text-sm leading-7 text-[#5a706a]">{program.detail}</p>
              <p className="mt-5 text-xs font-bold uppercase tracking-[0.13em] text-[#a2553f]">4-year undergraduate course</p>
            </article>)}
            <div className="py-2 lg:pl-5">
              <h3 className="text-xs font-bold uppercase tracking-[0.17em] text-[#617770]">Selected learning areas</h3>
              <ul className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                {learningAreas.map((area) => <li key={area} className="flex items-start gap-3 border-b border-[#dce4da] pb-3 text-sm font-medium text-[#31584e]"><span className="mt-0.5 text-[#a2553f]"><Check size={16} aria-hidden="true" /></span>{area}</li>)}
              </ul>
              <p className="mt-5 text-xs leading-5 text-[#75847f]">Program information is summarized from the institute website. Confirm current admission requirements directly with the institute.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="campus" className="scroll-mt-10 bg-[#fbfcf9] px-5 py-16 sm:px-8 sm:py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-9 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div className="relative min-h-[280px] overflow-hidden rounded-md sm:min-h-[390px]">
            <img src={campusImage} alt="Campus building at Sri Sri Institute of Nursing" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#a2553f]">Campus &amp; student life</p>
            <h2 className="mt-4 max-w-lg font-serif text-3xl leading-tight text-[#173e38] sm:text-4xl">Learn by doing. Grow as a person.</h2>
            <p className="mt-5 text-sm leading-7 text-[#506a63]">The institute describes a learning environment with nursing labs, practical learning, and clinical postings. Its campus approach also emphasizes personal growth alongside professional preparation.</p>
            <div className="mt-7 grid gap-5 sm:grid-cols-2">
              <div className="border-t-2 border-[#1d554a] pt-4"><Microscope size={21} className="text-[#a2553f]" aria-hidden="true" /><h3 className="mt-3 font-semibold text-[#173e38]">Practice &amp; clinical learning</h3><p className="mt-2 text-sm leading-6 text-[#647770]">Practical skill development through labs and clinical postings.</p></div>
              <div className="border-t-2 border-[#c87055] pt-4"><HeartPulse size={21} className="text-[#a2553f]" aria-hidden="true" /><h3 className="mt-3 font-semibold text-[#173e38]">Whole-person growth</h3><p className="mt-2 text-sm leading-6 text-[#647770]">A student experience grounded in care, values, and service.</p></div>
            </div>
            <a href="https://srisriinstituteofnursing.org/campus/" target="_blank" rel="noreferrer" className="mt-7 inline-flex items-center gap-2 text-sm font-semibold text-[#31584e] underline decoration-[#a9b9ac] underline-offset-4">Explore the campus <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
        </div>
      </section>

      <section id="contact" className="scroll-mt-10 bg-[#1d554a] px-5 py-14 text-white sm:px-8 sm:py-16">
        <div className="mx-auto grid max-w-7xl gap-8 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#f4c6a4]">Contact &amp; enquiries</p>
            <h2 className="mt-3 max-w-2xl font-serif text-3xl leading-tight sm:text-4xl">Take the next step toward nursing.</h2>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-white/75">Sri Sri Institute of Nursing Sciences &amp; Research Center<br />SSRVM Educational Campus, 21 km, Kanakapura Road, Udayapura, Bengaluru 560082, Karnataka, India.</p>
          </div>
          <div className="flex flex-col items-start gap-3 md:items-end">
            <a href="https://srisriinstituteofnursing.org/contact/" target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-md bg-[#f5d29f] px-5 text-sm font-bold text-[#193b37] transition hover:bg-white">Visit official enquiry page <ArrowRight size={17} aria-hidden="true" /></a>
            <p className="text-xs text-white/65">Phone and email: refer to the official institute contact page.</p>
          </div>
        </div>
      </section>

      <footer className="bg-[#153f37] px-5 py-6 text-white/70 sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-4 text-xs sm:flex-row sm:items-center">
          <p>Sri Sri Institute of Nursing Sciences &amp; Research Center</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2"><a className="hover:text-white" href="https://srisriinstituteofnursing.org/" target="_blank" rel="noreferrer">Official website</a><a className="hover:text-white" href="/attendance-portal">Attendance Portal Login</a></div>
        </div>
      </footer>
    </main>
  );
}
