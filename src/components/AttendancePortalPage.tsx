import { useEffect } from 'react';
import { ArrowLeft, ArrowRight, GraduationCap, ShieldCheck, Stethoscope } from 'lucide-react';

const loginOptions = [
  {
    title: 'Student',
    description: 'Continue with your institute account to access student services.',
    href: '/login',
    icon: <GraduationCap size={23} aria-hidden="true" />,
    tone: 'border-[#c8d9cd] bg-[#eff5ee] text-[#1d554a]',
  },
  {
    title: 'Teacher',
    description: 'Continue with your institute account to access staff services.',
    href: '/login',
    icon: <Stethoscope size={23} aria-hidden="true" />,
    tone: 'border-[#ead7c8] bg-[#fbf1e9] text-[#8b4d39]',
  },
  {
    title: 'Admin',
    description: 'Sign in to continue to the protected administration workspace.',
    href: '/login?next=%2Fadmin',
    icon: <ShieldCheck size={23} aria-hidden="true" />,
    tone: 'border-[#d7d9c5] bg-[#f3f3e9] text-[#56623d]',
  },
];

export default function AttendancePortalPage() {
  useEffect(() => {
    document.title = 'Attendance Portal | Sri Sri Institute of Nursing';
  }, []);

  return (
    <main className="flex min-h-screen flex-col bg-[#f7f8f4] text-[#193b37]">
      <header className="border-b border-[#dfe6dc] bg-[#fbfcf9]">
        <div className="mx-auto flex min-h-[76px] max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <a href="/" className="flex items-center gap-3" aria-label="Return to institute homepage">
            <span className="grid size-11 place-items-center rounded-full bg-[#1d554a] text-[#f7d69e]"><Stethoscope size={22} aria-hidden="true" /></span>
            <span className="leading-tight"><span className="block text-sm font-bold sm:text-base">Sri Sri Institute of Nursing</span><span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#617770] sm:text-[11px]">Attendance portal</span></span>
          </a>
          <div className="flex items-center gap-2">
            <a href="/login" className="inline-flex min-h-10 items-center justify-center rounded-md bg-[#1d554a] px-4 text-sm font-semibold text-white transition hover:bg-[#153f37]">Sign in</a>
            <a href="/" className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-semibold text-[#31584e] hover:bg-[#edf2ec]"><ArrowLeft size={17} aria-hidden="true" />Institute home</a>
          </div>
        </div>
      </header>
      <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 py-12 sm:px-8 sm:py-16">
        <div className="mx-auto w-full max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#a2553f]">Secure sign in</p>
          <h1 className="mt-3 font-serif text-3xl leading-tight text-[#173e38] sm:text-4xl">Attendance Portal</h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-[#5b716b]">Choose your account type to continue to the shared sign-in page. Access to protected pages is verified against your signed-in account.</p>
          <div className="mt-9 grid gap-4 md:grid-cols-3">
            {loginOptions.map((option) => <a key={option.title} href={option.href} className="group flex min-h-52 flex-col border bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-md sm:p-6" style={{ borderRadius: '6px' }}>
              <span className={`grid size-12 place-items-center rounded-md ${option.tone}`}>{option.icon}</span>
              <span className="mt-5 flex items-center justify-between gap-3 text-lg font-bold text-[#173e38]">{option.title}<ArrowRight size={18} className="text-[#a2553f] transition group-hover:translate-x-1" aria-hidden="true" /></span>
              <span className="mt-2 text-sm leading-6 text-[#647770]">{option.description}</span>
            </a>)}
          </div>
          <p className="mt-7 border-l-2 border-[#c87055] bg-[#fffaf5] px-4 py-3 text-xs leading-6 text-[#647770]">Student and teacher choices use the shared sign-in page. Role-specific workspaces are available only when configured for the account. Administrator access remains protected by account verification.</p>
          <p className="mt-5 text-center text-sm text-[#647770]">Need an account? <a href="/signup" className="font-semibold text-[#1d554a] underline decoration-[#a9b9ac] underline-offset-4">Create one</a></p>
        </div>
      </section>
      <footer className="border-t border-[#dfe6dc] bg-[#fbfcf9] px-5 py-5 text-center text-xs text-[#70817b]">Sri Sri Institute of Nursing Sciences &amp; Research Center</footer>
    </main>
  );
}
