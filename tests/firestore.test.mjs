import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, orderBy, query, setDoc, Timestamp, where, writeBatch } from 'firebase/firestore';

let environment;
const record = (slug, title = 'Test entry') => ({
  kind: 'projects', slug, language: 'en', date: '2025',
  en: { title, subtitle: '', body: '' }, pt: { title: '', subtitle: '', body: '' },
  updatedAt: Timestamp.now(),
});
const google = { email_verified: true, firebase: { sign_in_provider: 'google.com' } };
const context = (uid, token = google) => environment.authenticatedContext(uid, token).firestore();
const at = (db, path) => doc(db, path);

before(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-portfolio-rules',
    firestore: { host: '127.0.0.1', port: 8080, rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all([
      setDoc(at(db, 'config/owner'), { uid: 'owner' }),
      setDoc(at(db, 'members/family'), { label: 'Family', addedAt: Timestamp.now() }),
      setDoc(at(db, 'publicContent/projects--public'), record('public')),
      setDoc(at(db, 'familyContent/projects--secret'), record('secret')),
      setDoc(at(db, 'drafts/projects--draft'), record('draft')),
    ]);
  });
});

after(async () => { await environment?.cleanup(); });

test('public reads succeed and private paths reject anonymous and unapproved users', async () => {
  const anonymous = environment.unauthenticatedContext().firestore();
  for (const db of [anonymous, context('visitor')]) {
    await assertSucceeds(getDoc(at(db, 'publicContent/projects--public')));
    await assertFails(getDoc(at(db, 'familyContent/projects--secret')));
    await assertFails(getDocs(collection(db, 'familyContent')));
    await assertFails(getDoc(at(db, 'drafts/projects--draft')));
    await assertFails(setDoc(at(db, 'publicContent/projects--new'), record('new')));
  }
});

test('approved family have read-only access and cannot list members or change roles', async () => {
  const db = context('family');
  await assertSucceeds(getDoc(at(db, 'familyContent/projects--secret')));
  await assertFails(getDoc(at(db, 'config/owner')));
  await assertFails(getDocs(collection(db, 'members')));
  await assertFails(getDoc(at(db, 'drafts/projects--draft')));
  await assertFails(deleteDoc(at(db, 'familyContent/projects--secret')));
  await assertFails(setDoc(at(db, 'members/visitor'), { label: 'New', addedAt: Timestamp.now() }));
});

test('only verified Google identities are honored in production rules', async () => {
  const unverified = context('family', { ...google, email_verified: false });
  const nonGoogle = context('family', { ...google, firebase: { sign_in_provider: 'password' } });
  await assertFails(getDoc(at(unverified, 'familyContent/projects--secret')));
  await assertFails(getDoc(at(nonGoogle, 'familyContent/projects--secret')));
});

test('owner can move live content to family and revoke an already signed-in account', async () => {
  const owner = context('owner');
  const anonymous = environment.unauthenticatedContext().firestore();
  const family = context('family');
  const id = 'projects--switch';
  const data = record('switch');
  await assertSucceeds(setDoc(at(owner, `publicContent/${id}`), data));
  await assertSucceeds(getDoc(at(anonymous, `publicContent/${id}`)));
  const batch = writeBatch(owner);
  batch.set(at(owner, `familyContent/${id}`), data);
  batch.delete(at(owner, `publicContent/${id}`));
  await assertSucceeds(batch.commit());
  const prior = await assertSucceeds(getDoc(at(anonymous, `publicContent/${id}`)));
  if (prior.exists()) throw new Error('Public version was not removed');
  await assertSucceeds(getDoc(at(family, `familyContent/${id}`)));
  await assertSucceeds(deleteDoc(at(owner, 'members/family')));
  await assertFails(getDoc(at(family, `familyContent/${id}`)));
});

test('owner cannot publish malformed content or change the owner record from a client', async () => {
  const owner = context('owner');
  await assertFails(setDoc(at(owner, 'publicContent/projects--wrong'), record('different')));
  await assertFails(setDoc(at(owner, 'publicContent/projects--new'), { ...record('new'), ownerEmail: 'demo@example.com' }));
  await assertFails(setDoc(at(owner, 'config/owner'), { uid: 'new-owner' }));
});

test('download authorization follows the published document and its exact active file version', async () => {
  const owner = context('owner');
  const anonymous = environment.unauthenticatedContext().firestore();
  const family = context('family');
  const visitor = context('visitor');
  const entry = 'documents--sample-file';
  const version = 'abcdefghijklmnopqrst';
  const path = `documentFiles/${entry}/versions/${version}/chunks/0`;
  const storage = Bytes.fromUint8Array(new Uint8Array([37, 80, 68, 70]));
  const recordToPublish = { ...record('sample-file'), kind: 'documents',
    attachment: { id: version, name: 'CV.pdf', size: 4, chunks: 1 } };
  await assertSucceeds(setDoc(at(owner, 'members/family'), { label: 'Family', addedAt: Timestamp.now() }));
  await assertSucceeds(setDoc(at(owner, path), { data: storage }));
  await assertSucceeds(setDoc(at(owner, `drafts/${entry}`), { ...recordToPublish, visibility: 'family' }));
  await assertFails(getDoc(at(anonymous, path)));
  await assertFails(getDoc(at(family, path)));
  await assertSucceeds(setDoc(at(owner, `publicContent/${entry}`), { ...recordToPublish, visibility: 'public' }));
  const fetched = await assertSucceeds(getDoc(at(anonymous, path)));
  if (!fetched.data()?.data.isEqual(storage)) throw new Error('Public download bytes did not match');
  const batch = writeBatch(owner);
  batch.set(at(owner, `familyContent/${entry}`), { ...recordToPublish, visibility: 'family' });
  batch.delete(at(owner, `publicContent/${entry}`));
  await assertSucceeds(batch.commit());
  await assertFails(getDoc(at(anonymous, path)));
  await assertFails(getDoc(at(visitor, path)));
  await assertSucceeds(getDoc(at(family, path)));
  await assertFails(getDoc(at(family, path.replace(version, 'ABCDEFGHIJKLMNOPQRST'))));
  await assertFails(setDoc(at(visitor, path.replace(version, 'ABCDEFGHIJKLMNOPQRST')), { data: storage }));
});

test('homepage images follow the profile audience and can be reset to the built-in illustration', async () => {
  const owner = context('owner');
  const guest = environment.unauthenticatedContext().firestore();
  const family = context('family');
  const version = '0123456789abcdefghij';
  const imagePath = `documentFiles/home--profile/versions/${version}/chunks/0`;
  const body = { ...record('profile', 'Homepage'), kind: 'home' };
  const image = {
    ...body,
    attachment: { id: version, name: 'Homepage.PNG', size: 4, chunks: 1 },
    imageAlt: { en: 'Landscape', pt: 'Paisagem' },
  };
  const privateProfile = 'familyContent/home--profile';
  await assertSucceeds(setDoc(at(owner, imagePath), { data: Bytes.fromBase64String('iVBORw==') }));
  await assertSucceeds(setDoc(at(owner, privateProfile), image));
  await assertFails(getDoc(at(guest, imagePath)));
  await assertSucceeds(getDoc(at(family, imagePath)));
  await assertFails(setDoc(at(owner, privateProfile), { ...image, attachment: { ...image.attachment, name: 'image.svg' } }));
  await assertSucceeds(setDoc(at(owner, privateProfile), body));
  await assertFails(getDoc(at(family, imagePath)));
});

test('only published background quotes are readable by their selected audience', async () => {
  const owner = context('owner');
  const guest = environment.unauthenticatedContext().firestore();
  const family = context('family');
  const quote = { ...record('quiet', 'A quiet moment'), kind: 'quotes' };
  await assertSucceeds(setDoc(at(owner, 'drafts/quotes--quiet'), quote));
  await assertFails(getDoc(at(family, 'drafts/quotes--quiet')));
  await assertSucceeds(setDoc(at(owner, 'familyContent/quotes--quiet'), { ...quote, visibility: 'family' }));
  await assertFails(getDoc(at(guest, 'familyContent/quotes--quiet')));
  await assertSucceeds(getDoc(at(family, 'familyContent/quotes--quiet')));
  await assertSucceeds(setDoc(at(owner, 'publicContent/quotes--quiet'), { ...quote, visibility: 'public' }));
  await assertSucceeds(getDoc(at(guest, 'publicContent/quotes--quiet')));
});

test('stored timeline data is private and the existing content queries still work', async () => {
  const archived = { ...record('archived'), kind: 'timeline' };
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const scope of ['publicContent', 'familyContent', 'drafts']) {
      await setDoc(at(db, `${scope}/timeline--archived`), archived);
    }
  });
  const guest = environment.unauthenticatedContext().firestore();
  const owner = context('owner');
  const family = context('family');
  for (const [db, scope] of [[guest, 'publicContent'], [family, 'familyContent'], [owner, 'drafts']]) {
    const entries = collection(db, scope);
    await assertSucceeds(getDocs(query(entries, where('kind', '==', 'projects'), orderBy('date', 'desc'))));
    await assertFails(getDocs(entries));
    await assertFails(getDocs(query(entries, where('kind', '==', 'timeline'))));
    await assertFails(getDoc(at(db, `${scope}/timeline--archived`)));
  }
  await assertFails(setDoc(at(owner, 'publicContent/timeline--archived'), archived));
  await assertFails(deleteDoc(at(owner, 'publicContent/timeline--archived')));
});

test('family email approvals require a trusted mailbox, stay private, and can be revoked', async () => {
  const owner = context('owner');
  const guest = environment.unauthenticatedContext().firestore();
  const target = 'familyContent/projects--secret';
  const gmail = 'relative+home@gmail.com';
  const other = 'relative@example.com';
  const approve = address => doc(owner, 'familyEmails', address);
  const addressData = { label: 'Relative', addedAt: Timestamp.now() };
  await assertSucceeds(setDoc(approve(gmail), addressData));
  await assertSucceeds(setDoc(approve(other), addressData));

  const googleUser = context('relative-google', { ...google, email: gmail.toUpperCase() });
  const externalGoogle = context('relative-external', { ...google, email: other });
  const emailLinkUser = context('relative-mail', {
    ...google, email: other, firebase: { sign_in_provider: 'password' },
  });
  const unverified = context('unverified', { ...google, email: gmail, email_verified: false });
  const unlisted = context('unlisted', { ...google, email: 'relative@gmail.com' });
  for (const db of [guest, externalGoogle, unverified, unlisted]) {
    await assertFails(getDoc(at(db, target)));
  }
  for (const [db, own, someoneElse] of [[googleUser, gmail, other], [emailLinkUser, other, gmail]]) {
    await assertSucceeds(getDoc(at(db, target)));
    await assertSucceeds(getDoc(doc(db, 'familyEmails', own)));
    await assertFails(getDoc(doc(db, 'familyEmails', someoneElse)));
    await assertFails(getDocs(collection(db, 'familyEmails')));
    await assertFails(setDoc(doc(db, 'familyEmails', own), addressData));
    await assertFails(getDoc(at(db, 'config/owner')));
  }
  await assertSucceeds(deleteDoc(approve(other)));
  await assertFails(getDoc(at(emailLinkUser, target)));
  await assertSucceeds(deleteDoc(approve(gmail)));
  await assertFails(getDoc(at(googleUser, target)));
});
