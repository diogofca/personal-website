import { onAuthStateChanged, GoogleAuthProvider, isSignInWithEmailLink, sendSignInLinkToEmail,
  signInWithEmailAndPassword, signInWithEmailLink, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Bytes, collection, doc, getDocFromServer, getDocsFromServer, limit, orderBy, query, where } from 'firebase/firestore';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { auth, db, local } from './firebase';
import { copy, menu, sectionPath, type ContentKind, type Locale, type Section } from './site';
import { drawSurface } from './surface';

type Translation = { title: string; subtitle: string; body: string };
export type Entry = {
  id: string; audience: 'public' | 'family'; kind: ContentKind; slug: string; en: Translation; pt: Translation;
  url?: string; secondaryUrl?: string; date?: string; country?: string;
  latitude?: number; longitude?: number; rating?: number; language: Locale; variant?: string; example?: boolean;
  attachment?: { id: string; name: string; size: number; chunks: number };
  imageAlt?: Record<Locale, string>;
};
const root = document.documentElement;
const locale: Locale = root.dataset.locale === 'pt' ? 'pt' : 'en';
const t = copy[locale];
const section = root.dataset.section as Section;
const missingRoute = root.dataset.missing === 'true';
const find = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const dialog = find<HTMLDialogElement>('family-dialog')!;
const status = find('account-status')!;
const emailForm = find<HTMLFormElement>('family-email-form')!;
const emailInput = find<HTMLInputElement>('family-email')!;
const emailSubmit = find<HTMLButtonElement>('family-email-submit')!;
const emailRetry = find<HTMLButtonElement>('family-email-retry')!;
const pendingEmailKey = 'diogo-pending-family-email';
let emailLink = isSignInWithEmailLink(auth, window.location.href) ? window.location.href : null;
const themePref = matchMedia('(prefers-color-scheme: dark)');
let currentUser: User | null = null;
let revision = 0;
let selectedLimit = 12;
let heroSource: string | undefined;
const quoteSlots = Array.from(document.querySelectorAll<HTMLElement>('[data-background-quote]'));
let quoteRotation: number | undefined;

function clearBackgroundQuotes() {
  window.clearInterval(quoteRotation);
  quoteRotation = undefined;
  for (const slot of quoteSlots) {
    slot.hidden = true;
    slot.querySelector('blockquote')!.textContent = '';
    slot.querySelector('figcaption')!.textContent = '';
  }
}

function renderBackgroundQuotes(quotes: Entry[]) {
  clearBackgroundQuotes();
  const sorted = quotes.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.id.localeCompare(b.id));
  if (!sorted.length) return;
  const smallScreen = matchMedia('(max-width: 690px)');
  let start = 0;
  const paint = () => {
    const count = smallScreen.matches ? 1 : quoteSlots.length;
    for (const [index, slot] of quoteSlots.entries()) {
      if (index >= count || index >= sorted.length) {
        slot.hidden = true;
        slot.querySelector('blockquote')!.textContent = '';
        slot.querySelector('figcaption')!.textContent = '';
        continue;
      }
      const { title, subtitle } = display(sorted[(start + index) % sorted.length]);
      slot.querySelector('blockquote')!.textContent = title;
      const attribution = slot.querySelector('figcaption')!;
      attribution.textContent = subtitle ? `— ${subtitle}` : '';
      attribution.hidden = !subtitle;
      slot.toggleAttribute('data-long', title.length > 95);
      slot.hidden = false;
    }
    if (sorted.length > count) start = (start + count) % sorted.length;
  };
  paint();
  if (sorted.length > 1) quoteRotation = window.setInterval(paint, 24000);
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function display(entry: Entry) {
  const chosen = entry[locale];
  return chosen?.title ? chosen : entry[entry.language];
}

function writeMarkdown(el: HTMLElement, body: string) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(body || '', { async: false }), {
    ALLOWED_TAGS: ['p', 'br', 'em', 'strong', 'del', 'blockquote', 'a', 'ul', 'ol', 'li', 'pre', 'code', 'h2', 'h3', 'h4', 'hr'],
    ALLOWED_ATTR: ['href', 'title'],
  });
  for (const link of el.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (/^https?:/i.test(link.href)) link.rel = 'noopener noreferrer';
  }
}

function urlLink(text: string, value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const link = node('a', '', text);
    link.href = url.href;
    link.rel = 'noopener noreferrer';
    return link;
  } catch { return null; }
}

const translationLanguage = (entry: Entry) => entry[locale]?.title ? locale : entry.language;

function badges(entry: Entry) {
  const box = node('div', 'entry-badges');
  if (entry.example && local) box.append(node('span', 'tag', t.example));
  if (entry.audience === 'family') box.append(node('span', 'tag', t.familyTag));
  return box;
}

async function attachmentBytes(entry: Entry, file: NonNullable<Entry['attachment']>) {
  const user = currentUser;
  if (!Number.isInteger(file.chunks) || file.chunks < 1 || file.chunks > 8 ||
      !Number.isInteger(file.size) || file.size < 1 || file.size > 4194304) throw Error('Invalid attachment');
  const chunks = await Promise.all(Array.from({ length: file.chunks }, (_, index) =>
    getDocFromServer(doc(db, 'documentFiles', entry.id, 'versions', file.id, 'chunks', String(index)))));
  if (currentUser !== user && entry.audience === 'family') throw Error('Account changed');
  const bytes = new Uint8Array(file.size);
  let offset = 0;
  for (const chunk of chunks) {
    const data = chunk.data()?.data;
    if (!(data instanceof Bytes)) throw Error('Missing file chunk');
    const part = data.toUint8Array();
    bytes.set(part, offset);
    offset += part.length;
  }
  if (offset !== file.size) throw Error('Incomplete file');
  return bytes;
}

function resetHomepageImage() {
  const image = find<HTMLImageElement>('homepage-image')!;
  image.hidden = true;
  image.removeAttribute('src');
  image.alt = '';
  find('surface')!.hidden = false;
  find('surface-caption')!.hidden = false;
  if (heroSource) URL.revokeObjectURL(heroSource);
  heroSource = undefined;
}

async function renderHomepageImage(entry: Entry, version: number) {
  const file = entry.attachment;
  if (!file) return;
  const ext = file.name.split('.').pop()?.toLowerCase();
  const type = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : '';
  if (!type) return;
  let source: string | undefined;
  try {
    const bytes = await attachmentBytes(entry, file);
    if (version !== revision) return;
    source = URL.createObjectURL(new Blob([bytes], { type }));
    const decoded = new Image();
    decoded.src = source;
    await decoded.decode();
    if (version !== revision) return;
    const image = find<HTMLImageElement>('homepage-image')!;
    image.alt = entry.imageAlt?.[locale] || entry.imageAlt?.[entry.language] || '';
    image.src = source;
    image.hidden = false;
    find('surface')!.hidden = true;
    find('surface-caption')!.hidden = true;
    heroSource = source;
  } catch {
    // Keep the built-in illustration when an image is unavailable.
  } finally {
    if (source && heroSource !== source) URL.revokeObjectURL(source);
  }
}

function downloadControl(entry: Entry) {
  const file = entry.attachment!;
  const button = node('button', 'button', t.download);
  button.type = 'button';
  button.setAttribute('aria-label', `${t.download} ${file.name}`);
  const feedback = node('p', 'meta');
  feedback.setAttribute('role', 'status');
  button.addEventListener('click', async () => {
    button.disabled = true;
    feedback.textContent = t.loading;
    try {
      const bytes = await attachmentBytes(entry, file);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = node('a');
      link.href = url;
      link.download = file.name;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      feedback.textContent = '';
    } catch {
      feedback.textContent = t.downloadFailed;
    } finally { button.disabled = false; }
  });
  const label = node('p', 'meta', file.name);
  const controls = node('div', 'document-controls');
  controls.append(label, button, feedback);
  return controls;
}

function dateLabel(value?: string) {
  if (!value) return '';
  if (/^\d{4}$/.test(value)) return value;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString(locale === 'pt' ? 'pt-PT' : 'en-GB', {
    dateStyle: 'medium', timeZone: 'UTC',
  });
}

function entryCard(entry: Entry, index: number) {
  const content = display(entry);
  const el = node('article', 'entry');
  const lang = translationLanguage(entry);
  el.lang = lang === 'pt' ? 'pt-PT' : 'en';
  el.style.setProperty('--order', String(Math.min(index, 6)));
  const heading = node('h2', '', content.title);
  if (entry.kind === 'writing') {
    const link = node('a', '', content.title);
    link.href = `${sectionPath(locale, 'writing')}${entry.slug}/`;
    heading.replaceChildren(link);
  }
  const metadata = [dateLabel(entry.date),
    content.subtitle, typeof entry.rating === 'number' ? `${t.score} ${entry.rating}/5` : ''].filter(Boolean).join(' · ');
  el.append(badges(entry), heading, node('p', 'meta', metadata));
  if (entry.kind !== 'writing' && content.body) {
    const body = node('div', 'prose');
    writeMarkdown(body, content.body);
    el.append(body);
  }
  const external = urlLink(entry.kind === 'projects' ? t.github : t.external, entry.url);
  if (external) el.append(external);
  const secondary = urlLink(entry.kind === 'projects' ? 'README' : 'Goodreads', entry.secondaryUrl);
  if (secondary) el.append(secondary);
  if (entry.attachment) el.append(downloadControl(entry));
  return el;
}

function renderArticle(entry: Entry) {
  const content = display(entry);
  const container = find('article-shell')!;
  const back = node('a', '', t.back);
  back.href = sectionPath(locale, 'writing');
  const article = node('article');
  article.lang = translationLanguage(entry);
  article.append(badges(entry), node('h1', '', content.title), node('p', 'meta', [dateLabel(entry.date), content.subtitle].filter(Boolean).join(' · ')));
  const body = node('div', 'prose');
  writeMarkdown(body, content.body);
  article.append(body);
  const link = urlLink(t.external, entry.url);
  if (link) {
    link.className = 'button';
    article.append(link);
  }
  container.replaceChildren(back, article);
  container.hidden = false;
  document.title = entry.audience === 'public' ? `${content.title} · ${t.name}` : `${t.sections.writing[0]} · ${t.name}`;
  const languageLink = find<HTMLAnchorElement>('language-link')!;
  languageLink.href = sectionPath(locale === 'en' ? 'pt' : 'en', 'writing') + entry.slug + '/';
}

async function loadEntries(kind: ContentKind, audience: Entry['audience'], count?: number) {
  const group = collection(db, audience === 'public' ? 'publicContent' : 'familyContent');
  const result = await getDocsFromServer(query(group, where('kind', '==', kind), orderBy('date', 'desc'), ...(count ? [limit(count)] : [])));
  return result.docs.map(record => ({ ...record.data(), id: record.id, audience }) as Entry)
    .filter(record => local || !record.example);
}

async function loadEntry(kind: Section, slug: string, audience: Entry['audience']) {
  const result = await getDocFromServer(doc(db, audience === 'public' ? 'publicContent' : 'familyContent', `${kind}--${slug}`));
  if (!result.exists() || (!local && result.data().example)) return null;
  return { ...result.data(), id: result.id, audience } as Entry;
}

async function readRole(user: User | null) {
  if (!user || !user.emailVerified) return { owner: false, family: false };
  const email = user.email?.toLowerCase();
  const [owner, member, approvedEmail] = await Promise.allSettled([
    getDocFromServer(doc(db, 'config', 'owner')),
    getDocFromServer(doc(db, 'members', user.uid)),
    email && !email.includes('/') ? getDocFromServer(doc(db, 'familyEmails', email)) : Promise.resolve(null),
  ]);
  const isOwner = owner.status === 'fulfilled' && owner.value.data()?.uid === user.uid;
  const legacy = member.status === 'fulfilled' && member.value.exists();
  const listed = approvedEmail.status === 'fulfilled' && approvedEmail.value?.exists();
  return { owner: isOwner, family: !!(isOwner || legacy || listed) };
}

function updateAccount(owner: boolean, family: boolean, user: User | null) {
  status.textContent = emailLink ? t.confirmEmailLink : user ? (family ? t.approved : t.pending) : t.familyPrompt;
  find('sign-in')!.hidden = !!user || !!emailLink;
  find('sign-out')!.hidden = !user || !!emailLink;
  emailForm.hidden = !!user && family && !emailLink;
  emailSubmit.textContent = emailLink ? t.finishEmailLink : t.sendEmailLink;
  emailRetry.hidden = !emailLink;
  find('control-link')!.hidden = !owner;
  const demos = find('demo-accounts');
  if (demos) demos.hidden = !!user || !!emailLink;
}

function showUnavailable() {
  find('page-title')!.textContent = t.unavailable;
  find('page-description')!.textContent = t.unavailableDetail;
  find('page-description')!.hidden = false;
  find('section-shell')!.hidden = false;
}

function clearContent() {
  clearBackgroundQuotes();
  for (const element of document.querySelectorAll<HTMLElement>('[data-nav]')) element.hidden = true;
  for (const id of ['article-shell', 'entry-list', 'globe-mount', 'feature-list']) find(id)?.replaceChildren();
  if (section === 'home') {
    resetHomepageImage();
    find('profile-name')!.textContent = t.name;
    find('profile-subtitle')!.textContent = '';
    find('profile-subtitle')!.hidden = true;
    find('profile-body')!.textContent = t.aboutText;
  }
  for (const id of ['globe-mount', 'article-shell', 'load-more']) {
    const el = find(id);
    if (el) el.hidden = true;
  }
  if (section !== 'home' && !missingRoute) {
    find('section-shell')!.hidden = true;
    find('page-status')!.textContent = t.loading;
    find('page-status')!.hidden = false;
    document.title = `${t.sections[section][0]} · ${t.name}`;
    find<HTMLAnchorElement>('language-link')!.href = sectionPath(locale === 'en' ? 'pt' : 'en', section);
  }
}

async function refresh(clear = true) {
  const version = ++revision;
  if (clear) clearContent();
  const user = currentUser;
  try {
    const role = await readRole(user);
    if (version !== revision) return;
    updateAccount(role.owner, role.family, user);
    const audience = role.family ? ['public', 'family'] as const : ['public'] as const;
    const visible = async (kind: ContentKind, count?: number) =>
      (await Promise.all(audience.map(scope => loadEntries(kind, scope, count)))).flat();
    void visible('quotes').then(quotes => {
      if (version === revision) renderBackgroundQuotes(quotes);
    }).catch(() => { /* Keep a background of equations if quotes are unavailable. */ });
    const nav = Promise.all(menu.map(async kind => [kind, await visible(kind, 1)] as const));
    const content = (async () => {
      if (missingRoute) return;
      if (section === 'home') {
        const [profile, experience] = await Promise.all([
          loadEntry('home', 'profile', 'public').then(entry => entry ?? (role.family ? loadEntry('home', 'profile', 'family') : null)),
          visible('experience', 12),
        ]);
        if (version !== revision) return;
        if (profile) {
          const value = display(profile);
          find('profile-name')!.textContent = value.title;
          find('profile-subtitle')!.textContent = value.subtitle;
          find('profile-subtitle')!.hidden = !value.subtitle;
          writeMarkdown(find('profile-body')!, value.body);
          void renderHomepageImage(profile, version);
        }
        const preferred = ['fcup', 'gulbenkian', 'inigma'];
        const order = (entry: Entry) => preferred.includes(entry.slug) ? preferred.indexOf(entry.slug) : preferred.length;
        const highlights = experience.sort((a, b) => order(a) - order(b));
        find('feature-list')!.replaceChildren(...highlights.map(entry => {
          const box = node('div', 'feature');
          const value = display(entry);
          const description = node('div', 'prose');
          writeMarkdown(description, value.body);
          box.append(badges(entry), node('h3', '', value.title), node('p', 'meta', value.subtitle), description);
          return box;
        }));
        return;
      }
      const writingPath = location.pathname.match(/^\/(en|pt)\/writing\/([a-z0-9-]+)\/?$/);
      if (writingPath && section === 'writing') {
        const publicEntry = await loadEntry('writing', writingPath[2], 'public');
        const entry = publicEntry ?? (role.family ? await loadEntry('writing', writingPath[2], 'family') : null);
        if (version !== revision) return;
        if (entry) renderArticle(entry); else showUnavailable();
      } else {
        const records = await visible(section, section === 'travel' ? undefined : selectedLimit + 1);
        if (version !== revision) return;
        if (!records.length) {
          showUnavailable();
        } else {
          find('page-title')!.textContent = t.sections[section][0];
          find('page-description')!.textContent = t.sections[section][1];
          find('page-description')!.hidden = section === 'travel';
          records.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || display(a).title.localeCompare(display(b).title, locale));
          const shown = records.slice(0, selectedLimit);
          find('entry-list')!.hidden = section === 'travel';
          if (section !== 'travel') find('entry-list')!.replaceChildren(...shown.map(entryCard));
          find('load-more')!.hidden = section === 'travel' || records.length <= selectedLimit;
          find('section-shell')!.hidden = false;
          if (section === 'travel') {
            const mount = find('globe-mount')!;
            const { renderGlobe } = await import('./globe');
            if (version !== revision) return;
            void renderGlobe(mount, records.map(record => ({
              country: record.country, longitude: record.longitude, latitude: record.latitude, name: display(record).title,
            })), t);
            mount.hidden = false;
          }
        }
      }
      find('page-status')!.hidden = true;
    })();
    const [available] = await Promise.all([nav, content]);
    if (version !== revision) return;
    for (const [kind, items] of available) {
      for (const el of document.querySelectorAll<HTMLElement>(`[data-nav="${kind}"]`)) el.hidden = !items.length;
    }
  } catch (error) {
    if (version !== revision) return;
    console.error('Content could not be loaded', error);
    const pageStatus = find('page-status');
    if (pageStatus) {
      pageStatus.textContent = t.failed;
      pageStatus.hidden = false;
    }
  }
}

find('menu-button')?.addEventListener('click', event => {
  const el = event.currentTarget as HTMLButtonElement;
  const open = el.getAttribute('aria-expanded') !== 'true';
  el.setAttribute('aria-expanded', String(open));
  find('primary-nav')!.dataset.open = String(open);
});
const theme = () => root.dataset.theme ?? (themePref.matches ? 'dark' : 'light');
find('theme-toggle')?.addEventListener('click', () => {
  root.dataset.theme = theme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('diogo-theme', root.dataset.theme); } catch { /* Optional preference. */ }
  window.dispatchEvent(new Event('site-theme-changed'));
});
themePref.addEventListener('change', () => window.dispatchEvent(new Event('site-theme-changed')));
const canvas = find<HTMLCanvasElement>('surface');
if (canvas) {
  const redraw = () => drawSurface(canvas, theme() === 'dark');
  window.addEventListener('site-theme-changed', redraw);
  redraw();
}

find('family-open')?.addEventListener('click', () => {
  dialog.showModal();
  if (currentUser) void refresh();
});
find('family-close')?.addEventListener('click', () => dialog.close());
find('sign-in')?.addEventListener('click', () => void runAuth(() => signInWithPopup(auth, new GoogleAuthProvider())));
find('sign-out')?.addEventListener('click', () => void runAuth(() => signOut(auth)));

function clearEmailLink() {
  emailLink = null;
  history.replaceState(history.state, '', location.pathname + location.hash);
  try { sessionStorage.removeItem(pendingEmailKey); } catch { /* Optional convenience. */ }
}

emailRetry.addEventListener('click', () => {
  clearEmailLink();
  void refresh();
});

emailForm.addEventListener('submit', event => {
  event.preventDefault();
  void useEmailLink();
});

async function useEmailLink() {
  if (emailSubmit.disabled || !emailForm.reportValidity()) return;
  const address = emailInput.value.trim().toLowerCase();
  const link = emailLink;
  emailSubmit.disabled = true;
  status.textContent = t.loading;
  try {
    if (link) {
      await signInWithEmailLink(auth, address, link);
      clearEmailLink();
      currentUser = auth.currentUser;
      emailInput.value = '';
      void refresh();
    } else {
      auth.languageCode = locale === 'pt' ? 'pt-PT' : 'en';
      await sendSignInLinkToEmail(auth, address, {
        url: new URL(sectionPath(locale, 'home'), window.location.origin).href,
        handleCodeInApp: true,
      });
      try { sessionStorage.setItem(pendingEmailKey, address); } catch { /* The link can prompt for email instead. */ }
      status.textContent = local ? t.emailLinkLocal : t.emailLinkSent;
    }
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    status.textContent = link ? t.emailLinkFailed : code === 'auth/too-many-requests' || code === 'auth/quota-exceeded'
      ? t.emailLinkLimit : t.emailLinkUnavailable;
  } finally { emailSubmit.disabled = false; }
}

if (emailLink) {
  updateAccount(false, false, null);
  dialog.showModal();
  try { emailInput.value = sessionStorage.getItem(pendingEmailKey) ?? ''; } catch { /* Prompt if unavailable. */ }
}
if (local) {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-demo]')) {
    button.addEventListener('click', () => void runAuth(() =>
      signInWithEmailAndPassword(auth, `${button.dataset.demo}@preview.example`, 'Local-preview-only!'),
    ));
  }
}
async function runAuth(action: () => Promise<unknown>) {
  status.textContent = t.loading;
  try { await action(); } catch (error) {
    console.error('Sign-in operation failed', error);
    status.textContent = locale === 'pt' ? 'Não foi possível iniciar ou terminar sessão.' : 'The sign-in operation could not be completed.';
  }
}
find('load-more')?.addEventListener('click', () => { selectedLimit += 12; void refresh(false); });
onAuthStateChanged(auth, user => {
  currentUser = user;
  selectedLimit = 12;
  void refresh();
});
window.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && currentUser) void refresh();
});
