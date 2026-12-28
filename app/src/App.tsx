import { lookOf } from './ui/looks';
import { useEffect, useRef } from 'react';
import { Logo } from './ui/components/Logo';
import { Aurora } from './ui/components/Aurora';
import { InfoModeProvider, InfoToggle } from './ui/components/InfoMode';
import { Button, Icon, Toast } from './ui/components/kit';
import { useServices } from './ui/state/app';
import { FitCheck } from './ui/screens/FitCheck';
import { FirstContact } from './ui/screens/FirstContact';
import { Discover } from './ui/screens/Discover';
import { HistoryDetail, HistoryList } from './ui/screens/History';
import { Home } from './ui/screens/Home';
import { HeartLab } from './ui/screens/HeartLab';
import { HeartInfo } from './ui/screens/HeartInfo';
import { Progress } from './ui/screens/Progress';
import { Learn } from './ui/screens/Learn';
import { Onboarding } from './ui/screens/Onboarding';
import { Profiles } from './ui/screens/Profiles';
import { Ready } from './ui/screens/Ready';
import { Results } from './ui/screens/Results';
import { ProgramDetail, ProgramList } from './ui/screens/Programs';
import { Session } from './ui/screens/Session';
import { Train } from './ui/screens/Train';
import { Lab } from './ui/screens/Lab';
import { RecordCalibration } from './ui/screens/Record';
import { Settings } from './ui/screens/Settings';
import { Signatures } from './ui/screens/Signatures';
import { SleepHome, SleepResults } from './sleep/ui/Sleep';
import { Sentic } from './ui/screens/Sentic';
import { Depths } from './ui/screens/Depths';
import { useAppearance, useController, useProfile, useProfileInfo, useSettings } from './ui/state/app';
import { TEXT_SIZE, useResolvedMode } from './ui/themes';
import { Signal } from './ui/screens/Signal';
import { BrainAge } from './ui/screens/BrainAge';
import { Coupling } from './ui/screens/Coupling';
import { NightSounds } from './ui/screens/NightSounds';
import { Dashboard } from './ui/screens/Dashboard';
import { BloodFlow } from './ui/screens/BloodFlow';
import { SpaceScanner } from './ui/screens/SpaceScanner';
import { useRoute } from './ui/state/router';

/**
 * Five top-level destinations on every screen size:
 * Home: connect and launch quickly. Train: every way to practise states and Free play.
 * Lab: custom live dashboard, blood flow fNIRS, room & field scanner, and signal diagnostics.
 * Journey: progress and past sessions. You: settings, people and Learn.
 */
type NavItem = { to: string; label: string; icon: string; places: { to: string; label: string }[]; members: string[] };
const NAV: NavItem[] = [
  { to: 'home', label: 'Home', icon: 'home', places: [], members: [] },
  { to: 'train', label: 'Train', icon: 'sessions', places: [], members: ['sessions', 'programs', 'sleep', 'sounds', 'discover', 'sentic', 'signatures', 'ready'] },
  { to: 'lab', label: 'Lab', icon: 'lab', places: [], members: ['dashboard', 'blood', 'space', 'signal', 'first-contact', 'fit', 'record', 'coupling', 'heart', 'depths'] },
  { to: 'progress', label: 'Journey', icon: 'progress', places: [{ to: 'progress', label: 'Progress' }, { to: 'history', label: 'Sessions' }], members: ['results', 'brain-age'] },
  { to: 'settings', label: 'You', icon: 'settings', places: [{ to: 'settings', label: 'Settings' }, { to: 'profiles', label: 'People' }, { to: 'learn', label: 'Learn' }], members: [] },
];
const groupOf = (section: string) => NAV.find((n) => n.to === section || n.places.some((p) => p.to === section) || n.members.includes(section)) ?? null;
/** Where the back link of a screen inside a destination leads. */
const BACK: Record<string, { to: string; label: string }> = {
  sessions: { to: 'train', label: 'Train' }, programs: { to: 'train', label: 'Train' }, sleep: { to: 'train', label: 'Train' }, sounds: { to: 'train', label: 'Train' },
  discover: { to: 'train', label: 'Train' }, sentic: { to: 'train', label: 'Train' }, signatures: { to: 'train', label: 'Train' },
  dashboard: { to: 'lab', label: 'Lab' }, blood: { to: 'lab', label: 'Lab' }, space: { to: 'lab', label: 'Lab' },
  coupling: { to: 'lab', label: 'Lab' }, heart: { to: 'lab', label: 'Lab' }, depths: { to: 'lab', label: 'Lab' },
  'brain-age': { to: 'progress', label: 'Journey' },
  signal: { to: 'lab', label: 'Lab' }, 'first-contact': { to: 'lab', label: 'Lab' }, fit: { to: 'lab', label: 'Lab' }, record: { to: 'lab', label: 'Lab' },
};

const TITLES: Record<string, string> = {
  home: 'Home', programs: 'Programs', progress: 'Progress', heart: 'Heart lab', depths: 'Depths', discover: 'Find your way in', sentic: 'Feelings', signatures: 'Personal anchors', history: 'History', learn: 'Learn', settings: 'Settings',
  sleep: 'Sleep', sessions: 'Train', train: 'Train', lab: 'Lab', dashboard: 'Custom dashboard', blood: 'Prefrontal blood flow', space: "What isn't you", record: 'Record calibration', sounds: 'Night sounds', coupling: 'Heart and brain together', signal: 'Signal',
  'brain-age': 'Brain age', ready: 'Get ready', 'first-contact': 'Tune in', profiles: 'People', fit: 'Fit and signal check', session: 'Session', results: 'Results',
};

export function App() {
  const { path, navigate } = useRoute();
  const settings = useSettings();
  const profile = useProfile();
  const info = useProfileInfo();
  const st = useController();
  const { controller } = useServices();
  const section = path[0] ?? 'home';
  useEffect(() => {
    // A link to one Learn topic opens at that topic (Learn scrolls to it).
    if (path[0] === 'learn' && path[1]) return;
    document.getElementById('main')?.scrollTo?.({ top: 0 });
  }, [path.join('/')]); // eslint-disable-line react-hooks/exhaustive-deps -- the route string is the dependency
  // Reduced motion also applies to the shell (the picture has its own `motion` prop).
  useEffect(() => {
    const q = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const reduced = settings.reducedMotion === 'on' || (settings.reducedMotion === 'system' && !!q?.matches);
      document.documentElement.dataset.motion = reduced ? 'reduced' : 'full';
    };
    apply();
    q?.addEventListener?.('change', apply);
    return () => q?.removeEventListener?.('change', apply);
  }, [settings.reducedMotion]);

  // The person's look goes on the root as attributes; theme.css does the rest. Nothing here touches a measurement.
  const ap = useAppearance();
  const chosenMode = useResolvedMode(ap.mode);
  // Still Water follows the person's light or dark choice; every other look carries its own.
  const mode = ap.look === 'still-water' ? chosenMode : lookOf(ap.look).light ? 'light' : 'dark';
  useEffect(() => {
    const r = document.documentElement;
    r.dataset.look = ap.look;
    r.dataset.theme = ap.look === 'still-water' ? ap.theme : 'still-water';
    r.dataset.mode = mode;
    r.dataset.session = ap.session;
    r.dataset.density = ap.readouts;
    if (ap.highContrast) r.dataset.contrast = 'high';
    else delete r.dataset.contrast;
    if (ap.reduceColour) r.dataset.colour = 'shape';
    else delete r.dataset.colour;
    r.style.fontSize = TEXT_SIZE[ap.textSize] ?? TEXT_SIZE.device;
  }, [ap.look, ap.theme, mode, ap.session, ap.readouts, ap.highContrast, ap.reduceColour, ap.textSize]);

  // One title per screen, and focus on the new screen's heading after a route change.
  const route = path.join('/');
  const first = useRef(true);
  // On a phone the bottom bar scrolls sideways: keep the current section in view.
  useEffect(() => {
    document.querySelector<HTMLElement>('nav.nav a[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [section]);

  useEffect(() => {
    if (!settings.onboarded || !profile) return;
    // A program or a past session names its own page (its heading may arrive a moment after the
    // route changes, so the title follows the heading); the others use their section name.
    const named = (section === 'programs' || section === 'history') && !!path[1];
    const setTitle = () => {
      const heading = document.querySelector<HTMLElement>('main h1')?.textContent?.trim();
      document.title = `${named && heading ? heading : (TITLES[section] ?? 'Home')} · Cohereah`;
    };
    setTitle();
    const main = named ? document.querySelector('main') : null;
    const obs = main ? new MutationObserver(setTitle) : null;
    obs?.observe(main as Element, { childList: true, subtree: true, characterData: true });
    if (first.current) {
      first.current = false;
    } else if (section !== 'session') {
      // the live screen focuses its own title
      const h = document.querySelector<HTMLElement>('main h1');
      h?.setAttribute('tabindex', '-1');
      h?.focus({ preventScroll: true });
    }
    return () => obs?.disconnect();
  }, [route, section, settings.onboarded, profile]); // eslint-disable-line react-hooks/exhaustive-deps -- `path` is derived from `route`

  if (!settings.onboarded || !profile) {
    return <Onboarding onDone={() => navigate('home')} />;
  }

  const live = section === 'session';
  // While the live screen covers the page, nothing behind it can take focus.
  const covered = live && (!!st.session || !!st.replay);
  let screen;
  switch (section) {
    case 'session':
      screen = <Session navigate={navigate} />;
      break;
    case 'train':
    case 'sessions':
      screen = <Train navigate={navigate} />;
      break;
    case 'lab':
      screen = <Lab navigate={navigate} />;
      break;
    case 'dashboard':
      screen = <Dashboard navigate={navigate} />;
      break;
    case 'blood':
      screen = <BloodFlow navigate={navigate} />;
      break;
    case 'space':
      screen = <SpaceScanner />;
      break;
    case 'record':
      screen = <RecordCalibration />;
      break;
    case 'ready':
      screen = <Ready navigate={navigate} />;
      break;
    case 'profiles':
      screen = <Profiles navigate={navigate} />;
      break;
    case 'fit':
      screen = <FitCheck />;
      break;
    case 'first-contact':
      screen = <FirstContact navigate={navigate} />;
      break;
    case 'programs':
      screen = path[1] ? <ProgramDetail id={path[1]} navigate={navigate} /> : <ProgramList navigate={navigate} />;
      break;
    case 'progress':
      screen = <Progress navigate={navigate} />;
      break;
    case 'heart':
      screen = path[1] === 'info' ? <HeartInfo navigate={navigate} /> : <HeartLab navigate={navigate} />;
      break;
    case 'depths':
      screen = <Depths navigate={navigate} />;
      break;
    case 'brain-age':
      screen = <BrainAge />;
      break;
    case 'coupling':
      screen = <Coupling navigate={navigate} />;
      break;
    case 'signal':
      screen = <Signal />;
      break;
    case 'sounds':
      screen = <NightSounds navigate={navigate} />;
      break;
    case 'discover':
      screen = <Discover navigate={navigate} />;
      break;
    case 'signatures':
      screen = <Signatures navigate={navigate} />;
      break;
    case 'sentic':
      screen = <Sentic navigate={navigate} />;
      break;
    case 'history':
      screen = path[1] ? <HistoryDetail id={path[1]} navigate={navigate} /> : <HistoryList navigate={navigate} />;
      break;
    case 'learn':
      screen = <Learn path={path} />;
      break;
    case 'settings':
      screen = <Settings />;
      break;
    case 'results':
      screen = path[1] ? <Results id={path[1]} navigate={navigate} /> : <HistoryList navigate={navigate} />;
      break;
    case 'sleep':
      screen = path[1] ? <SleepResults id={path[1]} navigate={navigate} /> : <SleepHome navigate={navigate} />;
      break;
    default:
      screen = <Home navigate={navigate} />;
  }

  const initial = (info.name || '?').trim().charAt(0).toUpperCase();
  return (
    <InfoModeProvider>
      <Aurora off={live} />
      <div className="app">
        <button type="button" className="skip-link" inert={covered} onClick={() => document.getElementById('main')?.focus()}>Skip to content</button>
        <header className="topbar" inert={covered}>
          <a href="#/home" aria-label="Cohereah, home"><Logo /></a>
          <div className="row" style={{ gap: 8 }}>
            <InfoToggle />
            <a href="#/profiles" className="who" aria-label={`Training as ${info.name}. Change person`} data-info="Who is training. Each person has their own sessions, settings and progress.">
              <span className="avatar" aria-hidden="true">{initial}</span>
            </a>
          </div>
        </header>
        <main className="app-main" id="main" tabIndex={-1}>
          <div className="app-main-inner screen-enter" key={route}>
            {st.session && !live && section !== 'ready' ? (
              <div className="note" role="status">
                <div className="row split">
                  <span>A session is running: {st.session.programName}.</span>
                  <Button size="small" variant="primary" onClick={() => navigate('session')}>Return</Button>
                </div>
              </div>
            ) : null}
            {!live && BACK[section] && !(section === 'programs' && path[1]) && !(section === 'sleep' && path[1]) && !(section === 'heart' && path[1]) ? (
              <a className="back-link" href={`#/${BACK[section].to}`}><span aria-hidden="true">‹</span> {BACK[section].label}</a>
            ) : null}
            {!live && (groupOf(section)?.places.length ?? 0) > 1 && groupOf(section)!.places.some((p) => p.to === section) ? (
              <nav className="place-tabs" aria-label={groupOf(section)!.label}>
                {groupOf(section)!.places.map((p) => (
                  <a key={p.to} href={`#/${p.to}`} aria-current={section === p.to ? 'page' : undefined}>{p.label}</a>
                ))}
              </nav>
            ) : null}
            {screen}
          </div>
        </main>
        <nav className="nav" aria-label="Main" inert={covered}>
          <div className="brand">
            <a href="#/home" aria-label="Cohereah, home"><Logo /></a>
            <InfoToggle />
          </div>
          {NAV.map((n) => (
            <a key={n.to} href={`#/${n.to}`} aria-current={groupOf(section) === n ? 'page' : undefined}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
        {st.notice && section !== 'home' && !live ? (
          <Toast
            onClose={() => controller.dismissNotice()}
            action={st.muse.state === 'streaming' ? null : <Button size="small" onClick={() => void controller.connectMuse({ simulate: true }).catch(() => {})}>Use the simulator</Button>}
          >
            {st.notice}
          </Toast>
        ) : null}
      </div>
    </InfoModeProvider>
  );
}
