import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Label, Lang } from './data/game';
import { LangContext, makeT, useI18n } from './i18n';
import { DndProvider, useDnd } from './dnd';
import type { TownFile } from './engine/types';
import { emptyPlan, encodeFile, usePlan, type Action } from './state';
import { SEASON_MAX_DAYS, planForDay } from './engine/rules';
import { demoPlan } from './demo';
import { WatchView } from './components/WatchView';
import { BankEditor } from './components/Bank';
import { Breakdown } from './components/Breakdown';
import { CitizenEditor } from './components/CitizenEditor';
import { TownView } from './components/TownView';
import { SeasonView } from './components/SeasonView';

type Tab = 'watch' | 'season' | 'town';

function initialLang(): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'fr' || q === 'en') return q;
  const s = localStorage.getItem('galawatch.lang');
  return s === 'en' ? 'en' : 'fr';
}

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  useEffect(() => {
    localStorage.setItem('galawatch.lang', lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const i18n = useMemo(() => ({ lang, t: makeT(lang), L: (l: Label) => l[lang] }), [lang]);
  const [plan, dispatch, file] = usePlan(demoPlan);
  // day shown on the watch tab: tonight, or a later day of the season plan
  const [watchDay, setWatchDay] = useState<number | null>(null);
  const today = plan.town.day;
  const day = watchDay !== null && watchDay > today ? Math.min(watchDay, today + SEASON_MAX_DAYS - 1) : today;
  const view = useMemo(() => planForDay(plan, day), [plan, day]);
  const viewDispatch = useCallback((a: Action) => dispatch(day > today && a.type !== 'onDay' ? { type: 'onDay', day, action: a } : a), [dispatch, day, today]);
  return (
    <LangContext.Provider value={i18n}>
      <DndProvider dispatch={viewDispatch}>
        <Shell plan={plan} file={file} dispatch={dispatch} view={view} viewDispatch={viewDispatch} day={day} setDay={setWatchDay} lang={lang} setLang={setLang} />
      </DndProvider>
    </LangContext.Provider>
  );
}

function Shell({ plan, file, dispatch, view, viewDispatch, day, setDay, lang, setLang }: {
  plan: ReturnType<typeof usePlan>[0]; dispatch: ReturnType<typeof usePlan>[1];
  /** the town and all its plans de veille */
  file: TownFile;
  /** the plan as seen on the day shown on the watch tab, and the dispatch that writes to that day */
  view: ReturnType<typeof usePlan>[0]; viewDispatch: (a: Action) => void;
  day: number; setDay: (d: number | null) => void; lang: Lang; setLang: (l: Lang) => void;
}) {
  const { t } = useI18n();
  const { picked, end } = useDnd();
  const [tab, setTab] = useState<Tab>('season');
  const [details, setDetails] = useState<string | null>(null);
  const [editCitizen, setEditCitizen] = useState<string | null | undefined>(undefined);
  const [bankEdit, setBankEdit] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    document.title = `${t('appTitle')} — ${plan.town.name || t('appSub')}`;
  }, [plan.town.name, t]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  const share = useCallback(async () => {
    const url = `${location.origin}${location.pathname}#p=${await encodeFile(file)}`;
    try {
      await navigator.clipboard.writeText(url);
      setToast(t('shareCopied'));
    } catch {
      history.replaceState(null, '', url);
      setToast(t('shareFailed'));
    }
  }, [file, t]);

  const future = day > plan.town.day;
  // the watch plan comes first: it is the home page
  const tabs: [Tab, string][] = [['season', t('tabSeason')], ['watch', future ? t('tabWatchDay', { n: day }) : t('tabWatch')], ['town', t('tabTown')]];
  const openDay = (d: number) => { setDay(d > plan.town.day ? d : null); setTab('watch'); window.scrollTo({ top: 0 }); };
  return (
    <div className="gw-page" onClick={() => picked && end()}>
      <div className={`gw-wrap ${lang === 'en' ? 'en' : ''}`}>
        <header className="gw-header">
          <div className="gw-title">
            <div className="big">{t('appTitle')}</div>
            <div className="sub">{t('appSub')}</div>
            {plan.town.name && <div className="town">{plan.town.name} · {t('day')} {plan.town.day}</div>}
          </div>
        </header>
        <nav className="gw-bar" aria-label="Sections">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" className="gw-tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>
          ))}
          <span className="spacer" />
          {tab === 'watch' && (
            <button type="button" className="gw-btn" title={t('autoFillTitle')} onClick={() => viewDispatch({ type: 'autoFill' })}>{t('autoFill')}</button>
          )}
          <button type="button" className="gw-btn" onClick={share}>{t('share')}</button>
          <span className="lang" role="group" aria-label={t('langSwitch')}>
            <button type="button" aria-pressed={lang === 'fr'} onClick={() => setLang('fr')}>FR</button>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
          </span>
        </nav>
        <main className="gw-content">
          {tab === 'watch' && (
            <WatchView plan={view} planName={file.plans.length > 1 ? file.plans[file.active].name : undefined} dispatch={viewDispatch} today={plan.town.day} onDay={openDay} onDetails={setDetails} onEditCitizen={setEditCitizen} onEditBank={() => setBankEdit(true)} />
          )}
          {tab === 'season' && <SeasonView plan={plan} file={file} dispatch={dispatch} onOpenDay={openDay} />}
          {tab === 'town' && (
            <TownView
              plan={plan}
              dispatch={dispatch}
              onReset={() => { if (confirm(t('resetConfirm'))) dispatch({ type: 'load', plan: emptyPlan() }); }}
              onDemo={() => { if (confirm(t('resetConfirm'))) dispatch({ type: 'load', plan: demoPlan() }); }}
            />
          )}
        </main>
        <div className="gw-foot" />
      </div>
      {details && <Breakdown plan={view} citizenId={details} onClose={() => setDetails(null)} />}
      {editCitizen !== undefined && <CitizenEditor key={editCitizen ?? 'new'} plan={plan} citizenId={editCitizen} dispatch={dispatch} onClose={() => setEditCitizen(undefined)} />}
      {bankEdit && <BankEditor plan={plan} dispatch={dispatch} onClose={() => setBankEdit(false)} />}
      {picked && <div className="pickbar" role="status">{t('picked')} · Échap / Esc</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
