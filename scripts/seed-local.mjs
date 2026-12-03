import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const projectId = 'demo-personal-website';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
initializeApp({ projectId });
const auth = getAuth();
const db = getFirestore();

for (const role of ['owner', 'family', 'visitor']) {
  try {
    await auth.createUser({
      uid: `preview-${role}`, email: `${role}@preview.example`, password: 'Local-preview-only!',
      displayName: `Preview ${role}`, emailVerified: true,
    });
  } catch (error) {
    if (!['auth/uid-already-exists', 'auth/email-already-exists'].includes(error.code)) throw error;
  }
}

const translation = (title, subtitle = '', body = '') => ({ title, subtitle, body });
const entry = (kind, slug, en, pt, fields = {}) => ({ kind, slug, en, pt, language: 'en', date: '', ...fields });
const publicEntries = [
  entry('home', 'profile',
    translation('Diogo Castro Almeida', 'Mathematics undergraduate at the University of Porto', 'I study mathematics at the Faculty of Sciences of the University of Porto. This is where I keep track of what I’m working on, what I’m reading, and a few things I’m curious about outside the classroom.'),
    translation('Diogo Castro Almeida', 'Estudante de Matemática na Universidade do Porto', 'Estudo Matemática na Faculdade de Ciências da Universidade do Porto. Aqui reúno os projetos em que trabalho, as minhas leituras e algumas curiosidades fora das aulas.')),
  entry('experience', 'fcup',
    translation('Mathematics at FCUP', 'Faculty of Sciences, University of Porto', 'I’m pursuing a bachelor’s degree in mathematics at the University of Porto.'),
    translation('Matemática na FCUP', 'Faculdade de Ciências da Universidade do Porto', 'Frequento a licenciatura em Matemática na Universidade do Porto.')),
  entry('experience', 'gulbenkian',
    translation('New Talents in Mathematics', 'Calouste Gulbenkian Foundation', 'I’m participating in the foundation’s New Talents in Mathematics programme.'),
    translation('Novos Talentos em Matemática', 'Fundação Calouste Gulbenkian', 'Participo no programa Novos Talentos em Matemática da Fundação Gulbenkian.')),
  entry('experience', 'inigma',
    translation('Treasurer at iNIGMA', '2026/27', 'I serve as treasurer for the 2026/27 term.'),
    translation('Tesoureiro do iNIGMA', '2026/27', 'Sou tesoureiro no mandato de 2026/27.')),
  entry('experience', 'outside-class',
    translation('Outside mathematics', 'Books, music, and sport', 'I enjoy reading, played basketball for several years, and used to play the French horn in the Moreira da Maia band.'),
    translation('Fora da matemática', 'Livros, música e desporto', 'Gosto de ler, joguei basquetebol durante vários anos e toquei trompa na banda de Moreira da Maia.')),
  entry('projects', 'personal-website',
    translation('This personal website', 'Astro · Flutter · Firebase', 'A bilingual portfolio and reading journal with a Flutter publishing console. The public website uses HTML, and Firebase controls access to the family entries.'),
    translation('Este site pessoal', 'Astro · Flutter · Firebase', 'Um portefólio bilingue e diário de leitura com um painel de edição em Flutter. O site público usa HTML e o Firebase gere o acesso aos conteúdos de família.'),
    { url: 'https://github.com/diogofca/personal-website' }),
  entry('books', 'flatland',
    translation('Flatland', 'Edwin A. Abbott', 'This sample shows where a book note and optional rating will appear.'),
    translation('Flatland', 'Edwin A. Abbott', 'Este exemplo mostra onde aparecem as notas de leitura e a classificação opcional.'),
    { example: true, rating: 4 }),
  entry('writing', 'about-this-site',
    translation('Why I built this site', 'A preview article', 'A portfolio is useful for showing finished work. A personal site also makes room for things that are still taking shape: a book note, a project in progress, or something interesting I came across.\n\nThis preview article is here to show the reading layout.'),
    translation('Porque criei este site', 'Um artigo de exemplo', 'Um portefólio serve para mostrar trabalho concluído. Num site pessoal também há espaço para o que ainda está a ganhar forma: uma nota sobre um livro, um projeto em curso ou algo interessante que encontrei.\n\nEste exemplo mostra o formato dos artigos.'),
    { example: true, date: '2026-12-02', variant: 'article' }),
  entry('writing', 'natural-earth',
    translation('Natural Earth', 'A sample link post', 'The public-domain geographic data used to draw the countries on the travel globe.'),
    translation('Natural Earth', 'Uma ligação de exemplo', 'Os dados geográficos de domínio público usados para desenhar os países no globo.'),
    { example: true, variant: 'link', url: 'https://www.naturalearthdata.com/' }),
  entry('travel', 'porto',
    translation('Porto', 'Portugal', 'The city where I study.'),
    translation('Porto', 'Portugal', 'A cidade onde estudo.'),
    { country: 'PT', latitude: 41.1579, longitude: -8.6291 }),
  entry('travel', 'spain',
    translation('Spain', '', 'A school Erasmus visit in 2022.'),
    translation('Espanha', '', 'Uma visita Erasmus no secundário, em 2022.'),
    { country: 'ES' }),
];

async function createOnce(path, values) {
  const ref = db.doc(path);
  if (!(await ref.get()).exists) await ref.create(values);
}

await createOnce('config/localPreview', { enabled: true });
await createOnce('config/owner', { uid: 'preview-owner' });
await createOnce('members/preview-family', { label: 'Preview family', addedAt: FieldValue.serverTimestamp() });
for (const item of publicEntries) {
  await createOnce(`publicContent/${item.kind}--${item.slug}`, { ...item, updatedAt: FieldValue.serverTimestamp() });
}
console.log('Seeded local preview accounts and starter content.');
