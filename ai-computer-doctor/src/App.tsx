import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Activity, ArrowDown, ArrowRight, AudioLines, Battery, Check, ChevronDown, CircleHelp, Clock3, Cpu, Headphones, LifeBuoy, LoaderCircle, Monitor, Printer, Search, ShieldCheck, Wifi, X } from 'lucide-react';
import { diagnoseOffline } from './knowledge.js';

type Diagnosis = {
  title: string;
  summary: string;
  steps: string[];
  source: 'online' | 'offline';
};

type Topic = {
  title: string;
  icon: typeof Wifi;
  prompt: string;
};

const topics: Topic[] = [
  { title: 'Internet & Wi-Fi', icon: Wifi, prompt: 'My Wi-Fi or internet is not working' },
  { title: 'Slow computer', icon: Cpu, prompt: 'My computer is slow or keeps freezing' },
  { title: 'Sound & audio', icon: AudioLines, prompt: 'There is no sound from my speakers or headphones' },
  { title: 'Battery & power', icon: Battery, prompt: 'My laptop battery drains quickly' },
  { title: 'Printer problems', icon: Printer, prompt: 'My printer will not print' },
  { title: 'Bluetooth', icon: Headphones, prompt: 'My Bluetooth device will not connect' },
];

export default function App() {
  const [problem, setProblem] = useState('');
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [onlineConfigured, setOnlineConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [showGuide, setShowGuide] = useState(false);
  const [showAllTopics, setShowAllTopics] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('Health check failed')))
      .then((data: { onlineConfigured?: boolean }) => setOnlineConfigured(Boolean(data.onlineConfigured)))
      .catch(() => setOnlineConfigured(false));
  }, []);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  async function submitProblem(event?: FormEvent<HTMLFormElement>, prompt = problem) {
    event?.preventDefault();
    const description = prompt.trim();
    if (!description || isLoading) return;
    setProblem(description);
    setDiagnosis(null);
    setErrorMessage('');
    setCheckedSteps([]);
    setIsLoading(true);
    try {
      const response = await fetch('/api/troubleshoot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problem: description }),
      });
      if (!response.ok) throw new Error('The troubleshooting service is unavailable.');
      setDiagnosis(await response.json() as Diagnosis);
    } catch {
      setDiagnosis(diagnoseOffline(description) as Diagnosis);
      setErrorMessage('Using the built-in guide because the online service could not be reached.');
    } finally {
      setIsLoading(false);
      window.setTimeout(() => document.getElementById('diagnosis')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    }
  }

  function startOver() {
    setDiagnosis(null);
    setProblem('');
    setCheckedSteps([]);
    setErrorMessage('');
  }

  const visibleTopics = showAllTopics ? topics : topics.slice(0, 4);

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="AI Computer Doctor home" onClick={startOver}>
          <span className="brand-mark"><Activity size={21} strokeWidth={2.4} /></span>
          <span>computer<span className="brand-accent">doctor</span></span>
        </a>
        <div className="topbar-right">
          <span className="secure-label"><ShieldCheck size={15} /> Private by design</span>
          <span className={`service-status ${onlineConfigured ? 'is-online' : ''}`}>
            <span className="status-dot" />
            {onlineConfigured ? 'AI connected' : 'Offline ready'}
          </span>
          <button className="help-button" onClick={() => setShowGuide(true)} aria-label="About this app"><CircleHelp size={19} /></button>
        </div>
      </header>

      <main>
        {!diagnosis && !isLoading ? (
          <section className="welcome-section">
            <div className="welcome-copy">
              <span className="eyebrow"><span className="eyebrow-line" /> YOUR PERSONAL TECH SUPPORT</span>
              <h1>{greeting}.<br />Let’s get your <span>PC back on track.</span></h1>
              <p className="welcome-subtitle">Tell me what’s going on. I’ll help you work through it, one simple step at a time.</p>
            </div>

            <form className="problem-form" onSubmit={(event) => submitProblem(event)}>
              <label className="sr-only" htmlFor="problem-input">Describe your computer problem</label>
              <Search size={20} className="input-search" aria-hidden="true" />
              <input
                id="problem-input"
                value={problem}
                onChange={(event) => setProblem(event.target.value)}
                placeholder="e.g. My laptop connects to Wi-Fi but has no internet…"
                maxLength={1000}
                autoComplete="off"
              />
              <button type="submit" className="submit-button" disabled={!problem.trim()}>
                <span>Diagnose</span><ArrowRight size={17} />
              </button>
            </form>

            <div className="privacy-note"><ShieldCheck size={15} /> With online AI configured, your question is sent to that provider. Otherwise, it stays on this device.</div>

            <div className="quick-topics">
              <div className="section-heading">
                <div><span className="section-kicker">QUICK START</span><h2>What can I help with?</h2></div>
                <button className="text-button" onClick={() => setShowAllTopics((shown) => !shown)}>
                  {showAllTopics ? 'Show less' : 'All topics'} <ChevronDown size={15} className={showAllTopics ? 'rotate-icon' : ''} />
                </button>
              </div>
              <div className="topic-grid">
                {visibleTopics.map(({ title, icon: Icon, prompt }) => (
                  <button className="topic-card" key={title} onClick={() => submitProblem(undefined, prompt)}>
                    <span className="topic-icon"><Icon size={19} /></span>
                    <span className="topic-title">{title}</span>
                    <ArrowRight size={16} className="topic-arrow" />
                  </button>
                ))}
              </div>
            </div>

            <div className="offline-card">
              <span className="offline-icon"><LifeBuoy size={19} /></span>
              <div><strong>Here even when the internet isn’t.</strong><p>Everyday fixes are built in and work completely offline.</p></div>
              <span className="offline-badge"><span /> ALWAYS AVAILABLE</span>
            </div>
          </section>
        ) : null}

        {isLoading ? (
          <section className="loading-state" aria-live="polite">
            <span className="loading-icon"><LoaderCircle size={28} /></span>
            <span className="section-kicker">LOOKING INTO IT</span>
            <h1>Let’s figure this out.</h1>
            <p>Checking your issue against {onlineConfigured ? 'AI and the offline guide' : 'the built-in troubleshooting guide'}.</p>
            <div className="loading-track"><span /></div>
          </section>
        ) : null}

        {diagnosis ? (
          <section className="diagnosis-section" id="diagnosis">
            <button className="back-button" onClick={startOver}><ArrowDown size={15} /> NEW QUESTION</button>
            <div className="diagnosis-heading">
              <span className="diagnosis-icon"><LifeBuoy size={23} /></span>
              <div>
                <span className="section-kicker">YOUR TROUBLESHOOTING PLAN</span>
                <h1>{diagnosis.title}</h1>
              </div>
            </div>
            <div className="problem-summary"><span>You said</span><p>{problem}</p></div>
            <p className="diagnosis-summary">{diagnosis.summary}</p>
            {errorMessage ? <div className="fallback-note"><Wifi size={16} />{errorMessage}</div> : null}
            <div className="steps-heading"><h2>Let’s try these steps</h2><span><Clock3 size={15} /> A few minutes</span></div>
            <ol className="steps-list">
              {diagnosis.steps.map((step, index) => {
                const checked = checkedSteps.includes(index);
                return (
                  <li className={`step-card ${checked ? 'step-done' : ''}`} key={`${index}-${step}`}>
                    <button className="step-check" aria-label={`${checked ? 'Mark incomplete' : 'Mark complete'}: step ${index + 1}`} onClick={() => setCheckedSteps((current) => checked ? current.filter((item) => item !== index) : [...current, index])}>
                      {checked ? <Check size={17} /> : index + 1}
                    </button>
                    <p>{step}</p>
                    {checked ? <span className="done-label">DONE</span> : null}
                  </li>
                );
              })}
            </ol>
            <div className="source-note"><span className="status-dot" /> {diagnosis.source === 'online' ? 'Personalized with online AI' : 'Answered with the offline knowledge guide'}</div>
            <div className="safety-note"><ShieldCheck size={18} /><p><strong>Need a human?</strong> If you notice smoke, a burning smell, liquid damage, or a swollen battery, power off the device and contact a qualified repair professional.</p></div>
            <button className="another-question" onClick={startOver}>Still need help? Ask another question <ArrowRight size={17} /></button>
          </section>
        ) : null}
      </main>

      <footer className="footer">
        <span><span className="footer-heart">✳</span> A calmer way to solve computer problems.</span>
        <span className="footer-right"><Monitor size={14} /> Works in your browser and on Windows</span>
      </footer>

      {showGuide ? (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowGuide(false); }}>
          <section className="info-modal" role="dialog" aria-modal="true" aria-labelledby="guide-title">
            <button className="modal-close" onClick={() => setShowGuide(false)} aria-label="Close"><X size={19} /></button>
            <span className="modal-icon"><LifeBuoy size={23} /></span>
            <span className="section-kicker">ABOUT YOUR COMPUTER DOCTOR</span>
            <h2 id="guide-title">Helpful, with or without internet.</h2>
            <p>The built-in troubleshooting guide is always available on this device. When an administrator configures an OpenAI-compatible provider, your question can also be sent to that provider for a more tailored answer.</p>
            <div className="modal-detail"><span className="status-dot" />{onlineConfigured ? 'Online AI is configured for this service.' : 'Offline guide is ready. Online AI has not been configured.'}</div>
            <div className="modal-caution"><ShieldCheck size={17} /><span>Never share passwords, payment details, or private documents in a troubleshooting question.</span></div>
            <button className="modal-done" onClick={() => setShowGuide(false)}>Got it</button>
          </section>
        </div>
      ) : null}
    </div>
  );
}
