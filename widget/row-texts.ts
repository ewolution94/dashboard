// What the two rows say under their names until the owner words them otherwise in Dashboard
// (/feedback/button, server/texts.mjs): the widget draws these, and Dashboard's page shows them as the
// default. Two short lines each beside the button on a phone, about 60 characters.
export const ROW_TEXTS = {
  feedback: { en: 'Found a bug, or have an idea for the app? Tell me about it.', de: 'Einen Fehler gefunden oder eine Idee? Schreib mir.' },
  coffee: { en: 'The app stays free. A coffee helps keep it running.', de: 'Die App bleibt kostenlos. Ein Kaffee hält sie am Laufen.' },
};
export type Row = keyof typeof ROW_TEXTS;
export type RowLang = 'en' | 'de';
