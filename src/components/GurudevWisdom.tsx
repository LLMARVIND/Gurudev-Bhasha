import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ArrowRight, Headphones, Sparkles } from 'lucide-react';
import type { GurudevKnowledgePoint } from '../utils/gurudevWisdom';
import { getNextWisdomPoint } from '../utils/gurudevWisdom';
import { cancelWisdomAudio, speakWisdom, type WisdomLanguage } from '../utils/gurudevAudio';

interface GurudevWisdomProps {
  session: Session;
  destination: string;
}

export default function GurudevWisdom({ session, destination }: GurudevWisdomProps) {
  const [wisdom, setWisdom] = useState<GurudevKnowledgePoint | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const initializedUserId = useRef<string | null>(null);

  useEffect(() => {
    if (initializedUserId.current !== session.user.id) {
      initializedUserId.current = session.user.id;
      try {
        setWisdom(getNextWisdomPoint(session.user.id));
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unable to load today’s wisdom.');
      }
    }

    return cancelWisdomAudio;
  }, [session.user.id]);

  const showNextWisdom = () => {
    setErrorMessage('');
    try {
      setWisdom(getNextWisdomPoint(session.user.id));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to load the next wisdom point.');
    }
  };

  const playAudio = (text: string, language: WisdomLanguage) => {
    setErrorMessage('');
    try {
      speakWisdom(text, language);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to play audio.');
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f7f3] px-4 py-10 font-sans text-[#263238] sm:px-6">
      <section aria-labelledby="gurudev-wisdom-heading" className="w-full max-w-3xl overflow-hidden rounded-3xl border border-[#e8e1d1] bg-white shadow-[0_24px_80px_rgba(36,59,67,0.14)]">
        <div className="bg-[#243b43] px-6 py-8 text-white sm:px-10 sm:py-10">
          <div className="flex items-center gap-3 text-[#f0d391]">
            <span className="grid h-11 w-11 place-items-center rounded-full border border-[#f0d391]/40 bg-white/5"><Sparkles size={21} aria-hidden="true" /></span>
            <p className="text-xs font-semibold uppercase tracking-[0.2em]">A moment for yourself</p>
          </div>
          <h1 id="gurudev-wisdom-heading" className="mt-5 font-serif text-3xl leading-tight sm:text-4xl">Today&apos;s Wisdom from Gurudev</h1>
          <p className="mt-2 text-sm text-white/75">Sri Sri Ravi Shankar</p>
        </div>

        <div className="space-y-6 p-6 sm:p-10">
          {wisdom ? (
            <>
              <article className="space-y-5">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#9b742c]">हिंदी में</h2>
                  <p lang="hi" className="mt-2 text-lg leading-8 text-[#263238] sm:text-xl">{wisdom.hindi}</p>
                  <button type="button" onClick={() => playAudio(wisdom.hindi, 'hi-IN')} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#e8e1d1] px-4 py-2 text-sm font-semibold text-[#78591d] transition hover:border-[#bd8d36] hover:bg-[#fcfbf7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bd8d36]">
                    <Headphones size={16} aria-hidden="true" /> Hindi Audio
                  </button>
                </div>

                <div className="border-t border-[#eee9df] pt-5">
                  <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-[#9b742c]">In English</h2>
                  <p className="mt-2 text-base leading-7 text-[#485a61] sm:text-lg">{wisdom.english}</p>
                  <button type="button" onClick={() => playAudio(wisdom.english, 'en-US')} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#e8e1d1] px-4 py-2 text-sm font-semibold text-[#78591d] transition hover:border-[#bd8d36] hover:bg-[#fcfbf7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bd8d36]">
                    <Headphones size={16} aria-hidden="true" /> English Audio
                  </button>
                </div>
              </article>
              <p className="text-xs leading-5 text-[#768187]">
                Paraphrased reflections inspired by Gurudev&apos;s teachings; these are not direct quotations.{' '}
                <a href={wisdom.source} target="_blank" rel="noreferrer" className="font-semibold text-[#78591d] underline underline-offset-2">Source: Art of Living</a>
              </p>
            </>
          ) : (
            <p className="text-sm leading-6 text-[#68787c]">Wisdom could not be loaded from this browser&apos;s local storage.</p>
          )}

          {errorMessage && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{errorMessage}</p>}

          <div className="flex flex-col gap-3 border-t border-[#eee9df] pt-5 sm:flex-row">
            <button type="button" onClick={showNextWisdom} disabled={!wisdom} className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-[#d8d0bd] px-5 py-3 text-sm font-semibold text-[#485a61] transition hover:border-[#bd8d36] hover:bg-[#fcfbf7] disabled:cursor-not-allowed disabled:opacity-50">
              Next Wisdom
            </button>
            <a href={destination} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[#bd8d36] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#a77825] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#78591d]">
              Continue to workspace <ArrowRight size={16} aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
