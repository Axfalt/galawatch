import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Label, Lang } from './data/game';
import { LangContext, makeT, useI18n, type Key } from './i18n';
import { DndProvider, lockable, useDnd } from './dnd';
import type { TownFile } from './engine/types';
import { emptyPlan, encodeFile, fileOf, hashMode, loadLocal, saveLocal, shareHash, storeKey, usePlan, type Action } from './state';
import { SEASON_MAX_DAYS, currentDay, planForDay } from './engine/rules';
import { demoPlan } from './demo';
import { applyLive, type LiveTown } from './live';
import { forumPost } from './forum';
import { WatchView } from './components/WatchView';
import { BankEditor } from './components/Bank';
import { Breakdown } from './components/Breakdown';
import { CitizenEditor } from './components/CitizenEditor';
import { TownView } from './components/TownView';
import { SeasonView } from './components/SeasonView';
import { BlockedPopup, Modal } from './components/common';
import {
  MYHORDES_LOGIN, avatarUrl, baseKeyOf, defaultTownKey, fetchAccount, logout, modeOfKey, saveSettings, townKeyOf, useServerTown, type Account, type SaveStatus,
} from './account';
import { connectSettings, disconnectSettings, readLang, readMode, writeLang, writeMode, type Mode } from './settings';

type Tab = 'watch' | 'season' | 'town';

function initialLang(): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  return q === 'fr' || q === 'en' ? q : readLang();
}

/** `?login=<error>` after a failed MyHordes login: open the login box with the error; the URL is cleaned. */
function takeLoginParam(): string | false {
  const q = new URLSearchParams(location.search);
  const v = q.get('login');
  if (v === null) return false;
  q.delete('login');
  history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : '') + location.hash);
  return v;
}

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  useEffect(() => {
    writeLang(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const i18n = useMemo(() => ({ lang, t: makeT(lang), L: (l: Label) => l[lang] }), [lang]);
  // a shared link opens in its own mode
  const [mode, setMode] = useState<Mode>(() => hashMode() ?? readMode());
  useEffect(() => { writeMode(mode); }, [mode]);
  // undefined: asking the server; null: logged out (or no server: static preview)
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [loginBox, setLoginBox] = useState<string | false>(takeLoginParam);
  useEffect(() => { fetchAccount().then(setAccount); }, []);
  useEffect(() => {
    if (!account) { disconnectSettings(); return; }
    connectSettings(account.settings, saveSettings);
    if (!new URLSearchParams(location.search).get('lang') && account.settings.lang) setLang(account.settings.lang);
    if (!hashMode() && account.settings.mode) setMode(account.settings.mode);
  }, [account]);
  const doLogout = useCallback(async () => {
    await logout().catch(() => undefined);
    setAccount(null);
  }, []);

  let body: ReactNode;
  if (account === undefined) body = <Frame>{null}</Frame>;
  else if (account) {
    body = <AccountPlanner key={mode} account={account} onLogin={() => setLoginBox('')} onLogout={doLogout} lang={lang} setLang={setLang} mode={mode} setMode={setMode} />;
  } else {
    // each mode keeps its own town in this browser
    body = (
      <Planner key={mode} init={() => loadLocal(storeKey(mode)) ?? fileOf(emptyPlan())} save={(f) => saveLocal(f, storeKey(mode))}
        lang={lang} setLang={setLang} mode={mode} setMode={setMode} bar={<LoginLinks onPaste={() => setLoginBox('')} />} />
    );
  }
  return (
    <LangContext.Provider value={i18n}>
      {body}
      {loginBox !== false && <LoginBox error={loginBox} onClose={() => setLoginBox(false)} />}
    </LangContext.Provider>
  );
}

/** Logged in: the chosen town of the account, loaded from and saved to the server. */
function AccountPlanner({ account, onLogin, onLogout, lang, setLang, mode, setMode }: {
  account: Account; onLogin: () => void; onLogout: () => void; lang: Lang; setLang: (l: Lang) => void; mode: Mode; setMode: (m: Mode) => void;
}) {
  const { t } = useI18n();
  const [townKey, setTownKey] = useState(() => defaultTownKey(account, mode));
  const [generation, setGeneration] = useState(0);
  const town = useServerTown(account, townKey, generation);
  const bar = <AccountBar account={account} townKey={townKey} setTownKey={setTownKey} status={town.status} onLogin={onLogin} onLogout={onLogout} />;
  if (town.loaded === null) return <Frame bar={bar}><p>{t('loading')}</p></Frame>;
  if (town.loaded === 'error') {
    return (
      <Frame bar={bar}>
        <p>{t('loadFailed')} <button type="button" className="gw-btn small" onClick={() => setGeneration((g) => g + 1)}>{t('retry')}</button></p>
      </Frame>
    );
  }
  const loaded = town.loaded;
  const notice = town.conflict && (
    <div className="gw-notice" role="alert">
      {t('conflict')}
      <button type="button" className="gw-btn small" onClick={() => setGeneration((g) => g + 1)}>{t('conflictReload')}</button>
      <button type="button" className="gw-btn small" onClick={town.overwrite}>{t('conflictKeep')}</button>
    </div>
  );
  return (
    <Planner key={`${townKey}:${generation}`} init={() => loaded.file} save={town.save} bar={bar} notice={notice} lang={lang} setLang={setLang}
      mode={mode} setMode={setMode}
      live={account.live && !account.live.error && baseKeyOf(townKey) === String(account.live.mapId) ? account.live : undefined} />
  );
}

function AccountBar({ account, townKey, setTownKey, status, onLogin, onLogout }: {
  account: Account; townKey: string; setTownKey: (k: string) => void; status: SaveStatus; onLogin: () => void; onLogout: () => void;
}) {
  const { t, lang } = useI18n();
  const live = account.live;
  // only the towns of the mode shown (each mode keeps its own)
  const mode = modeOfKey(townKey);
  const free = townKeyOf(mode, 'free');
  const towns = new Map<string, string>();
  if (live && !live.error) towns.set(townKeyOf(mode, String(live.mapId)), `${live.town.name || `#${live.mapId}`} · ${t('day')} ${live.day}`);
  for (const tw of [...account.towns].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (modeOfKey(tw.key) === mode && tw.key !== free && !towns.has(tw.key)) towns.set(tw.key, `${tw.name || `#${baseKeyOf(tw.key)}`} · ${t('day')} ${tw.day}`);
  }
  if (!towns.has(townKey) && townKey !== free) towns.set(townKey, `#${baseKeyOf(townKey)}`);
  towns.set(free, t('townFree'));
  const at = account.liveAt ? new Date(account.liveAt).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const liveNote = live?.error ? t('liveDisabled') : !live ? t('liveNone') : t('refreshTitle', { at });
  const avatar = avatarUrl(account.user.avatar);
  return (
    <span className="acct">
      {avatar && <img className="avatar" src={avatar} alt="" />}
      <span className="who">{account.user.name}</span>
      <select value={townKey} onChange={(e) => setTownKey(e.target.value)} aria-label={t('townPick')}>
        {[...towns].map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <span className={`save ${status}`}>{t(`save_${status}` as Key)}</span>
      {/* the MyHordes key is never kept: refreshing the game data means logging in again */}
      <a className="gw-btn small" href={MYHORDES_LOGIN} title={liveNote}>{t('refresh')}</a>
      <button type="button" className="gw-link" onClick={onLogin}>{t('loginByKey')}</button>
      <button type="button" className="gw-link" onClick={onLogout}>{t('logout')}</button>
    </span>
  );
}

/** Logged out: the MyHordes login, and pasting the External ID as a fallback. */
function LoginLinks({ onPaste }: { onPaste: () => void }) {
  const { t } = useI18n();
  return (
    <span className="login-links">
      <a className="gw-btn" href={MYHORDES_LOGIN}>{t('login')}</a>
      <button type="button" className="gw-link" onClick={onPaste}>{t('loginByKey')}</button>
    </span>
  );
}

function LoginBox({ error, onClose }: { error: string; onClose: () => void }) {
  const { t } = useI18n();
  const known = `loginErr_${error}` as Key;
  const msg = error && (t(known) !== known ? t(known) : t('loginErr', { code: error }));
  return (
    <Modal title={t('loginTitle')} onClose={onClose}>
      {/* a plain form POST: the ID goes to the server once and is kept neither there nor in this page */}
      <form method="post" action="/api/login" className="form">
        {msg && <p className="login-err" role="alert">{msg}</p>}
        <p><a className="gw-btn" href={MYHORDES_LOGIN}>{t('login')}</a></p>
        <p>{t('loginHelp')}</p>
        <label className="field">{t('loginKey')}
          <input name="key" type="password" autoComplete="off" required pattern="[A-Za-z0-9]{16,64}" spellCheck={false} autoFocus />
        </label>
        <div><button type="submit" className="gw-btn">{t('loginSubmit')}</button></div>
        <p className="note">{t('loginPrivacy')}</p>
      </form>
    </Modal>
  );
}

/** The page frame without a town (loading, errors). */
function Frame({ bar, children }: { bar?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="gw-page">
      <div className="gw-wrap">
        <header className="gw-header">
          <img className="gw-logo" src="/logo.png" alt={t('appTitle')} />
          <div className="gw-head-right">
            <div className="gw-title"><div className="sub">{t('appSub')}</div></div>
            {bar}
          </div>
        </header>
        <nav className="gw-bar" aria-label="Sections" />
        <main className="gw-content">{children}</main>
        <div className="gw-foot" />
      </div>
    </div>
  );
}

/** The planner on one town file; `init`/`save` say where it comes from and goes to. */
function Planner({ init, save, bar, notice, lang, setLang, mode, setMode, live }: {
  init: () => TownFile; save: (f: TownFile) => void; bar?: ReactNode; notice?: ReactNode; lang: Lang; setLang: (l: Lang) => void;
  mode: Mode; setMode: (m: Mode) => void;
  /** the town is synced from MyHordes (the game gives the current day): what the game said at the last login */
  live?: LiveTown;
}) {
  const [plan, dispatch, file] = usePlan(init, save, mode);
  // day shown on the watch tab: the current day unless another one is picked (the plan's start day, or a later day
  // of the season plan, projected)
  const [watchDay, setWatchDay] = useState<number | null>(null);
  const today = plan.town.day;
  // simple mode: tonight only
  const wanted = mode === 'simple' ? today : watchDay ?? currentDay(plan);
  const day = wanted > today ? Math.min(wanted, today + SEASON_MAX_DAYS - 1) : today;
  const view = useMemo(() => planForDay(plan, day), [plan, day]);
  const viewDispatch = useCallback((a: Action) => dispatch(day > today && a.type !== 'onDay' ? { type: 'onDay', day, action: a } : a), [dispatch, day, today]);
  return (
    <DndProvider dispatch={viewDispatch}>
      <Shell plan={plan} file={file} dispatch={dispatch} view={view} viewDispatch={viewDispatch} day={day} setDay={setWatchDay} lang={lang} setLang={setLang}
        mode={mode} setMode={setMode} bar={bar} notice={notice} live={live} />
    </DndProvider>
  );
}

/** Simple | Advanced, at the top of the page: each mode has its own town. */
function ModeSwitch({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const { t } = useI18n();
  return (
    <span className="mode" role="group" aria-label={t('modeSwitch')} title={t('modeHint')}>
      <button type="button" aria-pressed={mode === 'simple'} onClick={() => setMode('simple')}>{t('modeSimple')}</button>
      <button type="button" aria-pressed={mode === 'advanced'} onClick={() => setMode('advanced')}>{t('modeAdvanced')}</button>
    </span>
  );
}

function Shell({ plan, file, dispatch, view, viewDispatch, day, setDay, lang, setLang, mode, setMode, bar, notice, live }: {
  plan: ReturnType<typeof usePlan>[0]; dispatch: ReturnType<typeof usePlan>[1];
  /** the town and all its plans de veille */
  file: TownFile;
  /** the plan as seen on the day shown on the watch tab, and the dispatch that writes to that day */
  view: ReturnType<typeof usePlan>[0]; viewDispatch: (a: Action) => void;
  day: number; setDay: (d: number | null) => void; lang: Lang; setLang: (l: Lang) => void;
  mode: Mode; setMode: (m: Mode) => void;
  /** account controls at the top right (login button, or who is logged in and their towns) */
  bar?: ReactNode;
  notice?: ReactNode;
  live?: LiveTown;
}) {
  const { t } = useI18n();
  const { payload, picked, locked, end } = useDnd();
  const simple = mode === 'simple';
  const [chosen, setTab] = useState<Tab>('season');
  // simple mode: tonight's watch only
  const tab: Tab = simple ? 'watch' : chosen;
  const [details, setDetails] = useState<string | null>(null);
  const [editCitizen, setEditCitizen] = useState<string | null | undefined>(undefined);
  const [bankEdit, setBankEdit] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // the forum post, shown to copy by hand when the clipboard refuses
  const [post, setPost] = useState<string | null>(null);
  const barRef = useRef<HTMLElement>(null);
  // the blocks pinned under the menu bar sit at its real height (it wraps to several lines on a phone)
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty('--bar-h', `${bar.offsetHeight}px`));
    ro.observe(bar);
    return () => { ro.disconnect(); root.style.removeProperty('--bar-h'); };
  }, []);
  useEffect(() => {
    document.title = `${t('appTitle')} — ${plan.town.name || t('appSub')}`;
  }, [plan.town.name, t]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  const share = useCallback(async () => {
    const url = `${location.origin}${location.pathname}#${shareHash(mode)}=${await encodeFile(file)}`;
    try {
      await navigator.clipboard.writeText(url);
      setToast(t('shareCopied'));
    } catch {
      history.replaceState(null, '', url);
      setToast(t('shareFailed'));
    }
  }, [file, mode, t]);

  // the watch shown, as a post for the town forum (FV); its GalaWatch link is the share link, so readers open this town
  const copyFv = useCallback(async () => {
    const link = `${location.origin}${location.pathname}#${shareHash(mode)}=${await encodeFile(file)}`;
    const text = forumPost(view, t, lang, link);
    try {
      await navigator.clipboard.writeText(text);
      setToast(t('fvCopied'));
    } catch {
      setPost(text);
    }
  }, [view, file, mode, t, lang]);

  // start over: everything erased (all the plans de veille too); synced with MyHordes, the town is then rebuilt from
  // the game's data at the last login, as a town never saved starts
  const startOver = () => {
    if (!confirm(live ? t('startOverLiveConfirm', { day: live.day }) : t('resetConfirm'))) return;
    const blank = fileOf(emptyPlan());
    dispatch({ type: 'loadFile', file: live ? applyLive(blank, live, { simple }) : blank });
    setDay(null);
  };

  // another day than the current one: the tab says which
  const other = day !== currentDay(plan);
  // the watch plan comes first: it is the home page
  const tabs: [Tab, string][] = simple
    ? [['watch', t('tabWatch')]]
    : [['season', t('tabSeason')], ['watch', other ? t('tabWatchDay', { n: day }) : t('tabWatch')], ['town', t('tabTown')]];
  const openDay = (d: number) => { setDay(d); setTab('watch'); window.scrollTo({ top: 0 }); };
  return (
    <div className="gw-page" onClick={() => picked && !locked && end()}>
      <div className={`gw-wrap ${lang === 'en' ? 'en' : ''}`}>
        <header className="gw-header">
          <img className="gw-logo" src="/logo.png" alt={t('appTitle')} />
          <div className="gw-head-right">
            <div className="gw-title">
              <div className="sub">{t('appSub')}</div>
              {plan.town.name && <div className="town">{plan.town.name} · {t('day')} {currentDay(plan)}</div>}
            </div>
            {bar}
          </div>
        </header>
        <nav ref={barRef} className="gw-bar" aria-label="Sections">
          <ModeSwitch mode={mode} setMode={setMode} />
          {tabs.map(([id, label]) => (
            <button key={id} type="button" className="gw-tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>
          ))}
          <span className="spacer" />
          {tab === 'watch' && (
            <button type="button" className="gw-btn" title={t('autoFillTitle')} onClick={() => viewDispatch({ type: 'autoFill' })}>{t('autoFill')}</button>
          )}
          <button type="button" className="gw-btn" onClick={share}>{t('share')}</button>
          <button type="button" className="gw-btn" title={t('copyFvTitle')} onClick={copyFv}>{t('copyFv')}</button>
          <button type="button" className="gw-btn danger" title={live ? t('startOverLiveTitle') : t('startOverTitle')} onClick={startOver}>{t('startOver')}</button>
          <span className="lang" role="group" aria-label={t('langSwitch')}>
            <button type="button" aria-pressed={lang === 'fr'} onClick={() => setLang('fr')}>FR</button>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
          </span>
        </nav>
        {notice}
        <main className="gw-content">
          {tab === 'watch' && (
            <WatchView plan={view} planName={file.plans.length > 1 ? file.plans[file.active].name : undefined} simple={simple ? { synced: !!live } : undefined}
              dispatch={viewDispatch} today={plan.town.day} current={currentDay(plan)} onDay={openDay} onDetails={setDetails} onEditCitizen={setEditCitizen} onEditBank={() => setBankEdit(true)} />
          )}
          {tab === 'season' && <SeasonView plan={plan} file={file} dispatch={dispatch} onOpenDay={openDay} api={!!live} />}
          {tab === 'town' && (
            <TownView
              plan={plan}
              dispatch={dispatch}
              onReset={startOver}
              onDemo={() => { if (confirm(t('resetConfirm'))) dispatch({ type: 'load', plan: demoPlan() }); }}
            />
          )}
        </main>
        <div className="gw-foot" />
      </div>
      {details && <Breakdown plan={view} citizenId={details} onClose={() => setDetails(null)} />}
      {editCitizen !== undefined && <CitizenEditor key={editCitizen ?? 'new'} plan={plan} citizenId={editCitizen} dispatch={dispatch} onClose={() => setEditCitizen(undefined)} />}
      {bankEdit && <BankEditor plan={plan} dispatch={dispatch} onClose={() => setBankEdit(false)} />}
      {picked && (
        <div className={`pickbar ${locked ? 'locked' : ''}`} role="status">
          {locked ? t('pickedLocked') : <>{t('picked')}{payload && lockable(payload) && <> · {t('pickedLockHint')}</>}</>} · Échap / Esc
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
      {post !== null && (
        <Modal title={t('fvCopyBox')} onClose={() => setPost(null)}>
          <p className="muted">{t('fvCopyHint')}</p>
          <textarea className="fv-post" readOnly value={post} onFocus={(e) => e.target.select()} autoFocus />
        </Modal>
      )}
      <BlockedPopup />
    </div>
  );
}
