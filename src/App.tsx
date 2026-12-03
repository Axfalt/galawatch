import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Label, Lang } from './data/game';
import { LangContext, makeT, useI18n } from './i18n';
import { DndProvider, useDnd } from './dnd';
import { emptyPlan, encodePlan, usePlan } from './state';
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
  const [plan, dispatch] = usePlan(demoPlan);
  return (
    <LangContext.Provider value={i18n}>
      <DndProvider dispatch={dispatch}>
        <Shell plan={plan} dispatch={dispatch} lang={lang} setLang={setLang} />
      </DndProvider>
    </LangContext.Provider>
  );
}

function Shell({ plan, dispatch, lang, setLang }: {
  plan: ReturnType<typeof usePlan>[0]; dispatch: ReturnType<typeof usePlan>[1]; lang: Lang; setLang: (l: Lang) => void;
}) {
  const { t } = useI18n();
  const { picked, end } = useDnd();
  const [tab, setTab] = useState<Tab>('watch');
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
    const url = `${location.origin}${location.pathname}#p=${await encodePlan(plan)}`;
    try {
      await navigator.clipboard.writeText(url);
      setToast(t('shareCopied'));
    } catch {
      history.replaceState(null, '', url);
      setToast(t('shareFailed'));
    }
  }, [plan, t]);

  const tabs: [Tab, string][] = [['watch', t('tabWatch')], ['season', t('tabSeason')], ['town', t('tabTown')]];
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
            <button type="button" className="gw-btn" title={t('autoFillTitle')} onClick={() => dispatch({ type: 'autoFill' })}>{t('autoFill')}</button>
          )}
          <button type="button" className="gw-btn" onClick={share}>{t('share')}</button>
          <span className="lang" role="group" aria-label={t('langSwitch')}>
            <button type="button" aria-pressed={lang === 'fr'} onClick={() => setLang('fr')}>FR</button>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
          </span>
        </nav>
        <main className="gw-content">
          {tab === 'watch' && (
            <WatchView plan={plan} dispatch={dispatch} onDetails={setDetails} onEditCitizen={setEditCitizen} onEditBank={() => setBankEdit(true)} />
          )}
          {tab === 'season' && <SeasonView plan={plan} dispatch={dispatch} />}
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
      {details && <Breakdown plan={plan} citizenId={details} onClose={() => setDetails(null)} />}
      {editCitizen !== undefined && <CitizenEditor key={editCitizen ?? 'new'} plan={plan} citizenId={editCitizen} dispatch={dispatch} onClose={() => setEditCitizen(undefined)} />}
      {bankEdit && <BankEditor plan={plan} dispatch={dispatch} onClose={() => setBankEdit(false)} />}
      {picked && <div className="pickbar" role="status">{t('picked')} · Échap / Esc</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
